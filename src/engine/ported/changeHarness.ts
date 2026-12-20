/** Test helper: the changes module over a list and an engine a case drives by hand. */
import type { Command } from "../manage/change";
import { createChanges } from "../manage/changes";
import type { ListChat } from "../manage/chat";
import { byId, NOW } from "./engineRow";

export function harness(...rows: ListChat[]) {
  let chats = byId(rows);
  const listeners = new Set<() => void>();
  const sent: { threadId: string; command: Command; answer: () => void; refuse: (words: string) => void }[] = [];
  const changes = createChanges({
    chats: () => chats,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    send: (threadId, command) =>
      new Promise<void>((answer, reject) => {
        sent.push({ threadId, command, answer: () => answer(), refuse: (words) => reject(new Error(words)) });
      }),
    now: () => new Date(NOW),
  });
  /** The list says something new of a chat. */
  const list = (next: ListChat) => {
    chats = { ...chats, [next.id]: next };
    for (const listener of listeners) listener();
  };
  /** Lets what waits on an answer go on. */
  const settle = () => new Promise<void>((done) => setTimeout(done, 0));
  return { changes, sent, list, settle };
}
