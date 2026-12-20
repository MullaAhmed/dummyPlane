/**
 * Earlier messages brought back into the field with the up and down arrows. Only what the person sent is recalled, and
 * a half-written message is never replaced.
 */
import type { ChatEntry } from "./reducer";

/** Where the arrows stand: the entry recalled, and its text as it was put in the field. */
export interface PastPosition {
  entryId: string;
  recalled: string;
}

/**
 * What the field reads after an arrow: an older message (`up`) or a newer one (`down`), empty with a null position past
 * the newest. Null when the arrow does nothing here: the field holds text that was not recalled, or was edited since, or
 * there is nothing older.
 */
export function recallPrompt(
  _entries: readonly ChatEntry[],
  _position: PastPosition | null,
  _direction: "up" | "down",
  _field: string,
): { position: PastPosition | null; text: string } | null {
  throw new Error("recallPrompt is not written yet");
}
