/**
 * A file of a chat's folder, opened from the chat's card as the Chat view opens one from a reply: in its page's right
 * panel. The page may not be there yet: the last file asked for waits for it a while (`./bridge.ts` sends it).
 */
export interface FileOfChat {
  threadId: string;
  /** From the chat's folder, checked to be in it (`@/openui/fileNames`). */
  path: string;
  line?: number;
}

/** Past this the person has gone on to something else: a page that comes at last opens nothing by itself. */
const WAITS_MS = 60_000;

let asked: { file: FileOfChat; at: number } | null = null;
const listeners = new Set<() => void>();

export function showFile(file: FileOfChat) {
  asked = { file, at: Date.now() };
  for (const heard of listeners) heard();
}

/** The file that waits, once. */
export function takeFile(): FileOfChat | null {
  const waits = asked;
  asked = null;
  return waits && Date.now() - waits.at < WAITS_MS ? waits.file : null;
}

export function onFile(heard: () => void): () => void {
  listeners.add(heard);
  return () => void listeners.delete(heard);
}
