import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { expandTerminal } from "@/nodes/terminal/minimize";
import { focusTerminal } from "@/nodes/terminal/registry";
import { currentWorkArea, laneOccupied } from "@/shell/lane";
import { BOTTOM_BAR_HEIGHT, LANE_ROOM, TOP_ROW_HEIGHT, workArea, type Insets } from "@/shell/layout";
import { setActiveTerminal } from "./activeTerminal";
import { signalArrival } from "./arrivalSignal";
import { canvasStore, fullSizeView } from "./canvasStore";
import { terminalWithKeyboard } from "./keyboardFocus";
import { nodeKindOf, type NodeKind } from "./nodeElement";
import { cameraMotion } from "./viewActions";
import { nodesShownIn } from "./groups";

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface Viewport {
  scrollX: number;
  scrollY: number;
  zoom: number;
  width: number;
  height: number;
}

/** The work area with the lane free: what the pure reckonings below take when they are given none. */
const FREE_LANE = workArea(false);

/**
 * The view stays when the terminal shows whole, at 100 %, in the zone utile
 * (`area`, shell/layout.ts): the canvas less the bars at the top, the command
 * bar's band at the bottom, the rails and, while it has an occupant, the lane.
 */
export function needsMove(rect: Rect, view: Viewport, area: Insets = FREE_LANE): boolean {
  if (view.zoom !== 1) return true;
  const left = rect.x + view.scrollX;
  const top = rect.y + view.scrollY;
  return left < area.left || top < area.top || left + rect.width > view.width - area.right || top + rect.height > view.height - area.bottom;
}

/** Whether the node is not wholly inside the zone utile `area`, at the zoom the view has: what a pan without zoom is for. */
function notWhole(rect: Rect, view: Viewport, area: Insets): boolean {
  const left = (rect.x + view.scrollX) * view.zoom;
  const top = (rect.y + view.scrollY) * view.zoom;
  return left < area.left || top < area.top || left + rect.width * view.zoom > view.width - area.right || top + rect.height * view.zoom > view.height - area.bottom;
}

/** The waiting notice would hide part of the node: an agent's question sits at the bottom of its terminal. */
function underWaitingNotice(rect: Rect, view: Viewport): boolean {
  const notice = document.querySelector("[data-waiting-notice]")?.getBoundingClientRect();
  if (!notice) return false;
  const left = rect.x + view.scrollX;
  const top = rect.y + view.scrollY;
  return left < notice.right && left + rect.width > notice.left && top < notice.bottom && top + rect.height > notice.top;
}

/**
 * The terminal at 100 %, centered in the usable area (`area`): clear of the rails and of an occupied lane. One wider
 * than the area keeps its left edge on the area's, where its lines start, and runs on under the lane's side.
 */
export function arrivalView(rect: Rect, viewport: { width: number; height: number }, area: Insets = FREE_LANE) {
  return fullSizeView(rect, viewport, area);
}

/** The gap an arrival leaves between the waiting notice and the node it moves clear of it. */
const NOTICE_GAP = 8;

/**
 * The arrival's view, clear of the waiting notice: in a small window the centred node would stand under it, its answers
 * hidden. It then goes to the notice's right, where the window holds it whole; its edge may pass under the right rail.
 */
function clearArrivalView(rect: Rect, view: Viewport, area: Insets) {
  const to = arrivalView(rect, view, area);
  const notice = document.querySelector("[data-waiting-notice]")?.getBoundingClientRect();
  if (!notice || !underWaitingNotice(rect, { ...view, scrollX: to.scrollX, scrollY: to.scrollY })) return to;
  const left = notice.right + NOTICE_GAP;
  return left + rect.width <= view.width ? { ...to, scrollX: left - rect.x } : to;
}

/** How long the activation an arrival in place made is told apart from another (Canvas reads it on its next change). */
const IN_PLACE_MS = 1000;

/** The node an arrival that leaves the view just activated, and when: Canvas must not bring it to 100 % for that. */
let inPlace: { nodeId: string; at: number } | null = null;

/**
 * Whether the activation of `nodeId` comes from an arrival that leaves the view (a launch, which showed its terminal
 * as it does): Canvas then keeps the zoom the person has, and does not bring the terminal to 100 %. Read once.
 */
export function arrivedInPlace(nodeId: string): boolean {
  const mark = inPlace;
  inPlace = null;
  return mark !== null && mark.nodeId === nodeId && Date.now() - mark.at <= IN_PLACE_MS;
}

/** How many frames (about two seconds) the keyboard is offered to an arriving node: after a workspace switch its terminal mounts late. */
export const FOCUS_FRAMES = 120;

/**
 * Offers the keyboard on each of the next frames until `focus` succeeds:
 * Excalidraw shows a node that was off screen once the view has moved, and
 * after a workspace switch its terminal may only be mounted a frame later.
 */
function focusSoon(focus: () => boolean, token: number, frames = FOCUS_FRAMES) {
  requestAnimationFrame(() => {
    // A newer arrival owns the keyboard: its loop replaces this one.
    if (token !== generation) return;
    if (!focus() && frames > 1) focusSoon(focus, token, frames - 1);
    else arriving = null;
  });
}

let generation = 0;
let arriving: string | null = null;

/** The node an arrival is still giving the keyboard to: a Ctrl+Tab repeat steps on from it, not from the terminal left. */
export function arrivingNode(): string | null {
  return arriving;
}

/** Gives the keyboard to the xterm of a terminal or of a fleet's session. */
function focusNodeInput(nodeId: string, kind: NodeKind | null): boolean {
  focusTerminal(nodeId);
  if (kind === "fleet") return document.activeElement?.closest(`[data-fleet="${nodeId}"]`) != null;
  return terminalWithKeyboard() === nodeId;
}

/**
 * Arrival on a node, shared by Ctrl+Tab and Ctrl+P:
 * the view moves only if needed; the node is activated as by a click in its
 * body, without selecting it, and the selection left behind is cleared: the
 * canvas keys (Suppr, arrows) must not act on a node out of sight. A terminal
 * takes the keyboard and flashes; a fleet gets the cursor in its
 * field. False when the node is not on the canvas. `moveView: false` leaves the view to the
 * caller: a launch, which has already shown its terminal (or its group) as it does. `viewOnly`: the view moves and the
 * terminal flashes, but it is not activated and the keyboard stays where it is.
 */
export function arrive(nodeId: string, { moveView = true, keepZoom = false, viewOnly = false }: { moveView?: boolean; keepZoom?: boolean; viewOnly?: boolean } = {}): boolean {
  const api = canvasStore.getState().api;
  let element = api?.getSceneElements().find((e) => e.id === nodeId);
  if (!api || !element) return false;
  // A folded group keeps its terminals off the screen: unfold it, then arrive.
  const folded = canvasStore.getState().frames.find((f) => f.group?.folded && nodesShownIn(f).includes(nodeId));
  if (folded) {
    void import("@/agents/groups").then(({ setGroupFolded }) => {
      setGroupFolded(folded.id, false);
      setTimeout(() => arrive(nodeId, { moveView, viewOnly }), 0);
    });
    return true;
  }
  // A minimized terminal expands first; the view and the activation take its element at full size.
  if (expandTerminal(nodeId)) element = api.getSceneElements().find((e) => e.id === nodeId) ?? element;
  const app = api.getAppState();
  const view = { scrollX: app.scrollX, scrollY: app.scrollY, zoom: app.zoom.value, width: app.width, height: app.height };
  const area = currentWorkArea();
  // `keepZoom` (Show on a notice): the view pans to the node at the zoom the person has, never to 100 %.
  const move = !moveView
    ? {}
    : keepZoom
      ? notWhole(element, view, area) || underWaitingNotice(element, view)
        ? centredIn(element, app, area)
        : {}
      : needsMove(element, view, area) || underWaitingNotice(element, view)
        ? clearArrivalView(element, view, area)
        : {};
  // A jump of the app's own: what the person types goes on to where they were writing, and Send keeps its agent.
  if (viewOnly) {
    api.updateScene({ appState: { ...move, selectedElementIds: {}, selectedGroupIds: {} } });
    if (nodeKindOf(element) === "terminal") signalArrival(nodeId);
    return true;
  }
  // Left where the launch showed it, at the person's zoom: the activation below must not zoom to 100 % (Canvas).
  inPlace = moveView && !keepZoom ? null : { nodeId, at: Date.now() };
  api.updateScene({
    appState: { ...move, activeEmbeddable: { element, state: "active" }, selectedElementIds: {}, selectedGroupIds: {} },
  });
  const kind = nodeKindOf(element);
  // Send goes here from now on (the activation reaches the command bar a frame later, and not at all for a repeat).
  if (kind === "terminal") setActiveTerminal(nodeId);
  generation += 1;
  arriving = nodeId;
  focusSoon(() => focusNodeInput(nodeId, kind), generation);
  // A fleet takes only the view and the keyboard of an arrival, not its flash
  // (the palette's Fleets row: "same view as an arrival").
  if (kind === "terminal") signalArrival(nodeId);
  return true;
}

/** Brings a node whole into the zone utile at 100 % if it is not, without activating it or taking the keyboard. False when it is gone. */
export function showNode(nodeId: string): boolean {
  const api = canvasStore.getState().api;
  const element = api?.getSceneElements().find((e) => e.id === nodeId);
  if (!api || !element) return false;
  const app = api.getAppState();
  const view = { scrollX: app.scrollX, scrollY: app.scrollY, zoom: app.zoom.value, width: app.width, height: app.height };
  const area = currentWorkArea();
  if (needsMove(element, view, area)) api.updateScene({ appState: arrivalView(element, view, area) });
  return true;
}

/**
 * Where a node counts as in sight: the window under the bars and above the command band, less the lane while it has
 * an occupant. The rails do not count: a node seen beside them is seen, and a launch that shows it leaves the view.
 */
function seenArea(occupied: boolean): Insets {
  return { top: TOP_ROW_HEIGHT, right: occupied ? LANE_ROOM : 0, bottom: BOTTOM_BAR_HEIGHT, left: 0 };
}

/**
 * The scroll that centres `element` in `area` at the zoom `app` has: what `scrollToContent`'s fit held to that zoom lands on.
 * One taller than the area keeps its top edge on the area's, as `fullSizeView` does: the header stays under the tab strip's edge, not cut by it.
 */
function centredIn(element: Rect, app: { width: number; height: number; zoom: { value: number } }, area: Insets) {
  const zoom = app.zoom.value;
  const tall = element.height * zoom > app.height - area.bottom - area.top;
  return {
    scrollX: (app.width - area.right + area.left) / 2 / zoom - (element.x + element.width / 2),
    scrollY: tall ? area.top / zoom - element.y : (app.height - area.bottom + area.top) / 2 / zoom - (element.y + element.height / 2),
  };
}

/**
 * Scrolls to a node added out of sight (Excalidraw mounts a node, and so
 * starts its agent, only once it is shown), at the zoom the view has, centred
 * in the work area: the app asked, so it glides for CAMERA_MS (at once under
 * reduced motion). False when it is gone. Excalidraw reads `canvasOffsets`
 * only when it fits: a fit held to the zoom the view has centres without zooming.
 * - A node in sight in the window, even partly, beside the rails included, leaves the view alone.
 * - One the occupied lane hides whole moves the view only if the node the person was at (the active one: the Fleet
 *   whose Launch the mission was pressed) stays in sight after it; else the view stays where the press was.
 * - `alongside`: nodes that came with it and stand beside it (the board a mission's Manager hangs under): the view
 *   shows them together, so none of them runs under the lane (`revealTogether`).
 */
export function revealNode(nodeId: string, { alongside = [] }: { alongside?: readonly string[] } = {}): boolean {
  const api = canvasStore.getState().api;
  const element = api?.getSceneElements().find((e) => e.id === nodeId);
  if (!api || !element) return false;
  const app = api.getAppState();
  const occupied = laneOccupied();
  const others = alongside.flatMap((id) => api.getSceneElements().find((e) => e.id === id && !e.isDeleted) ?? []);
  if (others.length > 0) return revealTogether(api, app, element, others, occupied);
  if (inSight(element, app, seenArea(occupied))) return true;
  const area = currentWorkArea();
  if (occupied && inSight(element, app, seenArea(false))) {
    const launcherId = app.activeEmbeddable?.element.id;
    const launcher = launcherId && launcherId !== nodeId ? api.getSceneElements().find((e) => e.id === launcherId && !e.isDeleted) : undefined;
    if (launcher && !inSight(launcher, { ...app, ...centredIn(element, app, area) }, seenArea(true))) return true;
  }
  return panTo(api, element, app, area);
}

/**
 * Pans the view to an element at the zoom the person has, centred in the usable area: what "Show" on a notice does for what an
 * agent made (a drawing, an output, a note). It activates nothing and takes no keyboard. False when it is not on the canvas.
 */
export function panToNode(nodeId: string): boolean {
  const api = canvasStore.getState().api;
  const element = api?.getSceneElements().find((e) => e.id === nodeId && !e.isDeleted);
  if (!api || !element) return false;
  return panTo(api, element, api.getAppState(), currentWorkArea());
}

/**
 * Pans as little as brings `rect` whole into the usable area, at the zoom the person has: for what the app just put on
 * the canvas beside the node they are at, which stays in view. Nothing moves when it shows already.
 */
export function panToShow(rect: Rect): void {
  const api = canvasStore.getState().api;
  if (!api) return;
  const app = api.getAppState();
  const zoom = app.zoom.value;
  const area = currentWorkArea();
  if (!notWhole(rect, { scrollX: app.scrollX, scrollY: app.scrollY, zoom, width: app.width, height: app.height }, area)) return;
  /** How far one axis goes, in the scene's units; the near edge wins for a box larger than the area. */
  const shift = (start: number, size: number, from: number, to: number) => (start < from || size > to - from ? from - start : Math.min(0, to - (start + size))) / zoom;
  const scrollX = app.scrollX + shift((rect.x + app.scrollX) * zoom, rect.width * zoom, area.left, app.width - area.right);
  const scrollY = app.scrollY + shift((rect.y + app.scrollY) * zoom, rect.height * zoom, area.top, app.height - area.bottom);
  // As in `revealTogether`: a point of the scene that lands in the area's centre under the scroll wanted.
  const centre = { x: (area.left + app.width - area.right) / 2 / zoom - scrollX, y: (area.top + app.height - area.bottom) / 2 / zoom - scrollY };
  const point = { type: "rectangle", x: centre.x - 0.5, y: centre.y - 0.5, width: 1, height: 1, angle: 0 } as ExcalidrawElement;
  api.scrollToContent(point, { ...cameraMotion("app"), fitToContent: true, minZoom: zoom, maxZoom: zoom, canvasOffsets: area });
}

function panTo(api: NonNullable<ReturnType<typeof canvasStore.getState>["api"]>, element: Parameters<typeof api.scrollToContent>[0], app: { zoom: { value: number } }, area: Insets): true {
  const zoom = app.zoom.value;
  api.scrollToContent(element, { ...cameraMotion("app"), fitToContent: true, minZoom: zoom, maxZoom: zoom, canvasOffsets: area });
  return true;
}

/**
 * Less than half of the node shows in the zone utile, at the zoom the view has: it was made somewhere the person is not
 * looking, so the notice of it offers "Show". Null when the element is not on the canvas on screen (gone, or in another workspace).
 */
export function mostlyOutOfSight(nodeId: string): boolean | null {
  const api = canvasStore.getState().api;
  const element = api?.getSceneElements().find((e) => e.id === nodeId && !e.isDeleted);
  if (!api || !element) return null;
  const app = api.getAppState();
  const area = seenArea(laneOccupied());
  const zoom = app.zoom.value;
  const left = Math.max((element.x + app.scrollX) * zoom, area.left);
  const top = Math.max((element.y + app.scrollY) * zoom, area.top);
  const right = Math.min((element.x + element.width + app.scrollX) * zoom, app.width - area.right);
  const bottom = Math.min((element.y + element.height + app.scrollY) * zoom, app.height - area.bottom);
  const shown = Math.max(0, right - left) * Math.max(0, bottom - top);
  return shown < (element.width * zoom * element.height * zoom) / 2;
}

/** How far past the work area a group of nodes may run and still be centred: what stands under the rail's and the lane's gaps and padding is no text. */
const SLACK = 64;

/**
 * `main` (the one that must mount, so some of it shows) and the nodes `others` that came beside it, at the zoom the view
 * has. Across, their box is centred in the work area when it fits or runs over it by little (`SLACK`: the gaps around the
 * area, where nothing readable stands); else, with the lane occupied, its right edge goes on the area's, so what the lane
 * would cut is never a node's end, and with it free its left edge goes on the area's, where the lines start. Down, `main` is centred as a reveal always did: it must show, and the others (placed beside it, and moved
 * as the team forms) are not what that depends on. The view stays when `main` shows and nothing runs under the lane. It
 * glides as a reveal does (audit 3 F-20).
 */
function revealTogether(api: ExcalidrawImperativeAPI, app: AppState, main: ExcalidrawElement, others: readonly ExcalidrawElement[], occupied: boolean): boolean {
  const nodes = [main, ...others];
  const zoom = app.zoom.value;
  const area = currentWorkArea();
  const left = Math.min(...nodes.map((n) => n.x));
  const right = Math.max(...nodes.map((n) => n.x + n.width));
  const underLane = occupied && (right + app.scrollX) * zoom > app.width - area.right;
  if (inSight(main, app, seenArea(occupied)) && !underLane) return true;
  const roomX = app.width - area.left - area.right;
  const width = (right - left) * zoom;
  const wide = occupied ? app.width - area.right - width : area.left;
  const scrollX = (width <= roomX + SLACK ? area.left + (roomX - width) / 2 : wide) / zoom - left;
  const scrollY = (area.top + (app.height - area.top - area.bottom) / 2) / zoom - (main.y + main.height / 2);
  // `scrollToContent` centres its target in the area: a point of the scene that lands there under the scroll wanted.
  const centre = { x: (area.left + app.width - area.right) / 2 / zoom - scrollX, y: (area.top + app.height - area.bottom) / 2 / zoom - scrollY };
  api.scrollToContent({ ...main, x: centre.x - 0.5, y: centre.y - 0.5, width: 1, height: 1 }, { ...cameraMotion("app"), fitToContent: true, minZoom: zoom, maxZoom: zoom, canvasOffsets: area });
  return true;
}

/** Some of the node shows in the zone utile (`area`), at the zoom the view has. */
function inSight(element: Rect, app: { scrollX: number; scrollY: number; zoom: { value: number }; width: number; height: number }, area: Insets): boolean {
  const zoom = app.zoom.value;
  const left = (element.x + app.scrollX) * zoom;
  const top = (element.y + app.scrollY) * zoom;
  return left + element.width * zoom > area.left && left < app.width - area.right && top + element.height * zoom > area.top && top < app.height - area.bottom;
}

/** Whether the canvas on screen shows some of the node `nodeId`, left of an occupied lane (deleted or on another workspace's canvas: no). */
export function nodeInSight(nodeId: string): boolean {
  const api = canvasStore.getState().api;
  const element = api?.getSceneElements().find((e) => e.id === nodeId && !e.isDeleted);
  return api !== null && api !== undefined && element !== undefined && inSight(element, api.getAppState(), seenArea(laneOccupied()));
}
