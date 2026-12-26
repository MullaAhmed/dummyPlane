/**
 * A canvas edited in this browser: Excalidraw does the gesture, and once it ends what it changed goes to the window as one
 * edit. What the window tells meanwhile is shown at once, but never pulls away what a hand holds: that is judged by the
 * version the hand took it from, and the window's own shows again when it says so.
 */
import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { createStore, useStore } from "zustand";
import { changesOf, differs, isDrawing, sendable } from "./canvasEdits";
import { ELEMENTS_MOST, isDrawable } from "./editWire";
import { makeEdit, noticeEdit } from "./edits";
import { followerMessages } from "./messages";
import type { CanvasCopy } from "./mirror";

const KEY = "dp.app.editing";
const kept = () => {
  try {
    return localStorage.getItem(KEY) === "on";
  } catch {
    return false;
  }
};
/** Whether the canvases are edited or only looked at in this browser: looked at until the person says so. */
export const editingStore = createStore<{ on: boolean }>()(() => ({ on: kept() }));
export function setEditing(on: boolean) {
  editingStore.setState({ on });
  try {
    localStorage.setItem(KEY, on ? "on" : "off");
  } catch {
    // No storage: it is asked for again at the next visit.
  }
}
export const useEditing = () => useStore(editingStore, (s) => s.on);

type Busy = Pick<AppState, "selectedElementsAreBeingDragged" | "isResizing" | "isRotating" | "newElement" | "multiElement" | "editingTextElement" | "cursorButton">;
export const isBusy = (app: Busy) => Boolean(app.selectedElementsAreBeingDragged || app.isResizing || app.isRotating || app.newElement || app.multiElement || app.editingTextElement || app.cursorButton === "down");

type Api = Pick<ExcalidrawImperativeAPI, "getAppState" | "getSceneElementsIncludingDeleted" | "updateScene">;
type Canvas = Pick<CanvasCopy, "elements" | "run" | "seq">;

export function createCanvasEditing(canvasId: string, api: Api, make: typeof makeEdit = makeEdit) {
  let shown: Canvas = { elements: [], run: null, seq: 0 };
  /** Each element as it was last given to Excalidraw, which changes its own in place, and the version it was of. */
  let given = new Map<string, { e: ExcalidrawElement; seq: number }>();
  let on = false;
  /** The person did something since the last gesture was read: what changes by itself (a font that came) is no edit. */
  let touched = false;
  const keys = new Set<string>();
  let due: ReturnType<typeof setTimeout> | undefined;
  let giving = false;

  const busy = () => on && touched && (keys.size > 0 || isBusy(api.getAppState()));

  /** Shows what the window has, but for what a hand holds. */
  function give() {
    const holds = busy();
    const app = api.getAppState();
    const local = new Map(api.getSceneElementsIncludingDeleted().map((e) => [e.id, e]));
    const held = new Set<string>();
    if (holds) {
      for (const [id, e] of local) {
        const was = given.get(id)?.e;
        if (app.selectedElementIds[id] || (was ? differs(was, e) : !e.isDeleted)) held.add(id);
      }
    }
    // The eraser goes over what is locked: it takes drawings, and nothing else.
    const guarded = on && app.activeTool.type === "eraser";
    const known = new Set(shown.elements.map((e) => e.id));
    const elements = [
      ...shown.elements.map((e) => (held.has(e.id) && local.has(e.id) ? local.get(e.id)! : { ...e, ...(guarded && !isDrawing(e) ? { locked: true } : {}) })),
      ...[...held].flatMap((id) => (known.has(id) ? [] : [local.get(id)!])),
    ];
    giving = true;
    api.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER });
    giving = false;
    const next = new Map<string, { e: ExcalidrawElement; seq: number }>();
    for (const e of api.getSceneElementsIncludingDeleted()) {
      if (!held.has(e.id)) next.set(e.id, { e: { ...e }, seq: shown.seq });
      else if (given.has(e.id)) next.set(e.id, given.get(e.id)!);
    }
    given = next;
  }

  /** The gesture is over: what it changed goes as one edit, or a few when it is of several kinds. */
  function end() {
    clearTimeout(due);
    due = undefined;
    if (!on || !touched || busy()) return;
    touched = false;
    const { run } = shown;
    const changes = changesOf(new Map([...given].map(([id, { e }]) => [id, e])), api.getSceneElementsIncludingDeleted());
    const { spots, drawings, erased, local } = changes;
    const count = Math.max(spots.length, drawings.length, erased.length);
    if (count === 0) {
      if (changes.back || local.length > 0) give();
      return;
    }
    const batches = sendable(drawings);
    const drawable = drawings.every(isDrawable);
    if (count > ELEMENTS_MOST || !batches || !drawable || run === null) {
      noticeEdit(!drawable ? followerMessages.edits.tooLarge : !batches ? followerMessages.edits.tooLong : followerMessages.edits.tooMany);
      return give();
    }
    // By the version the hand took them from: one the window changed since is its own to keep.
    const since = (ids: readonly string[]) => ({ canvasId, run, seq: Math.min(shown.seq, ...ids.map((id) => given.get(id)?.seq ?? shown.seq)) });
    const byId = new Map(local.map((e) => [e.id, e]));
    const of = (ids: readonly string[]) => ids.map((id) => byId.get(id)!);
    const drawn = new Set(drawings.map((one) => one.id));
    const placeAt = spots.length > 0 && since(spots.map((one) => one.id));
    const drawAt = batches.map((batch) => since(batch.drawings.map((one) => one.id)));
    const eraseAt = erased.length > 0 && since(erased);
    if (placeAt) void make("place", { ...placeAt, spots }, { local: local.filter((e) => !drawn.has(e.id)) });
    batches.forEach((batch, n) => void make("draw", { ...drawAt[n], drawings: batch.drawings }, { parts: batch.parts, local: of(batch.drawings.map((one) => one.id)) }));
    if (eraseAt) void make("erase", { ...eraseAt, ids: erased });
    give();
  }

  const later = () => (due ??= setTimeout(end, 0));

  return {
    /** What the window has, with this browser's changes over it. */
    show(copy: Canvas) {
      // What a hand just let go of is read first: shown over, it would be lost.
      end();
      shown = copy;
      give();
    },
    turn(next: boolean) {
      if (on && !next) end();
      on = next;
      touched = false;
      keys.clear();
      give();
    },
    /** The person did something that may change the canvas. */
    touch() {
      if (on) touched = true;
    },
    /** A key held moves things step by step: one edit, once it is let go. */
    keyDown(key: string) {
      if (!on) return;
      touched = true;
      if (key.startsWith("Arrow")) keys.add(key);
    },
    keyUp(key: string) {
      if (keys.delete(key)) later();
    },
    /** Excalidraw's own word that something changed. Read after it: changing the scene from inside it would enter it again. */
    changed() {
      if (on && touched && !giving && !busy()) later();
    },
    /** The tool is another: a shape just drawn puts its own down, and the eraser guards the nodes. */
    guard() {
      end();
      give();
    },
    dispose: () => clearTimeout(due),
  };
}
export type CanvasEditing = ReturnType<typeof createCanvasEditing>;
