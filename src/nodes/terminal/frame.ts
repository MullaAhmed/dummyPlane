import type { CSSProperties } from "react";

/**
 * A node's frame (unslop direction): a neutral hairline, a hairline in the
 * wait colour while its agent waits for the user, and a 1px ink frame when it
 * is selected. An agent's identity is its icon and status dot, never its frame;
 * only its kind may show there: the Decider's hairline is dotted, as its wires
 * are (`dotted`), so it reads as no worker at any zoom, in the same colours.
 *
 * Excalidraw's own selection outline is drawn right against that ink frame,
 * rounded as it is (scripts/excalidraw-thin-selection.mjs), so the two read as
 * one line, with the resize handles on its corners. The outline lies over the
 * seam between them: at a scale of 150 % the pane's frost covers half a pixel
 * there, and one line would read as two. From afar, where a node is
 * its card, it stays Excalidraw's box, a few pixels out. In the light palette the ink is dark, and so is a terminal's
 * body: there the border is a light line and the outline stands whole outside it (`--dp-select-inner`, `--dp-select-offset`).
 */
/** The rounded frame of a terminal, a Fleet or a subagent; its colours and its border are frameStyle's. */
export const NODE_FRAME = "relative flex h-full flex-col overflow-hidden rounded-xl";

/**
 * The area of a terminal's grid: 8px of air around it, so its text clears the
 * header, the frame's rounded corners and the scrollbar. The padding sits on
 * this wrapper, not on the host: the grid is sized from the host's client
 * size, which would include padding set on the host itself.
 */
export const TERMINAL_BODY = "relative min-h-0 flex-1 p-2";

export function frameStyle(selected: boolean, waiting: boolean, dotted = false): CSSProperties {
  const line = dotted ? "dotted" : "solid";
  const frame = `1px ${line} var(--dp-accent)`;
  if (selected) return dotted ? { border: frame } : { border: "1px solid var(--dp-select-inner)", outline: "2px solid var(--dp-accent)", outlineOffset: "var(--dp-select-offset)" };
  return { border: `1px ${line} ${waiting ? "var(--dp-wait)" : "var(--dp-line)"}` };
}
