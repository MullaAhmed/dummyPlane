import { copyAppSelection } from "@/app/selectCopySetting";
import { isCoveredByCard } from "@/nodes/far/covered";
import { canvasStore } from "./canvasStore";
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

/** The words of an inactive, unselected chat card's conversation under (x, y), let in for the press; null for none. */
export function wordsUnder(doc: Document, x: number, y: number): Under | null {
  const api = canvasStore.getState().api;
  if (!api) return null;
  const { activeEmbeddable, selectedElementIds } = api.getAppState();
  for (const log of doc.querySelectorAll<HTMLElement>(`.excalidraw [${NODE_ID_ATTRIBUTE}] [data-chat] [role="log"]`)) {
    const nodeId = log.closest(`[${NODE_ID_ATTRIBUTE}]`)!.getAttribute(NODE_ID_ATTRIBUTE)!;
    if ((activeEmbeddable?.state === "active" && activeEmbeddable.element.id === nodeId) || selectedElementIds[nodeId] || isCoveredByCard(nodeId)) continue;
    const box = log.getBoundingClientRect();
    if (x < box.left || x > box.right || y < box.top || y > box.bottom) continue;
    log.setAttribute(PROBE, "");
    const hit = doc.elementFromPoint(x, y);
    const caret = hit && log.contains(hit) && !hit.closest(NOT_WORDS) ? caretAt(doc, x, y) : null;
    if (caret && log.contains(caret.node) && onLetter(doc, caret, x, y)) return { nodeId, log, caret };
    log.removeAttribute(PROBE);
    return null;
  }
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
  let clicks: { nodeId: string; count: number; at: number; x: number; y: number; timer?: ReturnType<typeof setTimeout> } | null = null;

  const onKey = (event: KeyboardEvent) => {
    if (event.key !== " ") return;
    const field = event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable="true"]');
    if (!field) space = event.type === "keydown";
  };
  const onBlur = () => (space = false);

  const onDown = (event: PointerEvent) => {
    if (replaying || !trusted(event) || event.button !== 0 || event.pointerType !== "mouse" || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || space) return;
    const canvas = event.target;
    if (!(canvas instanceof HTMLCanvasElement) || !canvas.closest(".excalidraw")) return;
    if (canvasStore.getState().api?.getAppState().activeTool.type !== "selection") return;
    const under = wordsUnder(doc, event.clientX, event.clientY);
    if (!under) return;
    // The canvas does not hear this press: it would drag the card.
    event.preventDefault();
    event.stopPropagation();
    const now = Date.now();
    const again = clicks && clicks.nodeId === under.nodeId && now - clicks.at < CLICKS_MS && Math.hypot(event.clientX - clicks.x, event.clientY - clicks.y) < CLICKS_PX;
    if (clicks?.timer) clearTimeout(clicks.timer);
    const count = again ? clicks!.count + 1 : 1;
    clicks = { nodeId: under.nodeId, count, at: now, x: event.clientX, y: event.clientY };
    press = { ...under, x: event.clientX, y: event.clientY, moved: false, count, canvas };
    const selection = doc.getSelection();
    if (!selection) return;
    if (count === 1) selection.collapse(under.caret.node, under.caret.offset);
    else if (count === 2) selectWord(selection, under.caret);
    else selectLine(selection, under.caret, under.log);
  };

  const onMove = (event: PointerEvent) => {
    if (!press || !trusted(event)) return;
    if (!press.moved && Math.hypot(event.clientX - press.x, event.clientY - press.y) < DRAG_PX) return;
    press.moved = true;
    if (press.count !== 1) return;
    const caret = caretAt(doc, event.clientX, event.clientY);
    if (caret && press.log.contains(caret.node)) doc.getSelection()?.setBaseAndExtent(press.caret.node, press.caret.offset, caret.node, caret.offset);
  };

  const onUp = (event: PointerEvent) => {
    const held = press;
    if (!held || replaying || !trusted(event)) return;
    press = null;
    held.log.removeAttribute(PROBE);
    const selection = doc.getSelection();
    const selected = selection !== null && !selection.isCollapsed && held.log.contains(selection.anchorNode);
    if ((held.moved || held.count > 1) && selected) {
      if (clicks) clicks.timer = undefined;
      activateAsPress(held.nodeId);
      copyAppSelection(event.clientX, event.clientY, win);
      return;
    }
    if (held.moved) return;
    // A plain click: once no second one came, handed to the canvas as it was.
    const { canvas, x, y } = held;
    const pending = clicks;
    if (!pending) return;
    pending.timer = setTimeout(() => {
      if (clicks === pending) clicks = null;
      selection?.removeAllRanges();
      const init = { bubbles: true, cancelable: true, composed: true, clientX: x, clientY: y, button: 0, pointerId: 1, isPrimary: true, pointerType: "mouse" };
      replaying = true;
      try {
        canvas.dispatchEvent(new PointerEvent("pointerdown", { ...init, buttons: 1 }));
        canvas.dispatchEvent(new PointerEvent("pointerup", { ...init, buttons: 0 }));
      } finally {
        replaying = false;
      }
    }, CLICKS_MS);
  };

  doc.addEventListener("pointerdown", onDown, true);
  win.addEventListener("pointermove", onMove, true);
  win.addEventListener("pointerup", onUp, true);
  win.addEventListener("keydown", onKey, true);
  win.addEventListener("keyup", onKey, true);
  win.addEventListener("blur", onBlur);
  return () => {
    if (clicks?.timer) clearTimeout(clicks.timer);
    press?.log.removeAttribute(PROBE);
    doc.removeEventListener("pointerdown", onDown, true);
    win.removeEventListener("pointermove", onMove, true);
    win.removeEventListener("pointerup", onUp, true);
    win.removeEventListener("keydown", onKey, true);
    win.removeEventListener("keyup", onKey, true);
    win.removeEventListener("blur", onBlur);
  };
}
