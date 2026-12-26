import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { copyAppSelection } from "@/app/selectCopySetting";
import { isCoveredByCard } from "@/nodes/far/covered";
import { canvasStore } from "./canvasStore";
import { drawnOrder } from "./grownOnTop";
import { activateAsPress, LIVE_CONTROL, NODE_ID_ATTRIBUTE } from "./liveControls";

/**
 * Selecting the words of a chat card that is not active yet, at any zoom (the user, 2026-12-24: selecting text must
 * work on the canvas "without dragging the card"). Such a card takes no pointer: every press on it is the canvas's,
 * and stays so (a wheel, a pinch, a pan with the middle button or Space, a right click, Ctrl+ or Shift+click, a drag of
 * a selected card with the others, a drop, link mode, a press on a link or button in it). One press alone is taken:
 * the left button, no key held, the selection tool, on the words of an unselected card's conversation.
 * - Dragged: its words are selected as the pointer goes, then copied (`@/app/selectCopySetting`); the card becomes the
 *   active one without the view moving.
 * - Double or triple click: the word or the line under the pointer, the same.
 * - A plain click: once no second click came, the press is handed to the canvas as it was, so the card comes up as a
 *   click in its middle always brought it.
 */

/** How far the pointer goes before a press is a drag. */
const DRAG_PX = 4;
/** How long a second click is waited for, and how near it must land. */
export const CLICKS_MS = 450;
const CLICKS_PX = 6;
/** A press on these in a conversation is theirs, as before: the card is dragged or brought up. */
const NOT_WORDS = `${LIVE_CONTROL}, a[href], summary, label`;
/** The attribute that lets the pointer into a conversation for one press (theme/excalidraw.css). */
const PROBE = "data-dp-probe";

interface Caret {
  node: Text;
  offset: number;
}

/** The text position under (x, y), where the page lets the pointer reach. */
function caretAt(doc: Document, x: number, y: number): Caret | null {
  const position = (doc as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null }).caretPositionFromPoint?.(x, y);
  if (position) return position.offsetNode instanceof Text ? { node: position.offsetNode, offset: position.offset } : null;
  const range = doc.caretRangeFromPoint?.(x, y);
  return range?.startContainer instanceof Text ? { node: range.startContainer, offset: range.startOffset } : null;
}

/** Whether (x, y) is on a letter of `caret`'s text, not in the blank beside it. */
function onLetter(doc: Document, caret: Caret, x: number, y: number): boolean {
  const range = doc.createRange();
  const { length } = caret.node.data;
  for (const [from, to] of [
    [caret.offset - 1, caret.offset],
    [caret.offset, caret.offset + 1],
  ]) {
    if (from < 0 || to > length) continue;
    range.setStart(caret.node, from);
    range.setEnd(caret.node, to);
    for (const box of range.getClientRects()) if (x >= box.left - 2 && x <= box.right + 2 && y >= box.top - 1 && y <= box.bottom + 1) return true;
  }
  return false;
}

interface Under {
  nodeId: string;
  log: HTMLElement;
  caret: Caret;
}

type Scene = Pick<ExcalidrawImperativeAPI, "getAppState" | "getSceneElements">;
type Shape = ReturnType<ExcalidrawImperativeAPI["getSceneElements"]>[number];

/** How near a line or an arrow a press is on it, in screen px: Excalidraw's own reach for a thin stroke. */
const STROKE_REACH_PX = 8;

/** Whether the scene point (px, py) is on `shape`: within its box, or near its stroke for a line or an arrow. */
function onShape(shape: Shape, px: number, py: number, zoom: number): boolean {
  if (shape.type === "line" || shape.type === "arrow") {
    const reach = Math.max(STROKE_REACH_PX / zoom, shape.strokeWidth);
    const points = (shape as Shape & { points: readonly (readonly [number, number])[] }).points;
    for (let i = 1; i < points.length; i++) {
      const [ax, ay] = [shape.x + points[i - 1][0], shape.y + points[i - 1][1]];
      const [bx, by] = [shape.x + points[i][0], shape.y + points[i][1]];
      const length = (bx - ax) ** 2 + (by - ay) ** 2;
      const t = length === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * (bx - ax) + (py - ay) * (by - ay)) / length));
      if (Math.hypot(px - (ax + t * (bx - ax)), py - (ay + t * (by - ay))) <= reach) return true;
    }
    return false;
  }
  const [left, right] = shape.width < 0 ? [shape.x + shape.width, shape.x] : [shape.x, shape.x + shape.width];
  const [top, bottom] = shape.height < 0 ? [shape.y + shape.height, shape.y] : [shape.y, shape.y + shape.height];
  return px >= left && px <= right && py >= top && py <= bottom;
}

/**
 * The id of what the scene draws on top at the screen point (x, y), in its own order: a node, a note, a drawn shape. A
 * group's frame is under what it holds and is not counted (its header is a part of the page, above the canvas, that
 * takes its press itself). Null for the bare canvas.
 */
export function topmostAt(scene: Scene, x: number, y: number): string | null {
  const { zoom, scrollX, scrollY, offsetLeft, offsetTop } = scene.getAppState();
  const px = (x - offsetLeft) / zoom.value - scrollX;
  const py = (y - offsetTop) / zoom.value - scrollY;
  const shapes = drawnOrder(scene.getSceneElements());
  for (let i = shapes.length - 1; i >= 0; i--) {
    const shape = shapes[i];
    if (shape.isDeleted || shape.type === "frame" || shape.type === "magicframe") continue;
    if (onShape(shape, px, py, zoom.value)) return shape.id;
  }
  return null;
}

/**
 * The words of an inactive, unselected chat card's conversation under (x, y), let in for the press; null for none. Only
 * the topmost thing of the scene there may answer: a press on a card, a note or a drawing lying over a chat is theirs.
 */
export function wordsUnder(doc: Document, x: number, y: number): Under | null {
  const api = canvasStore.getState().api;
  if (!api) return null;
  const nodeId = topmostAt(api, x, y);
  if (!nodeId) return null;
  const { activeEmbeddable, selectedElementIds } = api.getAppState();
  if ((activeEmbeddable?.state === "active" && activeEmbeddable.element.id === nodeId) || selectedElementIds[nodeId] || isCoveredByCard(nodeId)) return null;
  const log = doc.querySelector<HTMLElement>(`.excalidraw [${NODE_ID_ATTRIBUTE}="${CSS.escape(nodeId)}"] [data-chat] [role="log"]`);
  if (!log) return null;
  const box = log.getBoundingClientRect();
  if (x < box.left || x > box.right || y < box.top || y > box.bottom) return null;
  log.setAttribute(PROBE, "");
  const hit = doc.elementFromPoint(x, y);
  const caret = hit && log.contains(hit) && !hit.closest(NOT_WORDS) ? caretAt(doc, x, y) : null;
  if (caret && log.contains(caret.node) && onLetter(doc, caret, x, y)) return { nodeId, log, caret };
  log.removeAttribute(PROBE);
  return null;
}

const WORD = /[\p{L}\p{N}_'’-]/u;

/** The word around `caret`, selected. */
function selectWord(selection: Selection, { node, offset }: Caret) {
  const text = node.data;
  let from = Math.min(offset, text.length);
  let to = from;
  if (!WORD.test(text[from] ?? "") && WORD.test(text[from - 1] ?? "")) from -= 1;
  while (from > 0 && WORD.test(text[from - 1])) from -= 1;
  to = Math.max(to, from);
  while (to < text.length && WORD.test(text[to])) to += 1;
  if (to === from) to = Math.min(text.length, from + 1);
  selection.setBaseAndExtent(node, from, node, to);
}

/** The line of the conversation around `caret` (its paragraph, item or code block), selected. */
function selectLine(selection: Selection, { node }: Caret, log: HTMLElement) {
  const block = node.parentElement?.closest("p, li, pre, h1, h2, h3, h4, h5, h6, blockquote, td, th") ?? node.parentElement;
  if (!block || !log.contains(block)) return;
  const range = node.ownerDocument.createRange();
  range.selectNodeContents(block);
  selection.removeAllRanges();
  selection.addRange(range);
}

/** For the canvas's life: see above. Returns what stops it. */
export function installSelectInCard(doc: Document = document, trusted: (event: Event) => boolean = (event) => event.isTrusted): () => void {
  const win = doc.defaultView!;
  let space = false;
  /** While the press of a plain click is handed on: this module does not take it again. */
  let replaying = false;
  let press: (Under & { x: number; y: number; moved: boolean; count: number; canvas: HTMLCanvasElement }) | null = null;
  /** The last press taken, to tell a second click from it. */
  let clicks: { nodeId: string; count: number; at: number; x: number; y: number } | null = null;
  /** A plain click waiting to be handed to the canvas, with the view it was made in. */
  let pending: { nodeId: string; x: number; y: number; canvas: HTMLCanvasElement; view: string; timer: ReturnType<typeof setTimeout> } | null = null;

  const viewNow = () => {
    const state = canvasStore.getState().api?.getAppState();
    return state ? `${state.zoom.value}:${state.scrollX}:${state.scrollY}` : "";
  };

  /** The press ends with no release heard (cancelled, the window left): the conversation keeps no pointer. */
  const letGo = () => {
    press?.log.removeAttribute(PROBE);
    press = null;
  };

  /**
   * The waiting click, handed to the canvas now, as it was pressed: only while the view is the one it was made in and the
   * card is still the topmost thing there, never active; else dropped.
   */
  const handOn = () => {
    const click = pending;
    if (!click) return;
    pending = null;
    // Handed on, it is the canvas's click: a press after it starts anew.
    clicks = null;
    clearTimeout(click.timer);
    const api = canvasStore.getState().api;
    const active = api?.getAppState().activeEmbeddable;
    if (!api || !click.canvas.isConnected || viewNow() !== click.view || topmostAt(api, click.x, click.y) !== click.nodeId || (active?.state === "active" && active.element.id === click.nodeId)) return;
    doc.getSelection()?.removeAllRanges();
    const init = { bubbles: true, cancelable: true, composed: true, clientX: click.x, clientY: click.y, button: 0, pointerId: 1, isPrimary: true, pointerType: "mouse" };
    replaying = true;
    try {
      click.canvas.dispatchEvent(new PointerEvent("pointerdown", { ...init, buttons: 1 }));
      click.canvas.dispatchEvent(new PointerEvent("pointerup", { ...init, buttons: 0 }));
    } finally {
      replaying = false;
    }
  };
  /** Anything else the person does first (a key, a wheel): the waiting click goes before it. */
  const before = () => handOn();

  const onKey = (event: KeyboardEvent) => {
    if (event.type === "keydown" && trusted(event)) handOn();
    if (event.key !== " ") return;
    const field = event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"]');
    if (!field) space = event.type === "keydown";
  };
  const onBlur = () => {
    space = false;
    letGo();
  };

  const onDown = (event: PointerEvent) => {
    if (replaying || !trusted(event)) return;
    const takes = event.button === 0 && event.pointerType === "mouse" && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey && !space && event.target instanceof HTMLCanvasElement && event.target.closest(".excalidraw") !== null && canvasStore.getState().api?.getAppState().activeTool.type === "selection";
    const under = takes ? wordsUnder(doc, event.clientX, event.clientY) : null;
    const now = Date.now();
    const again = under !== null && clicks !== null && clicks.nodeId === under.nodeId && now - clicks.at < CLICKS_MS && Math.hypot(event.clientX - clicks.x, event.clientY - clicks.y) < CLICKS_PX;
    // Any other press: the waiting click goes first, before this one goes on. A second click on the words is no other.
    if (again) {
      clearTimeout(pending?.timer);
      pending = null;
    } else handOn();
    if (!under) return;
    // The canvas does not hear this press: it would drag the card.
    event.preventDefault();
    event.stopPropagation();
    const count = again ? clicks!.count + 1 : 1;
    clicks = { nodeId: under.nodeId, count, at: now, x: event.clientX, y: event.clientY };
    press = { ...under, x: event.clientX, y: event.clientY, moved: false, count, canvas: event.target as HTMLCanvasElement };
    const selection = doc.getSelection();
    if (!selection) return;
    if (count === 1) selection.collapse(under.caret.node, under.caret.offset);
    else if (count === 2) selectWord(selection, under.caret);
    else selectLine(selection, under.caret, under.log);
  };

  const onMove = (event: PointerEvent) => {
    if (!press || !trusted(event)) return;
    // Let go outside the window: no release came, and none will.
    if ((event.buttons & 1) === 0) return letGo();
    if (!press.moved && Math.hypot(event.clientX - press.x, event.clientY - press.y) < DRAG_PX) return;
    press.moved = true;
    if (press.count !== 1) return;
    const caret = caretAt(doc, event.clientX, event.clientY);
    if (caret && press.log.contains(caret.node)) doc.getSelection()?.setBaseAndExtent(press.caret.node, press.caret.offset, caret.node, caret.offset);
  };

  const onUp = (event: PointerEvent) => {
    const held = press;
    if (!held || replaying || !trusted(event)) return;
    letGo();
    const selection = doc.getSelection();
    const selected = selection !== null && !selection.isCollapsed && held.log.contains(selection.anchorNode);
    if ((held.moved || held.count > 1) && selected) {
      activateAsPress(held.nodeId);
      copyAppSelection(event.clientX, event.clientY, win);
      return;
    }
    if (held.moved) return;
    // A plain click: once no second one came, handed to the canvas as it was.
    pending = { nodeId: held.nodeId, x: held.x, y: held.y, canvas: held.canvas, view: viewNow(), timer: setTimeout(handOn, CLICKS_MS) };
  };

  doc.addEventListener("pointerdown", onDown, true);
  win.addEventListener("pointermove", onMove, true);
  win.addEventListener("pointerup", onUp, true);
  win.addEventListener("pointercancel", letGo, true);
  win.addEventListener("wheel", before, { capture: true, passive: true });
  win.addEventListener("keydown", onKey, true);
  win.addEventListener("keyup", onKey, true);
  win.addEventListener("blur", onBlur);
  return () => {
    clearTimeout(pending?.timer);
    pending = null;
    letGo();
    doc.removeEventListener("pointerdown", onDown, true);
    win.removeEventListener("pointermove", onMove, true);
    win.removeEventListener("pointerup", onUp, true);
    win.removeEventListener("pointercancel", letGo, true);
    win.removeEventListener("wheel", before, true);
    win.removeEventListener("keydown", onKey, true);
    win.removeEventListener("keyup", onKey, true);
    win.removeEventListener("blur", onBlur);
  };
}
