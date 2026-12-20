/** The sizes a page is shown at: phones and tablets, sizes of one's own, and the size of picture to ask for. */

export interface Size {
  width: number;
  height: number;
}

export type ViewportSetting = { _tag: "fill" } | { _tag: "freeform"; width: number; height: number } | { _tag: "preset"; width: number; height: number; presetId: string };

export interface DevicePreset extends Size {
  id: string;
  label: string;
  kind: "phone" | "tablet";
}

export const DEVICES: readonly DevicePreset[] = [];

export function deviceViewport(_id: string, _rotated?: boolean): ViewportSetting | null {
  throw new Error("deviceViewport is not written yet");
}

/** Rounded, and held within what the engine takes. */
export function customViewport(_width: number, _height: number): ViewportSetting {
  throw new Error("customViewport is not written yet");
}

/** The largest picture worth asking for. */
export function frameCap(_shown: Size, _zoom: number, _pixelRatio: number, _page: Size): Size {
  throw new Error("frameCap is not written yet");
}
