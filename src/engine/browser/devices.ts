/*
 * The device sizes and the engine's bounds are upstream v0.1.16's, packages/shared/src/previewViewport.ts and
 * packages/contracts/src/preview.ts. Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */

/** The sizes a page is shown at: phones and tablets, sizes of one's own, and the size of picture to ask for. */

export interface Size {
  width: number;
  height: number;
}

export type ViewportSetting = { _tag: "fill" } | { _tag: "freeform"; width: number; height: number } | { _tag: "preset"; width: number; height: number; presetId: string };

export type DeviceKind = "laptop" | "desktop" | "tablet" | "phone";

export interface DevicePreset extends Size {
  id: string;
  label: string;
  kind: DeviceKind;
}

/** The kinds the engine knows by name. It refuses any other preset id, so a laptop or a desktop goes as a size of one's own. */
const NAMED: ReadonlySet<DeviceKind> = new Set(["phone", "tablet"]);

const device = (kind: DeviceKind, id: string, label: string, width: number, height: number): DevicePreset => ({ kind, id, label, width, height });

/** A short list, in the order the picker shows it. A preset changes the size alone: the page gets no touch and keeps its desktop user agent. */
export const DEVICES: readonly DevicePreset[] = [
  device("laptop", "laptop-1280x800", "Small laptop", 1280, 800),
  device("laptop", "laptop-1366x768", "HD laptop", 1366, 768),
  device("laptop", "laptop-1440x900", "Laptop", 1440, 900),
  device("laptop", "macbook-air-13", "MacBook Air 13″", 1470, 956),
  device("laptop", "macbook-pro-14", "MacBook Pro 14″", 1512, 982),
  device("laptop", "laptop-1536x864", "Full HD laptop", 1536, 864),
  device("laptop", "macbook-pro-16", "MacBook Pro 16″", 1728, 1117),
  device("desktop", "desktop-1920x1080", "Full HD", 1920, 1080),
  device("desktop", "desktop-2560x1440", "QHD", 2560, 1440),
  device("tablet", "ipad-mini", "iPad Mini", 768, 1024),
  device("tablet", "ipad-air", "iPad Air", 820, 1180),
  device("tablet", "ipad-pro", "iPad Pro", 1024, 1366),
  device("phone", "iphone-se", "iPhone SE", 375, 667),
  device("phone", "iphone-12-pro", "iPhone 12 Pro", 390, 844),
  device("phone", "iphone-14-pro-max", "iPhone 14 Pro Max", 430, 932),
  device("phone", "pixel-7", "Pixel 7", 412, 915),
];

/** The groups of the picker, in its order. */
export const DEVICE_KINDS: readonly DeviceKind[] = ["laptop", "desktop", "tablet", "phone"];

/** What the engine takes. */
const MIN = 240;
const MAX = 3840;
const MAX_AREA = 3840 * 2160;
/** The engine renders a page at twice its size: a picture asked larger is not sharper. */
const RENDER_SCALE = 2;
/**
 * While a page moves, the engine (t3 0.1.16, ServerBrowser attachViewer) sends frames at half the size asked for, and at
 * JPEG quality 50 at most: a picture asked at the size it is drawn then shows a moving page blurred and in blocks. So
 * twice that is asked for. The engine never sends a frame larger than what it renders, so a still frame costs no more.
 */
const MOTION_SCALE = 2;
/** Pictures are asked for in steps, so a zoom under way does not restart the stream at every frame. */
const STEP = 64;

/** The viewport of a listed size: a phone or a tablet by its name, a laptop or a desktop by its figures. */
export function deviceViewport(id: string, rotated?: boolean): ViewportSetting | null {
  const found = DEVICES.find((one) => one.id === id);
  if (!found) return null;
  const width = rotated ? found.height : found.width;
  const height = rotated ? found.width : found.height;
  return NAMED.has(found.kind) ? { _tag: "preset", presetId: id, width, height } : { _tag: "freeform", width, height };
}

/** The listed size a tab is set to, if any: a preset by its name, a size of one's own by its figures. */
export function deviceOf(viewport: ViewportSetting | undefined): DevicePreset | undefined {
  if (!viewport || viewport._tag === "fill") return undefined;
  if (viewport._tag === "preset") return DEVICES.find((one) => one.id === viewport.presetId);
  return DEVICES.find((one) => !NAMED.has(one.kind) && one.width === viewport.width && one.height === viewport.height);
}

/** Rounded, and held within what the engine takes. */
export function customViewport(width: number, height: number): ViewportSetting {
  const bound = (value: number) => Math.min(MAX, Math.max(MIN, Math.round(value) || MIN));
  const wide = bound(width);
  return { _tag: "freeform", width: wide, height: Math.min(bound(height), Math.floor(MAX_AREA / wide)) };
}

/**
 * The picture to ask for: twice the pixels it takes on the screen, so that frames of a moving page keep them.
 * Drawn at half what the engine renders or more, the whole of it, twice: the engine then never shrinks a frame,
 * moving or still. A frame it shrinks is blurred, and Chromium draws some pages wrong in one (upstream's own
 * captureViewport says so of backdrop filters).
 */
export function frameCap(shown: Size, zoom: number, pixelRatio: number, page: Size): Size {
  const along = (side: number, full: number) => {
    const rendered = full * RENDER_SCALE;
    const drawn = side * zoom * pixelRatio;
    if (drawn * MOTION_SCALE >= rendered) return rendered * MOTION_SCALE;
    return Math.min(rendered * MOTION_SCALE, Math.max(1, Math.ceil((drawn * MOTION_SCALE) / STEP)) * STEP);
  };
  return { width: along(shown.width, page.width), height: along(shown.height, page.height) };
}
