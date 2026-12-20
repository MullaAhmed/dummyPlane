/**
 * Half-written messages put aside, to be taken back later. Kept in the storage given, read again at each call, so what
 * another window put aside is not lost.
 */

export type StashStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** A file already uploaded, so it can be attached again without the file itself. */
export interface StashedFile {
  name: string;
  uploadedId: string;
}

export interface Stashed {
  id: string;
  at: number;
  text: string;
  files: StashedFile[];
}

/** A full stash refuses the next message: an old one is never dropped to make room. */
export const STASH_LIMIT = 100;

/** What is put aside, newest first. */
export function readStash(_storage: StashStorage): Stashed[] {
  throw new Error("readStash is not written yet");
}

/** False when it was not kept (full, or the storage failed): the field must then keep the message. */
export function stashMessage(_storage: StashStorage, _message: Stashed): boolean {
  throw new Error("stashMessage is not written yet");
}

/** Takes one out, null when it is not there (any more). */
export function takeStashed(_storage: StashStorage, _id: string): Stashed | null {
  throw new Error("takeStashed is not written yet");
}
