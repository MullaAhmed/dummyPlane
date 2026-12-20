import { coveredByCard } from "../far/covered";
import { sameGesture, startsSideways, type WheelSample } from "./terminalWheel";

/**
 * A wheel over a chat scrolls its conversation, not the canvas, as a terminal's scrolls its scrollback (./terminalWheel.ts
 * says why the wheel is caught on the Excalidraw container, in the capture phase). An inactive node takes no pointer: the
 * wheel lands on the canvas under it, so the chat is found by its box and scrolled here. Over the active one, the
 * conversation scrolls natively and only Excalidraw is kept from it. Who takes the wheel is decided once per gesture; a
 * conversation with nothing to scroll leaves it to the canvas.
 */
export function keepChatWheel(root: HTMLElement, scroller: () => HTMLElement | null, canvas: HTMLElement): () => void {
  let last: WheelSample | undefined;
  let owned = false;
  const onWheel = (event: WheelEvent) => {
    if (event.defaultPrevented) return;
    const sample = { time: event.timeStamp, x: event.clientX, y: event.clientY };
    const modifier = event.ctrlKey || event.metaKey || event.shiftKey;
    const box = scroller();
    if (modifier || !sameGesture(last, sample)) {
      owned = !modifier && !startsSideways(event.deltaX, event.deltaY) && inView(root) && box !== null && box.scrollHeight > box.clientHeight && !coveredByCard(root) && over(root, event);
    }
    last = sample;
    if (!owned || !box) return;
    event.stopPropagation();
    const target = event.target;
    if (target instanceof Node && box.contains(target)) return;
    event.preventDefault();
    box.scrollTop += wheelPixels(event.deltaY, event.deltaMode, box.clientHeight);
  };
  canvas.addEventListener("wheel", onWheel, { capture: true, passive: false });
  return () => canvas.removeEventListener("wheel", onWheel, { capture: true });
}

/**
 * A chat out of view keeps its size and its layout, in the canvas's top left corner (theme/excalidraw.css): by its box
 * alone, a wheel there would scroll it unseen, and the canvas would not move.
 */
const inView = (root: HTMLElement) => root.checkVisibility?.() !== false;

/** The event is over the chat: its target is in it (the active node), else the pointer is in its box. */
function over(root: HTMLElement, event: WheelEvent): boolean {
  if (event.target instanceof Node && root.contains(event.target)) return true;
  const rect = root.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0 && event.clientX >= rect.left && event.clientX <= rect.right && event.clientY >= rect.top && event.clientY <= rect.bottom;
}

const LINE_PX = 16;

/** A wheel delta in pixels: lines and pages are how a mouse wheel counts on some systems. */
export function wheelPixels(deltaY: number, deltaMode: number, pageHeight: number): number {
  if (deltaMode === 1) return deltaY * LINE_PX;
  if (deltaMode === 2) return deltaY * pageHeight;
  return deltaY;
}
