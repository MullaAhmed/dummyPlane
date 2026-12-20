/** What the person does on a tab's picture, as the stream takes it. The picture is scaled with the canvas. */
import type { Size } from "./devices";
import type { PreviewStreamInput } from "./stream";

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

/** The page's pixel under a point of the screen; null outside the picture. */
export function pagePoint(_client: { x: number; y: number }, _box: Box, _page: Size): { x: number; y: number } | null {
  throw new Error("pagePoint is not written yet");
}

export function mouseInput(_action: "move" | "down" | "up", _event: PointerLike, _box: Box, _page: Size): PreviewStreamInput | null {
  throw new Error("mouseInput is not written yet");
}

export function wheelInput(_event: WheelLike, _box: Box, _page: Size): PreviewStreamInput | null {
  throw new Error("wheelInput is not written yet");
}

export function keyInput(_action: "down" | "up", _event: KeyLike): PreviewStreamInput | null {
  throw new Error("keyInput is not written yet");
}
