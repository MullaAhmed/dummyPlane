import { flushSync } from "react-dom";
import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { sceneOf } from "@/agents/placement";
import { nodeInSight } from "./arrive";
import { canvasStore, viewFrom } from "./canvasStore";
import { findAnyNodeAt } from "./hitTest";
import { CHROME_ATTRIBUTE, liveControlAt, NODE_ID_ATTRIBUTE } from "./liveControls";

/** Excalidraw's pointer canvas, which also takes the presses an inactive node lets through, and a group's name. */
const CANVAS = ".excalidraw canvas.interactive";
const GROUP_NAME = '.excalidraw [id*="-frame-name-"]';
/** Excalidraw's own box: it has the keyboard once the person left the nodes for the canvas (a press on it, Shift+Escape). */
const CONTAINER = ".excalidraw-container";

/** How far (window px) a press may move and still be a click: under Excalidraw's own drag threshold (10). */
const CLICK_SLOP = 6;

/** What of a node is not its body: its header, its foot, its minimized card; and the card it is seen as from afar, which covers the body, the active node's too. */
const CHROME = `[${CHROME_ATTRIBUTE}], [data-far-card]`;

type Modified = Pick<MouseEvent, "ctrlKey" | "metaKey" | "shiftKey" | "altKey">;
type Selection = Pick<AppState, "selectedElementIds" | "selectedGroupIds">;

/** Ctrl (Cmd) alone: with Shift or Alt it is another gesture, left to Excalidraw. */
const ctrlAlone = (event: Modified) => (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey;

/** What a press is on: the canvas (over a node, or none), a group's name, or a node's own header, foot or card, which the canvas does not hear. */
interface Spot {
  on: "canvas" | "name" | "chrome";
  node: string | null;
}

/**
 * Where a press lands; null where Ctrl is not the selection's: off the canvas, and in the active node its body (a
 * terminal's links open with Ctrl) and its controls. An inactive node's controls are part of the node, as its body is.
 */
function spotOf(event: MouseEvent, api: ExcalidrawImperativeAPI): Spot | null {
  const { target } = event;
  if (!(target instanceof Element)) return null;
  const app = api.getAppState();
  if (target.closest(GROUP_NAME)) return { on: "name", node: null };
  if (target.closest(CANVAS)) {
    const point = sceneOf({ x: event.clientX, y: event.clientY }, viewFrom(app));
    return { on: "canvas", node: findAnyNodeAt(api.getSceneElements(), point.x, point.y)?.id ?? null };
  }
  const node = target.closest(CHROME)?.closest(`.excalidraw [${NODE_ID_ATTRIBUTE}]`)?.getAttribute(NODE_ID_ATTRIBUTE);
  if (!node || (activeIn(app) === node && liveControlAt(target))) return null;
  return { on: "chrome", node };
}

const activeIn = ({ activeEmbeddable }: AppState) => (activeEmbeddable?.state === "active" ? activeEmbeddable.element.id : null);

/** Excalidraw is in a mode where Ctrl is its own: on a point of the selected line, in a line's or an image's editor. */
const ctrlTaken = ({ selectedLinearElement, editingLinearElement, croppingElementId }: AppState) =>
  Boolean(editingLinearElement || croppingElementId || (selectedLinearElement && (selectedLinearElement.hoverPointIndex > -1 || selectedLinearElement.segmentMidPointHoveredCoords)));

/** The event as Excalidraw and React read it from here on: Shift held, Ctrl not. */
function readAsShift(event: PointerEvent) {
  for (const [key, value] of [["ctrlKey", false], ["metaKey", false], ["shiftKey", true]] as const) Object.defineProperty(event, key, { configurable: true, value });
}

/** The press given to the canvas in place of the control or the header it was on, which never hears it; the canvas then keeps the pointer (Excalidraw captures it). */
export function handToCanvas(event: PointerEvent, canvas: Element, shiftKey: boolean) {
  event.preventDefault();
  event.stopImmediatePropagation();
  const { pointerId, pointerType, isPrimary, pressure, button, buttons, clientX, clientY, screenX, screenY } = event;
  canvas.dispatchEvent(
    new PointerEvent("pointerdown", { bubbles: true, cancelable: true, composed: true, pointerId, pointerType, isPrimary, pressure, button, buttons, clientX, clientY, screenX, screenY, shiftKey }),
  );
}

/** The selection a click on `node` makes: taken out if it was in, else added, in place of its group's frame if that was selected (Excalidraw holds one or the other). */
function toggled(before: Selection["selectedElementIds"], node: string, frameId: string | null): Selection["selectedElementIds"] {
  const ids = Object.keys(before);
  const kept = before[node] ? ids.filter((id) => id !== node) : [...ids.filter((id) => id !== frameId), node];
  return Object.fromEntries(kept.map((id) => [id, true as const]));
}

const sameIds = (a: object, b: object) => Object.keys(a).length === Object.keys(b).length && Object.keys(a).every((id) => id in b);

/**
 * Ctrl+click selects several things (the user, 2026-12-20): on a node, wherever on it, on a group's name or on a
 * drawn shape it adds it to the selection, or takes it out; on the empty canvas it leaves the selection, and a Ctrl+drag
 * from there adds what it surrounds. As Shift does in Excalidraw, which keeps Ctrl for picking one shape out of a group
 * (a double-click does it too) and drops the rest of the selection: the press and the release are read as Shift's, so
 * everything that follows is Excalidraw's own (a drag moves all that is selected). Where Shift is not enough:
 *
 * - The node the person is at is often not selected (a launch, Ctrl+Tab, the Agents panel and a press on a control
 *   activate it alone: arrive.ts, liveControls.ts): it counts as selected when it shows, or the click would seem to do
 *   what a plain one does. It stops being active, as any press elsewhere makes it: while one is, Excalidraw drags nothing.
 * - A control of an inactive node takes the pointer (liveControls.ts): the press goes to the canvas instead.
 * - The hand keeps the pointer to pan: over a node, the selection tool takes over, as for a click there.
 * - Excalidraw may take a wire that passes by for the node, or drop all for a click between two selected nodes: once it
 *   is done with a click, the selection is put as the click made it.
 *
 * The moves in between keep their keys (Shift would lock a drag to an axis), but a selection box's, which Shift makes
 * add. In the active node's body and controls, in reading mode and with a drawing tool, Ctrl keeps its meaning. Returns
 * a function that stops listening.
 */
export function installCtrlSelect(doc: Document = document): () => void {
  let press: { id: number; x: number; y: number; spot: Spot; before: Selection; hitNothing: boolean; box: boolean } | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  /**
   * The node the person is at: the active one, kept once Excalidraw forgets it, as it does when the pointer crosses the
   * middle of another node on its way, and until they leave it for the canvas.
   */
  let atHand: string | null = null;
  const look = (app: AppState) => {
    atHand = activeIn(app) ?? (doc.activeElement?.matches(CONTAINER) ? null : atHand);
  };
  /** The press was taken from a control or a header: the click the browser makes of it is not theirs either. */
  let taken = false;

  const onPointerDown = (event: PointerEvent) => {
    if (!event.isTrusted) return;
    press = null;
    taken = false;
    const api = canvasStore.getState().api;
    if (!api) return;
    const app = api.getAppState();
    look(app);
    const at = atHand;
    // Any press on the canvas leaves it; the next move finds the one that is active by then.
    if (event.target instanceof Element && event.target.closest(CONTAINER)) atHand = null;
    if (event.button !== 0 || !ctrlAlone(event)) return;
    const spot = spotOf(event, api);
    const hand = app.activeTool.type === "hand";
    if (!spot || app.viewModeEnabled || ctrlTaken(app) || !(app.activeTool.type === "selection" || (hand && spot.node))) return;
    const joins = at !== null && at !== spot.node && !app.selectedElementIds[at] && nodeInSight(at);
    const before = { selectedElementIds: joins ? { ...app.selectedElementIds, [at]: true as const } : app.selectedElementIds, selectedGroupIds: app.selectedGroupIds };
    // At once: Excalidraw reads its state in the press that follows.
    if (hand || joins || app.activeEmbeddable) {
      flushSync(() => {
        if (hand) api.setActiveTool({ type: "selection" });
        api.updateScene({ appState: { activeEmbeddable: null, ...before } });
      });
    }
    press = { id: event.pointerId, x: event.clientX, y: event.clientY, spot, before, hitNothing: false, box: false };
    const canvas = spot.on === "chrome" ? doc.querySelector(CANVAS) : null;
    if (canvas) {
      taken = true;
      handToCanvas(event, canvas, true);
      // The keys are the canvas's from here on, as after a press on it.
      doc.querySelector<HTMLElement>(CONTAINER)?.focus({ preventScroll: true });
    } else readAsShift(event);
  };

  // What Excalidraw made of the press: on nothing, it clears the selection or draws a selection box from there.
  const stopPress = canvasStore.getState().api?.onPointerDown((_tool, { hit, resize }) => {
    if (!press || hit.element || resize.isResizing) return;
    press.hitNothing = true;
    press.box = !hit.hasHitCommonBoundingBoxOfSelectedElements;
  });

  const onPointerMove = (event: PointerEvent) => {
    if (!event.isTrusted) return;
    const api = canvasStore.getState().api;
    if (!press && api) look(api.getAppState());
    if (press?.id === event.pointerId && press.box) readAsShift(event);
  };

  const onPointerUp = (event: PointerEvent) => {
    // A press on one of its controls activated a node (liveControls.ts).
    const api = canvasStore.getState().api;
    if (!press && event.isTrusted && api) look(api.getAppState());
    // The browser's click comes before this, if it comes at all.
    if (taken) setTimeout(() => (taken = false), 0);
    if (!event.isTrusted || press?.id !== event.pointerId) return;
    const { x, y, spot, before, hitNothing } = press;
    press = null;
    // Whatever is held by now: the press said what the click is.
    readAsShift(event);
    if (Math.hypot(event.clientX - x, event.clientY - y) > CLICK_SLOP || (!spot.node && !hitNothing)) return;
    // Excalidraw is not done with this release: its own listeners come after this capture one.
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      const api = canvasStore.getState().api;
      const node = spot.node === null ? null : api?.getSceneElements().find((e) => e.id === spot.node);
      // A node grouped with drawn shapes (Ctrl+G) goes with them, as Excalidraw has it.
      if (!api || node === undefined || node?.groupIds.length) return;
      const selectedElementIds = node ? toggled(before.selectedElementIds, node.id, node.frameId) : before.selectedElementIds;
      if (sameIds(api.getAppState().selectedElementIds, selectedElementIds)) return;
      api.updateScene({ appState: { selectedElementIds, selectedGroupIds: before.selectedGroupIds, selectedLinearElement: null } });
    }, 0);
  };

  const onPointerCancel = () => {
    press = null;
    taken = false;
  };

  const onClick = (event: MouseEvent) => {
    if (!event.isTrusted || !taken) return;
    taken = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  };

  // Two quick Ctrl+clicks add a node and take it out again: not the double-click that selects it alone and activates it.
  const onDoubleClick = (event: MouseEvent) => {
    const api = canvasStore.getState().api;
    if (!api || !event.isTrusted || !ctrlAlone(event)) return;
    const spot = spotOf(event, api);
    if (spot?.node || spot?.on === "name") event.stopImmediatePropagation();
  };

  // Capture: before React's root, Excalidraw's own listeners on the window, and a node's controls.
  doc.addEventListener("pointerdown", onPointerDown, true);
  doc.addEventListener("pointermove", onPointerMove, true);
  doc.addEventListener("pointerup", onPointerUp, true);
  doc.addEventListener("pointercancel", onPointerCancel, true);
  doc.addEventListener("click", onClick, true);
  doc.addEventListener("dblclick", onDoubleClick, true);
  return () => {
    stopPress?.();
    doc.removeEventListener("pointerdown", onPointerDown, true);
    doc.removeEventListener("pointermove", onPointerMove, true);
    doc.removeEventListener("pointerup", onPointerUp, true);
    doc.removeEventListener("pointercancel", onPointerCancel, true);
    doc.removeEventListener("click", onClick, true);
    doc.removeEventListener("dblclick", onDoubleClick, true);
    if (timer !== null) clearTimeout(timer);
  };
}
