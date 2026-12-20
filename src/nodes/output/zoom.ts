/**
 * An output's own zoom (the user, 2026-12-18: "output nodes need to be zoomable"): how large its content is drawn inside
 * its node or its tab, apart from the canvas's zoom. It is kept on the output's payload (`OutputPayload.zoom`), so the
 * node, its tab and the next launch all show the same. Absent is 100 %. Pure, so the payload reader can use it.
 */

/** From half size to double, in steps of a tenth for the buttons; the wheel and a pinch land between them. */
export const OUTPUT_ZOOM = { min: 0.5, max: 2, step: 0.1 } as const;

/** The zoom an output has when nobody changed it. */
export const OUTPUT_ZOOM_DEFAULT = 1;

/** `value` held between the limits, to a hundredth (a wheel's float arithmetic leaves no 1.2000000000000002 in a payload); 100 % for what is no number. */
export function clampZoom(value: number): number {
  if (!Number.isFinite(value)) return OUTPUT_ZOOM_DEFAULT;
  return Math.round(Math.min(OUTPUT_ZOOM.max, Math.max(OUTPUT_ZOOM.min, value)) * 100) / 100;
}

/** What a stored `raw` says: its zoom when it is a number other than 100 %, else undefined (the payload keeps nothing for 100 %). */
export function readZoom(raw: unknown): number | undefined {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return undefined;
  const zoom = clampZoom(raw);
  return zoom === OUTPUT_ZOOM_DEFAULT ? undefined : zoom;
}

/** The zoom as a whole percent, as the control reads it. */
export const zoomPercent = (zoom: number) => Math.round(zoom * 100);

/** The next tenth above (`direction` 1) or under (-1) `zoom`: 107 % goes to 110 % and to 100 %, so the buttons walk the same grid from wherever a pinch left it. */
export function stepZoom(zoom: number, direction: 1 | -1): number {
  const tenths = zoom / OUTPUT_ZOOM.step;
  const next = direction === 1 ? Math.floor(tenths + 1e-9) + 1 : Math.ceil(tenths - 1e-9) - 1;
  return clampZoom(next * OUTPUT_ZOOM.step);
}

/** Pixels of wheel delta that stand for one notch's change; a line is about this many pixels, a page this many. */
const LINE_PX = 16;
const PAGE_PX = 100;
/** The most a single event changes the zoom by: one notch of a mouse wheel (deltaY 100) is the change of a tenth, as Excalidraw's own wheel zoom, and a press of a button. */
const NOTCH_PX = 10;

/**
 * `exact` zoomed by one wheel event: by the event's delta, not by a step, so a pinch (many events of a pixel or two) moves it
 * by what the fingers moved and a notch of a mouse wheel by a tenth, as a press of a button does (100 %, 110 %, 120 %). Held
 * between the limits but not rounded: the caller keeps the exact value between events (a delta of 0.4 px is lost to a rounded
 * one), and stores `clampZoom` of it. Wheel up (a negative delta) is larger.
 */
export function wheelZoom(exact: number, deltaY: number, deltaMode = 0): number {
  const pixels = deltaMode === 1 ? deltaY * LINE_PX : deltaMode === 2 ? deltaY * PAGE_PX : deltaY;
  if (!Number.isFinite(pixels)) return exact;
  const change = Math.max(-NOTCH_PX, Math.min(NOTCH_PX, pixels)) / 100;
  return Math.min(OUTPUT_ZOOM.max, Math.max(OUTPUT_ZOOM.min, exact - change));
}
