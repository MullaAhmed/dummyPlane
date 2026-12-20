/**
 * Half-written messages put aside, to be taken back later. Kept in the storage given, read again at each call, so what
 * another window put aside is not lost. A full or broken storage is answered, never thrown.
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

const KEY = "chat.stash";

function isStashed(value: unknown): value is Stashed {
  const entry = value as Partial<Stashed> | null;
  return typeof entry?.id === "string" && typeof entry.at === "number" && typeof entry.text === "string" && Array.isArray(entry.files);
}

/** Null when the storage cannot be read: nothing may then be written over what it holds. */
function stored(storage: StashStorage): Stashed[] | null {
  let raw: string | null;
  try {
    raw = storage.getItem(KEY);
  } catch {
    return null;
  }
  if (raw === null) return [];
  try {
    const list: unknown = JSON.parse(raw);
    return Array.isArray(list) ? list.filter(isStashed) : [];
  } catch {
    // Text nobody can read any more is lost already; it must not close the stash for good.
    return [];
  }
}

function write(storage: StashStorage, list: Stashed[]): boolean {
  try {
    storage.setItem(KEY, JSON.stringify(list));
    return true;
  } catch {
    return false;
  }
}

/** What is put aside, newest first. */
export function readStash(storage: StashStorage): Stashed[] {
  return stored(storage) ?? [];
}

/** False when it was not kept (full, or the storage failed): the field must then keep the message. */
export function stashMessage(storage: StashStorage, message: Stashed): boolean {
  const list = stored(storage)?.filter((entry) => entry.id !== message.id);
  if (!list || list.length >= STASH_LIMIT) return false;
  return write(storage, [message, ...list]);
}

/** Takes one out, null when it is not there (any more). */
export function takeStashed(storage: StashStorage, id: string): Stashed | null {
  const list = stored(storage);
  const found = list?.find((entry) => entry.id === id);
  if (!list || !found) return null;
  // Handed back even if the removal cannot be written: listed twice is better than lost.
  write(storage, list.filter((entry) => entry !== found));
  return found;
}
