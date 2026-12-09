/** The zoom below which a node's chrome stops growing against it: floor / cap of tokens.css (10.5 / 21). */
export const CHROME_ZOOM_MIN = 0.5;

/**
 * The canvas zoom as a node's chrome reads it (`--dp-zoom`): held to 0.5 to 1 and rounded to steps of 0.05, so a wheel
 * turn restyles the chrome of every node at most once per step, and only while the step changes.
 */
export function chromeZoom(zoom: number): number {
  const held = Math.min(1, Math.max(CHROME_ZOOM_MIN, zoom));
  return Math.round(held * 20) / 20;
}
