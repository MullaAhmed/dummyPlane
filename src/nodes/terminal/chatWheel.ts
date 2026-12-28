import { coveredByCard } from "../far/covered";
import { sameGesture, startsSideways, type WheelSample } from "./terminalWheel";

/**
 * A wheel over a chat scrolls its conversation, not the canvas, as a terminal's scrolls its scrollback (./terminalWheel.ts
 * says why the wheel is caught on the Excalidraw container, in the capture phase). An inactive node takes no pointer: the
 * wheel lands on the canvas under it, so the chat is found by its box and scrolled here. Over the active one, the
 * conversation scrolls natively and only Excalidraw is kept from it. Who takes the wheel is decided once per gesture; a
 * conversation with nothing to scroll leaves it to the canvas.
 *
 * Over what asks for an answer or waits its turn (`data-chat-asks`), and over the message field (`data-takes-files`), the
 * long part under the pointer scrolls instead: a question's choices, a command, the reason of one, a long draft. So does
 * the field's list of commands (`data-chat-commands`), which lies over the conversation.
 */
export function keepChatWheel(root: HTMLElement, scroller: () => HTMLElement | null, canvas: HTMLElement): () => void {
  let last: WheelSample | undefined;
  let owned = false;
  /** What the gesture began over, in or above the field: read once per gesture, as measuring is not free. */
  let parts: HTMLElement[] = [];
  const onWheel = (event: WheelEvent) => {
    if (event.defaultPrevented) return;
    const sample = { time: event.timeStamp, x: event.clientX, y: event.clientY };
    const modifier = event.ctrlKey || event.metaKey || event.shiftKey;
    const box = scroller();
    if (modifier || !sameGesture(last, sample)) {
      const mine = !modifier && !startsSideways(event.deltaX, event.deltaY) && inView(root) && !coveredByCard(root) && over(root, event);
      parts = mine ? partsAt(root, event) : [];
      owned = mine && (parts.length > 0 || (box !== null && box.scrollHeight > box.clientHeight));
    }
    last = sample;
    if (!owned) return;
    event.stopPropagation();
    const target = event.target;
    if (parts.length > 0) {
      // In the active node the browser scrolls them itself, the one around once the inner one is at its end.
      if (target instanceof Node && parts[0].contains(target)) return;
      event.preventDefault();
      const part = parts.find((one) => (event.deltaY < 0 ? one.scrollTop > 0 : one.scrollTop + one.clientHeight < one.scrollHeight - 1));
      if (part) part.scrollTop += wheelPixels(event.deltaY, event.deltaMode, part.clientHeight);
      return;
    }
    if (!box) return;
    if (target instanceof Node && box.contains(target)) return;
    event.preventDefault();
    box.scrollTop += wheelPixels(event.deltaY, event.deltaMode, box.clientHeight);
  };
  canvas.addEventListener("wheel", onWheel, { capture: true, passive: false });
  return () => canvas.removeEventListener("wheel", onWheel, { capture: true });
}

/**
 * What scrolls under the pointer in the chat's field or over it, the innermost first: found by its box, as an inactive
 * node takes no pointer. Empty when nothing there is longer than its place.
 */
function partsAt(root: HTMLElement, event: WheelEvent): HTMLElement[] {
  // The list first: it opens out of the field's box, over the two others.
  const place = ["[data-chat-commands]", "[data-chat-asks]", "[data-takes-files]"].map((one) => root.querySelector<HTMLElement>(one)).find((one) => one && holds(one, event));
  if (!place) return [];
  return [place, ...place.querySelectorAll<HTMLElement>("*")]
    .filter((one) => one.scrollHeight > one.clientHeight + 1 && holds(one, event) && /auto|scroll/.test(getComputedStyle(one).overflowY))
    .reverse();
}

/**
 * A chat out of view keeps its size and its layout, in the canvas's top left corner (theme/excalidraw.css): by its box
 * alone, a wheel there would scroll it unseen, and the canvas would not move.
 */
const inView = (root: HTMLElement) => root.checkVisibility?.() !== false;

/** The event is over the chat: its target is in it (the active node), else the pointer is in its box. */
function over(root: HTMLElement, event: WheelEvent): boolean {
  if (event.target instanceof Node && root.contains(event.target)) return true;
  return holds(root, event);
}

/** The pointer is in its box. */
function holds(element: HTMLElement, event: WheelEvent): boolean {
  const rect = element.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 && event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom;
}

const LINE_PX = 16;

/** A wheel delta in pixels: lines and pages are how a mouse wheel counts on some systems. */
export function wheelPixels(deltaY: number, deltaMode: number, pageHeight: number): number {
  if (deltaMode === 1) return deltaY * LINE_PX;
  if (deltaMode === 2) return deltaY * pageHeight;
  return deltaY;
}
