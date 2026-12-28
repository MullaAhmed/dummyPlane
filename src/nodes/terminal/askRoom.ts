import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { useEffect, type RefObject } from "react";
import { PADDING_TOP } from "@/agents/groupLayout";
import { withFramesHolding } from "@/agents/groupRoom";
import { spawnLayoutOf, writeLaidOut } from "@/agents/spawnTree";
import { isWire, rerouteWires } from "@/agents/wires";
import { canvasStore, type CanvasView } from "@/canvas/canvasStore";
import type { Rect } from "@/canvas/groups";
import { nodeKindOf } from "@/canvas/nodeElement";
import { isFoldedIn } from "@/canvas/strips";
import type { AskRoom, TerminalPayload } from "@/nodes/types";
import { currentWorkArea } from "@/shell/lane";
import type { Insets } from "@/shell/layout";
import { nodesStore, terminalOf } from "@/store/nodes";
import { isOnScreen } from "@/store/screen";

/**
 * The room a chat card takes for what its agent asks: while a question stands, the card is as tall as the question and
 * every choice of it need, within the screen, and once it is answered it has its own size again.
 *
 * It lies over its neighbours meanwhile (theme/excalidraw.css) rather than push them: nobody else moves, but for a group's
 * frame that must hold it, and what that frame then covers. Those are kept with the card (`TerminalPayload.askRoom`) and go
 * back with it, but for what somebody placed or resized meanwhile. A size the person gives the card meanwhile is theirs:
 * nothing is taken back, and it grows no more for that question. None of it is an undo step, moves the view or takes the
 * keyboard.
 */

/** A question longer than this scrolls: past it a card is a page. */
export const ASK_LIMIT = 860;

/** Kept clear between the grown card and the bars of the window. */
const MARGIN = 12;

/** Wait this long after what is asked last changed size before the card follows it. */
const SETTLE_MS = 120;

/** And this long after the last question went: another often comes at once, and the card would close and open again. */
const CLOSE_MS = 400;

/** The view is elsewhere, or the person is at something on the canvas: looked at again after this long. */
const RETRY_MS = 300;

type Box = Rect;
const boxOf = ({ x, y, width, height }: Rect): Box => ({ x, y, width, height });
const near = (a: number, b: number) => Math.abs(a - b) <= 0.5;
const sameSize = (a: Rect, b: Rect) => near(a.width, b.width) && near(a.height, b.height);
const samePlace = (a: Rect, b: Rect) => near(a.x, b.x) && near(a.y, b.y);
const sameBox = (a: Rect, b: Rect) => sameSize(a, b) && samePlace(a, b);

const random = () => Math.floor(Math.random() * 2 ** 31);
/** `e` at `box`, its version bumped as Excalidraw's newElementWith does (tests cannot load Excalidraw). */
const placed = (e: ExcalidrawElement, box: Box) => ({ ...e, ...box, version: e.version + 1, versionNonce: random(), updated: Date.now() }) as ExcalidrawElement;

/** The part of the canvas the window's bars leave free, in the scene's units; null before it is measured. */
function freeView({ scrollX, scrollY, width, height, zoom }: Pick<CanvasView, "scrollX" | "scrollY" | "width" | "height" | "zoom">, bars: Insets): Rect | null {
  if (!(width > 0) || !(height > 0) || !(zoom > 0)) return null;
  const [left, top] = [bars.left / zoom - scrollX, (bars.top + MARGIN) / zoom - scrollY];
  return { x: left, y: top, width: (width - bars.left - bars.right) / zoom, height: (height - bars.top - bars.bottom - 2 * MARGIN) / zoom };
}

/**
 * The box for a card whose own is `own` and that needs `needed` px of height: no smaller than its own, no taller than
 * ASK_LIMIT nor than the screen shows at 100 % (nor at the zoom it is seen at, when that is nearer). Its top left corner
 * stays, but it goes up as far as it must for its foot to stay in sight, when it was in sight itself: not over `ceiling`,
 * the top of its group.
 */
export function askBox(own: Box, needed: number, view: Pick<CanvasView, "scrollX" | "scrollY" | "width" | "height" | "zoom">, bars: Insets, ceiling = -Infinity): Box {
  const seen = freeView(view, bars);
  const most = seen ? Math.min(ASK_LIMIT, seen.height * Math.min(1, view.zoom)) : ASK_LIMIT;
  const height = Math.max(own.height, Math.min(Math.ceil(needed), Math.floor(most)));
  if (height <= own.height) return own;
  const inSight = seen && own.y >= seen.y && own.y < seen.y + seen.height && own.x < seen.x + seen.width && own.x + own.width > seen.x;
  if (!inSight) return { ...own, height };
  return { ...own, height, y: Math.min(own.y, Math.max(seen.y, ceiling, seen.y + seen.height - height)) };
}

/** Everything but the wires, which are drawn again from their ends, that stands elsewhere in `after` than in `before`; not `nodeId`. */
function movedBetween(before: readonly ExcalidrawElement[], after: readonly ExcalidrawElement[], nodeId: string): AskRoom["moved"] {
  const was = new Map(before.map((e) => [e.id, e]));
  return after.flatMap((e) => {
    const from = was.get(e.id);
    return !from || from === e || e.isDeleted || e.id === nodeId || isWire(e) || sameBox(from, e) ? [] : [{ id: e.id, from: boxOf(from), to: boxOf(e) }];
  });
}

/** `elements` with the card at `box`, its wires with it, and its group's frame grown to hold it. */
function withCardAt(elements: readonly ExcalidrawElement[], nodeId: string, box: Box): readonly ExcalidrawElement[] {
  const set = rerouteWires(
    elements.map((e) => (e.id === nodeId ? placed(e, box) : e)),
    new Set([nodeId]),
  );
  return withFramesHolding(set) ?? set;
}

/** The two growths of one question as one: what the first moved goes back to where it stood before it. */
function joined(first: AskRoom["moved"], then: AskRoom["moved"]): AskRoom["moved"] {
  const later = new Map(then.map((one) => [one.id, one]));
  const both = first.map((one) => {
    const next = later.get(one.id);
    later.delete(one.id);
    // Placed by somebody between the two: from there.
    return next ? { ...next, from: sameBox(one.to, next.from) ? one.from : next.from } : one;
  });
  return [...both, ...later.values()];
}

/**
 * The nodes in the card's group its growth left where they were. One found elsewhere after says that the group was laid out
 * again meanwhile, round the grown card (another agent of it finished): it closes up then, and not otherwise.
 */
function neighbours(elements: readonly ExcalidrawElement[], card: ExcalidrawElement, known: AskRoom["moved"]): AskRoom["moved"] {
  if (!card.frameId) return [];
  const listed = new Set(known.map((one) => one.id));
  return elements.flatMap((e) => (e.isDeleted || e === card || e.frameId !== card.frameId || nodeKindOf(e) === null || listed.has(e.id) ? [] : [{ id: e.id, from: boxOf(e), to: boxOf(e) }]));
}

/** `elements` with the card as tall as what it asks needs, and what is to be put back after; null when it stays as it is. */
export function askGrown(
  elements: readonly ExcalidrawElement[],
  nodeId: string,
  needed: number,
  room: AskRoom | undefined,
  look: { view: Pick<CanvasView, "scrollX" | "scrollY" | "width" | "height" | "zoom">; bars: Insets },
): { elements: readonly ExcalidrawElement[]; room: AskRoom } | null {
  const card = elements.find((e) => e.id === nodeId && !e.isDeleted);
  // Folded in its group's strip it has no room of its own; resized while it was grown, its size is the person's.
  if (!card || isFoldedIn(card) || (room && !sameSize(card, room.to))) return null;
  // Moved while it was grown: from where it now stands.
  const own = room ? (samePlace(card, room.to) ? room.from : { ...room.from, x: card.x, y: card.y }) : boxOf(card);
  const frame = card.frameId ? elements.find((e) => e.id === card.frameId && !e.isDeleted) : undefined;
  const box = askBox(own, Math.max(needed, card.height), look.view, look.bars, frame && frame.y + PADDING_TOP);
  if (box.height <= card.height) return null;
  const next = withCardAt(elements, nodeId, box);
  const to = next.find((e) => e.id === nodeId);
  if (!to) return null;
  const moved = joined(room?.moved ?? [], movedBetween(elements, next, nodeId));
  return { elements: next, room: { from: own, to: boxOf(to), moved: [...moved, ...neighbours(next, to, moved)] } };
}

/** `elements` with the card at its own size again and what its growth moved back where it stood, but for what somebody placed meanwhile. */
export function askClosed(elements: readonly ExcalidrawElement[], nodeId: string, { from, to, moved }: AskRoom): readonly ExcalidrawElement[] {
  const card = elements.find((e) => e.id === nodeId && !e.isDeleted);
  if (!card || !sameSize(card, to)) return elements;
  const back = new Map(moved.map((one) => [one.id, one]));
  let touched = !samePlace(card, to);
  const ids = new Set([nodeId]);
  const restored = elements.map((e) => {
    if (e === card) return placed(e, touched ? { ...from, x: e.x, y: e.y } : from);
    const one = back.get(e.id);
    if (!one || e.isDeleted) return e;
    if (!sameBox(e, one.to)) {
      touched = true;
      return e;
    }
    if (sameBox(one.from, one.to)) return e;
    ids.add(e.id);
    return placed(e, one.from);
  });
  const routed = rerouteWires(restored, ids);
  // Something came, went or was placed meanwhile: its tree and group close up around what is there now.
  const laid = touched ? (spawnLayoutOf(routed, nodeId) ?? routed) : routed;
  return withFramesHolding(laid) ?? laid;
}

/** The cards of `elements` that stand grown, with their rooms: one resized since has the size it was given. */
function standingRooms(elements: readonly ExcalidrawElement[]): Map<string, AskRoom> {
  const { nodes } = nodesStore.getState();
  return new Map(
    elements.flatMap((e) => {
      const room = e.isDeleted || nodeKindOf(e) !== "terminal" || isFoldedIn(e) ? undefined : terminalOf(nodes[e.id])?.askRoom;
      return room && sameSize(e, room.to) ? [[e.id, room] as const] : [];
    }),
  );
}

/** The box of its own that `card` has under its growth, wherever it was moved to since. */
const ownBox = (card: Rect, { from, to }: AskRoom): Box => ({ x: card.x, y: card.y + from.y - to.y, width: from.width, height: from.height });
const atOwnBoxes = (elements: readonly ExcalidrawElement[], rooms: ReadonlyMap<string, AskRoom>) =>
  elements.map((e) => {
    const room = rooms.get(e.id);
    return room ? ({ ...e, ...ownBox(e, room) } as ExcalidrawElement) : e;
  });

/**
 * `elements` with no card grown: what a browser is told of a canvas (src/leader/docs.ts), as the growth is this window's
 * alone. The wires go to the cards as they are there. Each keeps its version: it is the same change, told otherwise.
 */
export function atOwnSize(elements: readonly ExcalidrawElement[]): readonly ExcalidrawElement[] {
  const rooms = standingRooms(elements);
  if (rooms.size === 0) return elements;
  const was = new Map(elements.map((e) => [e.id, e]));
  return rerouteWires(atOwnBoxes(elements, rooms), new Set(rooms.keys())).map((e) => {
    const before = was.get(e.id);
    return before && isWire(e) && e !== before ? ({ ...e, version: before.version, versionNonce: before.versionNonce, updated: before.updated } as ExcalidrawElement) : e;
  });
}

/**
 * `elements` as `change` makes them, by somebody who sees each card at its own size (a browser). A card it touched grows
 * again over what it made: the box it was given is what it goes back to, with whatever that growth now moves. `rooms` are
 * those to keep with the cards, before the elements are written; none for a card made as tall as its growth.
 */
export function changedAtOwnSize(
  elements: readonly ExcalidrawElement[],
  change: (own: readonly ExcalidrawElement[]) => readonly ExcalidrawElement[],
): { elements: readonly ExcalidrawElement[]; rooms: Map<string, AskRoom | undefined> } {
  const standing = standingRooms(elements);
  const rooms = new Map<string, AskRoom | undefined>();
  if (standing.size === 0) return { elements: change(elements), rooms };
  const was = new Map(elements.map((e) => [e.id, e]));
  const own = atOwnBoxes(elements, standing);
  const untouched = new Set(own);
  const grown = change(own).map((e) => {
    const room = standing.get(e.id);
    if (!room) return e;
    if (untouched.has(e)) return was.get(e.id) ?? e;
    const [from, height] = [boxOf(e), room.to.height];
    if (e.isDeleted || from.height >= height) {
      rooms.set(e.id, undefined);
      return e;
    }
    const to = { ...from, y: from.y + room.to.y - room.from.y, height };
    rooms.set(e.id, { ...room, from, to });
    return { ...e, ...to } as ExcalidrawElement;
  });
  if (rooms.size === 0) return { elements: grown, rooms };
  const routed = rerouteWires(grown, new Set(rooms.keys()));
  const held = withFramesHolding(routed) ?? routed;
  const first = [...rooms].find(([, room]) => room);
  if (first?.[1]) rooms.set(first[0], { ...first[1], moved: joined(first[1].moved, movedBetween(routed, held, first[0])) });
  return { elements: held, rooms };
}

/** The person is dragging, resizing or drawing: nothing moves under the pointer. */
function gestured(): boolean {
  const app = canvasStore.getState().api?.getAppState();
  return Boolean(app && (app.selectedElementsAreBeingDragged || app.isResizing || app.isRotating || app.newElement || app.editingFrame));
}

/** The canvas the card stands on, when it is the one on screen and may be changed now. */
export function shownScene(nodeId: string): { payload: TerminalPayload; workspaceId: string; elements: readonly ExcalidrawElement[]; view: CanvasView } | null {
  const { api, view } = canvasStore.getState();
  const record = nodesStore.getState().nodes[nodeId];
  const payload = terminalOf(record);
  if (!api || !record || !payload || !isOnScreen(record.workspaceId) || gestured()) return null;
  return { payload, workspaceId: record.workspaceId, elements: api.getSceneElementsIncludingDeleted(), view };
}

/** Gives the card the room `needed`. False when it cannot be done now. */
export function growForAsk(nodeId: string, needed: number): boolean {
  const scene = shownScene(nodeId);
  if (!scene) return false;
  if (scene.payload.minimized) return true;
  const grown = askGrown(scene.elements, nodeId, needed, scene.payload.askRoom, { view: scene.view, bars: currentWorkArea() });
  if (!grown) return true;
  // Kept first: a scene saved grown always says what it goes back to.
  nodesStore.getState().update(nodeId, { askRoom: grown.room });
  return writeLaidOut(scene.workspaceId, grown.elements);
}

/** The card's own size again, once nothing is asked. False when it cannot be done now. */
export function closeAskRoom(nodeId: string): boolean {
  const room = terminalOf(nodesStore.getState().nodes[nodeId])?.askRoom;
  if (!room) return true;
  const scene = shownScene(nodeId);
  if (!scene) return false;
  // Minimized meanwhile, it kept the grown height for when it opens again.
  const { expandedHeight } = scene.payload;
  const kept = expandedHeight !== undefined && near(expandedHeight, room.to.height) ? { expandedHeight: room.from.height } : {};
  nodesStore.getState().update(nodeId, { askRoom: undefined, ...kept });
  const next = askClosed(scene.elements, nodeId, room);
  return next === scene.elements || writeLaidOut(scene.workspaceId, next);
}

const rem = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;

/** Beside the words of the question: its title, its answers and the field, and the last lines the agent said before it. */
const BESIDE_REM = 20;

/**
 * The height the card needs for what it asks to show whole with the last of the conversation over it: its own when it shows
 * whole already. Null while it is not laid out (out of view).
 */
export function askNeeds(card: HTMLElement): number | null {
  const part = card.querySelector<HTMLElement>("[data-ask-part]");
  const chat = part?.closest<HTMLElement>("[data-chat-height]");
  if (!part || !chat || chat.clientHeight === 0 || part.scrollHeight === 0) return null;
  if (part.scrollHeight <= part.clientHeight + 1) return card.offsetHeight;
  return card.offsetHeight - chat.clientHeight + part.scrollHeight + BESIDE_REM * rem();
}

/** Keeps the card the size `ask`, what it asks now, needs; its own once nothing is asked (null). */
export function useAskRoom(nodeId: string, card: RefObject<HTMLElement | null>, ask: string | null, minimized: boolean) {
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const later = (run: () => boolean, ms: number) => {
      clearTimeout(timer);
      timer = setTimeout(() => !run() && later(run, RETRY_MS), ms);
    };
    if (ask === null) {
      if (terminalOf(nodesStore.getState().nodes[nodeId])?.askRoom) later(() => closeAskRoom(nodeId), CLOSE_MS);
      return () => clearTimeout(timer);
    }
    const root = card.current;
    if (!root || minimized || typeof ResizeObserver === "undefined") return;
    const fit = () => {
      const needed = askNeeds(root);
      return needed === null || growForAsk(nodeId, needed);
    };
    const watch = new ResizeObserver(() => later(fit, SETTLE_MS));
    // What is asked, inside its scroll: the scroll's own size follows the card's.
    root.querySelectorAll("[data-ask-part] > *").forEach((part) => watch.observe(part));
    return () => {
      watch.disconnect();
      clearTimeout(timer);
    };
  }, [nodeId, card, ask, minimized]);
}
