import { engineBeginAnew, engineRestoreCopy } from "@/ipc/engine";
import { messageOf } from "./connection";
import { engineLink } from "./link";

/**
 * A start the chats' database stopped: gone, empty or damaged. The link is blocked on it, and nothing is tried again until
 * the person answers.
 */
export interface Damaged {
  /** When the copy on offer holds the chats as of, in ms since 1970; null when there is no copy. */
  copyAt: number | null;
  /** The engine's or dummyPlane's own words, for a line of detail. */
  detail: string;
}

/** What `error`, the link's when blocked, says of the database; null for any other error. */
export function damagedOf(error: unknown): Damaged | null {
  const found = /^engine-damaged: copy=(\d+|none): ([\s\S]*)$/.exec(messageOf(error));
  return found ? { copyAt: found[1] === "none" ? null : Number(found[1]), detail: found[2] } : null;
}

/** Runs one of the person's answers, then lets the link say where things stand, whichever way it went. */
const answer = (command: () => Promise<void>) => async () => {
  try {
    await command();
  } finally {
    engineLink.retryNow();
  }
};

/**
 * The copy on offer takes the database's place and the engine starts. Rejects with why it did not; where the engine
 * refused that copy too, the link's next error offers the one before it.
 */
export const bringBackCopy = answer(engineRestoreCopy);

/** The engine starts with no chats; the database and its copies are moved aside. */
export const beginAnew = answer(engineBeginAnew);
