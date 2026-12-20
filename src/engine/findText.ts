/**
 * Find in a chat: where the words asked for stand in its entries, read as they are shown rather than as they are
 * written, and the steps from one match to the next.
 */
import type { ChatEntry } from "./reducer";

export interface FindMatch {
  entryId: string;
  /** Which match of that entry's text, from 0. */
  occurrence: number;
}

/**
 * Every match of `query`, case ignored, in the chat's order: in messages (their Markdown marks and link targets left
 * out), in the titles of tool lines and in notices. A blank query matches nothing.
 */
export function findInChat(_entries: readonly ChatEntry[], _query: string): FindMatch[] {
  throw new Error("findInChat is not written yet");
}

/** The match `by` steps from `index`, round both ends; 0 when there is none. */
export function stepMatch(_index: number, _total: number, _by: 1 | -1): number {
  throw new Error("stepMatch is not written yet");
}

/** "2/5" for the second of five, "0/0" with no match. An index past the last (the chat changed) reads as the last. */
export function matchCount(_index: number, _total: number): string {
  throw new Error("matchCount is not written yet");
}
