/** Managing chats, wired to the engine's list and link: what a screen calls. The rest of this folder is pure. */
import { createStore } from "zustand";
import { messages } from "@/i18n";
import { engineLink } from "../link";
import { engineMessages } from "../messages";
import { shellStore } from "../roster";
import { threadCommand } from "../threadCommand";
import type { Command } from "./change";
import { createChanges, searchMessages } from "./changes";
import { chatsOf, type ListChat } from "./chat";
import { archivedList } from "./list";
import { watchVisit } from "./visits";

type Raw = Readonly<Record<string, unknown>>;
type Rows = Readonly<Record<string, Raw>>;

/** The archive as last read: the list itself tells only of what is archived while it runs. */
const archive = createStore<{ rows: Rows }>()(() => ({ rows: {} }));

let held: { records: Rows; archived: Rows; loaded: Rows; chats: Record<string, ListChat> } | null = null;

function chats() {
  const { records, archived } = shellStore.getState().shell;
  const loaded = archive.getState().rows;
  if (held?.records !== records || held.archived !== archived || held.loaded !== loaded) {
    held = { records, archived, loaded, chats: chatsOf({ ...loaded, ...archived, ...records }) };
  }
  return held.chats;
}

async function send(threadId: string, command: Command) {
  await threadCommand(threadId, command);
  if (command.type !== "thread.delete") return;
  // The list tells of a deleted chat by leaving it out, which the archive read earlier cannot hear.
  const { [threadId]: _gone, ...rows } = archive.getState().rows;
  archive.setState({ rows });
}

export const chatChanges = createChanges({
  chats,
  subscribe: (listener) => {
    const list = shellStore.subscribe(listener);
    const old = archive.subscribe(listener);
    return () => {
      list();
      old();
    };
  },
  send,
});

function connected() {
  const { connection } = engineLink;
  if (!connection) throw new Error(messages(engineMessages).outOfReach);
  return connection;
}

/** Call when the archive is opened. */
export async function loadArchive(): Promise<void> {
  const answer = await connected().call<{ threads?: unknown }>("orchestration.getArchivedShellSnapshot", {});
  const rows: Record<string, Raw> = {};
  for (const thread of Array.isArray(answer?.threads) ? (answer.threads as Raw[]) : []) {
    if (typeof thread?.id === "string") rows[thread.id] = thread;
  }
  archive.setState({ rows });
}

/** The archived chats, the last archived first. */
export const archivedChats = (hiddenTags?: readonly string[] | null) =>
  archivedList(Object.values(chatChanges.view()), { archived: [], active: [] }, hiddenTags);

export const searchEngineMessages = async (query: string) => searchMessages((tag, payload) => connected().call(tag, payload), query);

/** While a chat is on screen: the engine learns it was seen. Returns what stops it. */
export function watchChat(threadId: string): () => void {
  return watchVisit({
    chat: () => chatChanges.view()[threadId],
    subscribe: chatChanges.subscribe,
    send: (visit) => threadCommand(threadId, { type: "thread.visit", ...visit }),
  });
}
