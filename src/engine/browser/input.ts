/** What the person does on a tab's picture, as the stream takes it. The picture is scaled with the canvas. */
import type { Size } from "./devices";
import { previewStreamModifiers, type PreviewStreamInput, type PreviewStreamMouseButton } from "./stream";

export interface Box extends Size {
  left: number;
  top: number;
}

export interface PointerLike {
  clientX: number;
  clientY: number;
  button: number;
  buttons: number;
  detail: number;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

export interface WheelLike extends Omit<PointerLike, "button" | "buttons" | "detail"> {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
}

export interface KeyLike {
  key: string;
  code: string;
  keyCode: number;
  isComposing: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
}

const BUTTONS: readonly PreviewStreamMouseButton[] = ["left", "middle", "right"];
/** A wheel that counts in lines. */
const LINE_PX = 16;

const scaled = (client: { x: number; y: number }, box: Box, page: Size) => ({
  x: Math.round(((client.x - box.left) * page.width) / box.width),
  y: Math.round(((client.y - box.top) * page.height) / box.height),
});

/** The page's pixel under a point of the screen; null outside the picture. */
export function pagePoint(client: { x: number; y: number }, box: Box, page: Size): { x: number; y: number } | null {
  const inside = client.x >= box.left && client.y >= box.top && client.x <= box.left + box.width && client.y <= box.top + box.height;
  return inside && box.width > 0 && box.height > 0 ? scaled(client, box, page) : null;
}

export function mouseInput(action: "move" | "down" | "up", event: PointerLike, box: Box, page: Size): PreviewStreamInput | null {
  const client = { x: event.clientX, y: event.clientY };
  let at = pagePoint(client, box, page);
  // A release outside the picture still reaches the page, at its edge, or the button stays held there.
  if (!at && action === "up" && box.width > 0 && box.height > 0) {
    const { x, y } = scaled(client, box, page);
    at = { x: Math.min(page.width, Math.max(0, x)), y: Math.min(page.height, Math.max(0, y)) };
  }
  if (!at) return null;
  const held = action === "move" && event.buttons === 0;
  const button = held ? "none" : (BUTTONS[event.button] ?? "none");
  return { type: "mouse", action, ...at, button, buttons: event.buttons, clickCount: held ? 0 : event.detail, modifiers: previewStreamModifiers(event) };
}

export function wheelInput(event: WheelLike, box: Box, page: Size): PreviewStreamInput | null {
  const at = pagePoint({ x: event.clientX, y: event.clientY }, box, page);
  if (!at) return null;
  const unit = event.deltaMode === 1 ? LINE_PX : event.deltaMode === 2 ? page.height : 1;
  return { type: "wheel", ...at, deltaX: event.deltaX * unit, deltaY: event.deltaY * unit, modifiers: previewStreamModifiers(event) };
}

export function keyInput(action: "down" | "up", event: KeyLike): PreviewStreamInput | null {
  // A character still being composed comes later, whole, as text.
  if (event.isComposing) return null;
  const printable = [...event.key].length === 1 && !event.metaKey;
  // AltGr reads as Ctrl and Alt together: what it types is text, not a shortcut.
  const altGr = printable && event.ctrlKey && event.altKey;
  const typed = action === "down" && printable && (!event.ctrlKey || altGr);
  const { key, code, keyCode } = event;
  return { type: "key", action, key, code, keyCode, ...(typed ? { text: key } : {}), modifiers: altGr ? previewStreamModifiers({ ...event, ctrlKey: false, altKey: false }) : previewStreamModifiers(event) };
}
