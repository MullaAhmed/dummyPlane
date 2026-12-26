import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";

/** The lines one hatching is drawn with at most: this many take about 0.1 s and 100 MB. */
const LINES_MOST = 60_000;
/** Longer than this, a dashed line is drawn whole. */
const DASHED_MOST = 200_000;

/** How many lines rough.js hatches `element` with: four stroke widths apart, a tenth of a pixel at least. */
const linesOf = ({ width, height, strokeWidth }: ExcalidrawElement) => (Math.abs(width) + Math.abs(height)) / Math.max(strokeWidth * 4, 0.1);

/**
 * `elements` with what would hold the window for seconds, or take its memory, drawn plainly: a drawing so large that its
 * hatching has too many lines is filled whole, its dashes made one line. It keeps its place and its size, and can be moved,
 * made smaller or erased. The same list when there is none.
 */
export function withHeavyDrawingsPlain(elements: ExcalidrawElement[]): ExcalidrawElement[] {
  let any = false;
  const next = elements.map((e) => {
    if (e.type === "embeddable" || e.type === "frame" || e.type === "image" || e.type === "text") return e;
    const fill = e.fillStyle !== "solid" && linesOf(e) > LINES_MOST * 2;
    const line = e.strokeStyle !== "solid" && Math.max(Math.abs(e.width), Math.abs(e.height)) > DASHED_MOST;
    if (!fill && !line) return e;
    any = true;
    return { ...e, ...(fill ? { fillStyle: "solid" as const } : {}), ...(line ? { strokeStyle: "solid" as const } : {}) };
  });
  return any ? next : elements;
}
