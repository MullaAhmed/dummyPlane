/**
 * What a chat's card opens in the right panel of the Chat view's page: a file of the chat's folder, as the page opens one
 * from a reply, or what one of its turns changed. The page may not be there yet: the last thing asked for waits for it a
 * while (`./bridge.ts` sends it).
 */
export interface FileOfChat {
  threadId: string;
  /** From the chat's folder, checked to be in it (`@/openui/fileNames`). */
  path: string;
  line?: number;
}

export interface TurnOfChat {
  threadId: string;
  /** The turn's run, as its checkpoint names it (`turnsOf`). */
  runId: string;
}

/** Past this the person has gone on to something else: a page that comes at last opens nothing by itself. */
const WAITS_MS = 60_000;

let asked: { what: FileOfChat | TurnOfChat; at: number } | null = null;
const listeners = new Set<() => void>();

function ask(what: FileOfChat | TurnOfChat) {
  asked = { what, at: Date.now() };
  for (const heard of listeners) heard();
}
export const showFile = (file: FileOfChat) => ask(file);
export const showTurn = (turn: TurnOfChat) => ask(turn);

/** What waits, once. */
export function takeAsked(): FileOfChat | TurnOfChat | null {
  const waits = asked;
  asked = null;
  return waits && Date.now() - waits.at < WAITS_MS ? waits.what : null;
}

export function onAsked(heard: () => void): () => void {
  listeners.add(heard);
  return () => void listeners.delete(heard);
}
