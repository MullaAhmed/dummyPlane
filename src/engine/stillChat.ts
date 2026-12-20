import { feedInput } from "./chatView";
import { feedOf, type FeedRow } from "./feed";
import { isSettled, type ChatEntry, type ChatState } from "./reducer";

/**
 * A chat as its view is drawn from it, the words being written aside. Text streams in twenty pieces a second, and each
 * makes a new `ChatState`: the view is not drawn again for it, only the row that shows those words (`wordsOf`).
 */
export interface StillChat {
  /** What the chat says of all but the words still being written: its `entries` may hold fewer of them than the store. */
  chat: ChatState;
  /** The list's rows (`./feed.ts`). A row nothing changed in is the same object as in the reading before. */
  rows: readonly FeedRow[];
}

/** The same reply, longer, where its words change no row but its own: it shows already, and its run is still at work. */
function grew(before: ChatEntry, after: ChatEntry, state: ChatState): boolean {
  if (before.kind !== "message" || after.kind !== "message" || after.role !== "assistant" || before.id !== after.id) return false;
  if (!before.streaming || !after.streaming || before.run !== after.run || before.at !== after.at || before.files !== after.files) return false;
  // A blank reply has no row yet, and the replies of a run that ended are read to tell which of them fold (`feedOf`).
  if (!before.text.trim() || !after.text.trim()) return false;
  const run = Object.values(state.runs).find((one) => one.ordinal === after.run);
  return run === undefined || !isSettled(run.status);
}

/** From `before` to `after`, nothing changed but the words of replies being written. */
export function onlyWords(before: ChatState, after: ChatState): boolean {
  for (const key of Object.keys(after) as (keyof ChatState)[]) if (key !== "entries" && before[key] !== after[key]) return false;
  return before.entries.length === after.entries.length && after.entries.every((entry, i) => entry === before.entries[i] || grew(before.entries[i], entry, after));
}

/** Reads one chat for one view: give it each state as it comes. The same object as long as only words came. */
export function readStill(): (chat: ChatState) => StillChat {
  let latest: ChatState | undefined;
  let still: StillChat | undefined;
  return (chat) => {
    if (still && (chat === latest || onlyWords(latest!, chat))) {
      latest = chat;
      return still;
    }
    latest = chat;
    return (still = { chat, rows: feedOf(feedInput(chat), still?.rows) });
  };
}

/** A message's words as they stand now; undefined for one that is not there. Looked for from the end, where text streams in. */
export function wordsOf(chat: ChatState, messageId: string): string | undefined {
  const entry = chat.entries.findLast((one) => one.id === messageId);
  return entry?.kind === "message" ? entry.text : undefined;
}
