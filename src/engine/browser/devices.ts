/*
 * The device sizes and the engine's bounds are T3 Code v0.1.16's, packages/shared/src/previewViewport.ts and
 * packages/contracts/src/preview.ts. Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */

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

const device = (kind: DevicePreset["kind"], id: string, label: string, width: number, height: number): DevicePreset => ({ kind, id, label, width, height });

/** A preset changes the size alone: the page gets no touch and keeps its desktop user agent. */
export const DEVICES: readonly DevicePreset[] = [
  device("phone", "iphone-se", "iPhone SE", 375, 667),
  device("phone", "iphone-xr", "iPhone XR", 414, 896),
  device("phone", "iphone-12-pro", "iPhone 12 Pro", 390, 844),
  device("phone", "iphone-14-pro-max", "iPhone 14 Pro Max", 430, 932),
  device("phone", "pixel-7", "Pixel 7", 412, 915),
  device("phone", "samsung-galaxy-s8-plus", "Samsung Galaxy S8+", 360, 740),
  device("phone", "samsung-galaxy-s20-ultra", "Samsung Galaxy S20 Ultra", 412, 915),
  device("phone", "samsung-galaxy-a51-71", "Samsung Galaxy A51/71", 412, 914),
  device("phone", "galaxy-z-fold-5", "Galaxy Z Fold 5", 344, 882),
  device("phone", "surface-duo", "Surface Duo", 540, 720),
  device("tablet", "ipad-mini", "iPad Mini", 768, 1024),
  device("tablet", "ipad-air", "iPad Air", 820, 1180),
  device("tablet", "ipad-pro", "iPad Pro", 1024, 1366),
  device("tablet", "surface-pro-7", "Surface Pro 7", 912, 1368),
  device("tablet", "asus-zenbook-fold", "Asus Zenbook Fold", 853, 1280),
  device("tablet", "nest-hub", "Nest Hub", 1024, 600),
  device("tablet", "nest-hub-max", "Nest Hub Max", 1280, 800),
];

/** What the engine takes. */
const MIN = 240;
const MAX = 3840;
const MAX_AREA = 3840 * 2160;
/** The engine renders a page at twice its size: a picture asked larger is not sharper. */
const RENDER_SCALE = 2;
/** Pictures are asked for in steps, so a zoom under way does not restart the stream at every frame. */
const STEP = 64;

export function deviceViewport(id: string, rotated?: boolean): ViewportSetting | null {
  const found = DEVICES.find((one) => one.id === id);
  if (!found) return null;
  return { _tag: "preset", presetId: id, width: rotated ? found.height : found.width, height: rotated ? found.width : found.height };
}

/** Rounded, and held within what the engine takes. */
export function customViewport(width: number, height: number): ViewportSetting {
  const bound = (value: number) => Math.min(MAX, Math.max(MIN, Math.round(value) || MIN));
  const wide = bound(width);
  return { _tag: "freeform", width: wide, height: Math.min(bound(height), Math.floor(MAX_AREA / wide)) };
}

/** The largest picture worth asking for: the node's pixels on the screen, never past what the engine renders. */
export function frameCap(shown: Size, zoom: number, pixelRatio: number, page: Size): Size {
  const along = (side: number, full: number) => Math.min(full * RENDER_SCALE, Math.max(1, Math.ceil((side * zoom * pixelRatio) / STEP)) * STEP);
  return { width: along(shown.width, page.width), height: along(shown.height, page.height) };
}
