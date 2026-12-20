import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { canvasStore } from "@/canvas/canvasStore";
import { nodeKindOf } from "@/canvas/nodeElement";
import { foldedInOf } from "@/canvas/strips";
import { expandTerminal } from "@/nodes/terminal/minimize";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore, terminalOf } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { familiesToFold, familyRoots, inFamilyGroup, isFinished, withFamilyLaidOut, withStraysOut, withStripMoved, withStripOpen } from "./families";
import { reflowNow, setReflowSoon } from "./reflowPort";
import { writeLaidOut } from "./spawnTree";

/**
 * When the finished sub-agents of the canvas on screen fold into their group's strip, and come out of it
 * (./familyLayout.ts lays the group out either way).
 *
 * In: on their own, a moment after the last one finished, in one move of the group; never while it would move the
 * terminal the user types in or the node under their pointer, nor fold one they selected: it waits until they leave it.
 * Out: at once, for one that waits for the user, failed, or was given new work (a message typed into it expands it:
 * @/nodes/terminal/minimize). It goes where it moves nothing the user is at; the group closes up later, as above. None of it is in the undo history. The user's own press on the strip is (`setStripOpen`).
 */

/** How long the group stays as it is after the last change, before who is finished is folded. */
export const CALM_MS = 2_000;

type Timer = ReturnType<typeof setTimeout>;

/** The pointer over the canvas, in the window; null elsewhere. */
let pointer: { x: number; y: number } | null = null;

/** A strip the user drags (./FinishedStrips): nothing folds or comes out until they let it go. Excalidraw knows nothing of that drag. */
let stripDragged = false;

const sameRect = (a: ExcalidrawElement, b: ExcalidrawElement) => Math.abs(a.x - b.x) <= 0.5 && Math.abs(a.y - b.y) <= 0.5 && Math.abs(a.width - b.width) <= 0.5 && Math.abs(a.height - b.height) <= 0.5;

/** What the user is at that `next` would move or fold: the terminal they type in, one they selected, the node under their pointer; null when nothing. */
function inTheWay(before: readonly ExcalidrawElement[], next: readonly ExcalidrawElement[]): "picked" | "pointer" | null {
  const { view, activeNode } = canvasStore.getState();
  const was = new Map(before.map((e) => [e.id, e]));
  const moved = next.filter((e) => !e.isDeleted && nodeKindOf(e) !== null && was.has(e.id) && !sameRect(was.get(e.id)!, e));
  if (moved.some((e) => e.id === activeNode || (foldedInOf(e) !== null && view.selectedIds.includes(e.id)))) return "picked";
  if (!pointer) return null;
  const at = { x: (pointer.x - view.offsetLeft) / view.zoom - view.scrollX, y: (pointer.y - view.offsetTop) / view.zoom - view.scrollY };
  const under = moved.some((e) => {
    const r = was.get(e.id)!;
    return at.x >= r.x && at.x <= r.x + r.width && at.y >= r.y && at.y <= r.y + r.height;
  });
  return under ? "pointer" : null;
}

/** For the app's life: folds who is finished on the canvas on screen. Returns a function that stops it. */
export function installFoldWatch(): () => void {
  let timer: Timer | null = null;
  let frame: number | null = null;
  /** What the last look that changed nothing saw: until it changes, there is nothing to do. */
  let settled = "";
  /** What the user was at when a fold was held for it: no other look until they leave it. */
  let heldAt: string | null = null;
  /** The nodes whose agent just shrank to its card, and their workspace: their group closes up with the next fold. */
  const asked = new Map<string, string>();

  const stop = () => {
    if (timer !== null) clearTimeout(timer);
    timer = null;
  };
  const picked = () => {
    const { activeNode, view } = canvasStore.getState();
    return `${activeNode ?? ""} ${view.selectedIds.join(" ")}`;
  };

  /** Who was folded at the last look: one of them in no strip of the canvas any more lost it with its group (an Ungroup). */
  let known: readonly string[] = [];

  /** Who is finished, who is folded, as one line; `urgent`: one in a strip may not stay there. */
  const facts = (): { line: string; urgent: boolean } => {
    let line = "";
    let urgent = false;
    const strips: string[] = [];
    const { nodes } = nodesStore.getState();
    const { statuses } = terminalStatusStore.getState();
    const { activities } = agentActivityStore.getState();
    const stays = (id: string) => {
      const payload = terminalOf(nodes[id]);
      if (payload?.minimized !== true || payload.lastReport?.status !== "done") return false;
      // One at work again with no message (a background task of its own ended) comes out with the next fold, not for a blink.
      return isFinished(id) || (statuses[id]?.state === "running" && activities[id]?.activity === "working");
    };
    for (const f of canvasStore.getState().frames) {
      if (!f.group || f.group.folded || f.nest) continue;
      for (const id of f.memberIds) line += `${id}${isFinished(id) ? "+" : "-"}${terminalOf(nodes[id])?.minimized ? "c" : ""} `;
      for (const strip of f.strips ?? []) {
        line += `[${strip.ids.join(" ")}] `;
        strips.push(...strip.ids);
        if (!f.memberIds.includes(strip.rootId) || !strip.ids.every(stays)) urgent = true;
      }
      line += "| ";
    }
    const { nodeIds } = canvasStore.getState();
    if (known.some((id) => !strips.includes(id) && nodeIds.includes(id))) urgent = true;
    known = strips;
    return { line, urgent };
  };

  const run = (fold: boolean) => {
    const { api } = canvasStore.getState();
    const workspaceId = workspacesStore.getState().activeId;
    if (!api || !workspaceId) return;
    const app = api.getAppState();
    if (stripDragged || app.selectedElementsAreBeingDragged || app.isResizing || app.isRotating || app.cursorButton === "down") {
      timer ??= setTimeout(later, CALM_MS);
      return;
    }
    const { line } = facts();
    const before = api.getSceneElementsIncludingDeleted();
    let next = withStraysOut(before);
    let held = false;
    // Calm, each family closes up, one whose strip is right included: an agent may have come out where it was in nobody's way.
    // In a group its own Arrange laid out, only a strip that changes: the rest stands as it was left.
    for (const id of fold ? new Set([...familyRoots(next), ...familiesToFold(next)]) : familiesToFold(next)) {
      const laid = withFamilyLaidOut(next, id, fold);
      const way = laid ? inTheWay(next, laid) : null;
      if (!fold) {
        next = (way ? withFamilyLaidOut(next, id, false, true) : laid) ?? next;
        continue;
      }
      if (!way) {
        next = laid ?? next;
        continue;
      }
      held = true;
      if (way === "picked") heldAt = picked();
      else timer ??= setTimeout(later, CALM_MS);
    }
    if (fold && !held) {
      asked.clear();
      settled = line;
    }
    if (next !== before) writeLaidOut(workspaceId, next);
  };
  const later = () => {
    timer = null;
    run(true);
  };

  const look = () => {
    const { api } = canvasStore.getState();
    const { activeId } = workspacesStore.getState();
    // A canvas left before its group closed up: nobody looks at it any more, it closes up now.
    for (const [id, workspaceId] of asked) {
      if (workspaceId === activeId) continue;
      asked.delete(id);
      reflowNow()?.(workspaceId, id);
    }
    if (!api) return stop();
    const { line, urgent } = facts();
    if (urgent && frame === null) {
      // A frame later: changing the scene from inside its own change would re-enter it.
      frame = requestAnimationFrame(() => {
        frame = null;
        run(false);
      });
    }
    if (line === settled && asked.size === 0) return stop();
    if (heldAt !== null) {
      if (heldAt === picked()) return;
      heldAt = null;
    }
    timer ??= setTimeout(later, CALM_MS);
  };

  setReflowSoon((workspaceId, nodeId) => {
    const { api } = canvasStore.getState();
    if (!api || workspaceId !== workspacesStore.getState().activeId || !inFamilyGroup(api.getSceneElementsIncludingDeleted(), nodeId)) return false;
    asked.set(nodeId, workspaceId);
    // From its report: whatever was waiting waits for this one too.
    stop();
    look();
    return true;
  });
  const onPointer = (event: PointerEvent) => {
    const over = event.target instanceof Element && event.target.closest("[data-canvas-view]") !== null;
    pointer = over ? { x: event.clientX, y: event.clientY } : null;
  };
  const onLeave = () => void (pointer = null);
  window.addEventListener("pointermove", onPointer, { capture: true, passive: true });
  document.documentElement.addEventListener("pointerleave", onLeave);
  const offs = [nodesStore.subscribe(look), terminalStatusStore.subscribe(look), agentActivityStore.subscribe(look), canvasStore.subscribe(look), workspacesStore.subscribe(look)];
  look();
  return () => {
    offs.forEach((off) => off());
    setReflowSoon(null);
    stop();
    if (frame !== null) cancelAnimationFrame(frame);
    window.removeEventListener("pointermove", onPointer, { capture: true });
    document.documentElement.removeEventListener("pointerleave", onLeave);
    pointer = null;
  };
}

/** The user's press on a strip: open, its agents shown as their cards, or folded again. One undo step. */
export function setStripOpen(rootId: string, open: boolean) {
  const { api } = canvasStore.getState();
  const workspaceId = workspacesStore.getState().activeId;
  const next = api ? withStripOpen(api.getSceneElementsIncludingDeleted(), rootId, open) : null;
  if (workspaceId && next) writeLaidOut(workspaceId, next, true);
}

/** The user takes a strip to drag it (`true`), or lets it go: folds wait meanwhile. */
export function holdFoldsForStrip(dragging: boolean) {
  stripDragged = dragging;
}

/** The user's drag of a strip, `delta` in the scene's units: it stays where they put it, as a sub-agent dragged does. One undo step. */
export function moveStrip(rootId: string, delta: { x: number; y: number }): boolean {
  const { api } = canvasStore.getState();
  const workspaceId = workspacesStore.getState().activeId;
  const next = api ? withStripMoved(api.getSceneElementsIncludingDeleted(), rootId, delta) : null;
  return workspaceId !== null && next !== null && writeLaidOut(workspaceId, next, true);
}

/** The user's press on a card of an open strip: the agent's terminal opens again, at the end of its column, and is the one selected. */
export function openFolded(nodeId: string) {
  expandTerminal(nodeId);
  canvasStore.getState().api?.updateScene({ appState: { selectedElementIds: { [nodeId]: true }, selectedGroupIds: {}, activeEmbeddable: null } });
}
