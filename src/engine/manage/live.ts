/** Managing chats, wired to the engine's list and link: what a screen calls. The rest of this folder is pure. */
import { createStore } from "zustand";
import { messages } from "@/i18n";
import { engineLink } from "../link";
import { engineMessages } from "../messages";
import { shellStore } from "../roster";
import { gatingChanges, heldImport } from "../imports";
import { inTerminalView } from "../nodes";
import { threadCommand } from "../threadCommand";
import type { Command } from "./change";
import { createChanges, searchMessages } from "./changes";
import { chatsOf, type ListChat } from "./chat";
import { archivedList } from "./list";
import { watchVisit } from "./visits";

type Raw = Readonly<Record<string, unknown>>;
type Rows = Readonly<Record<string, Raw>>;

/**
 * The archive as last read, and what was archived from here: the list tells of an archived chat by dropping it, as of a
 * deleted one.
 */
const archive = createStore<{ rows: Rows; read: boolean }>()(() => ({ rows: {}, read: false }));

/** Whether the archive was read this run: until then the archived chats are not all known. */
export const archiveRead = (): boolean => archive.getState().read;

/** The engine's whole row of every chat it keeps, the archived ones too, as far as they are read. */
export const everyRow = (): Rows => ({ ...archive.getState().rows, ...shellStore.getState().shell.archived, ...shellStore.getState().shell.records });

let held: { records: Rows; archived: Rows; loaded: Rows; gating: number; chats: Record<string, ListChat> } | null = null;

/** The rows without the imports not gated (`heldImport`): no list shows them, so nothing is done to them from one. */
const shown = (rows: Rows): Rows => Object.fromEntries(Object.entries(rows).filter(([id, row]) => !heldImport(id, row)));

function chats() {
  const { records, archived } = shellStore.getState().shell;
  const loaded = archive.getState().rows;
  const gating = gatingChanges();
  if (held?.records !== records || held.archived !== archived || held.loaded !== loaded || held.gating !== gating) {
    held = { records, archived, loaded, gating, chats: chatsOf(shown({ ...loaded, ...archived, ...records })) };
  }
  return held.chats;
}

/** What may be done to an import not gated: put it away, or delete it. Never back out of the archive, nor anything that would run it. */
const ON_HELD = new Set(["thread.archive", "thread.delete"]);

async function send(threadId: string, command: Command) {
  // Read before the engine answers: by then the list may have dropped it.
  const row = shellStore.getState().shell.records[threadId] ?? archive.getState().rows[threadId] ?? shellStore.getState().shell.archived[threadId];
  if (heldImport(threadId, row) && !ON_HELD.has(command.type)) throw new Error(messages(engineMessages).carry.why.held);
  // In terminal view its CLI holds the session: the list does nothing to the thread until it is back in chat view, but for its group, which is its card's and nothing its CLI reads.
  if (inTerminalView(threadId) && command.type !== "thread.group.set") throw new Error(messages(engineMessages).terminal.why.inTerminal);
  await threadCommand(threadId, command);
  const rows = { ...archive.getState().rows };
  if (command.type === "thread.delete") delete rows[threadId];
  else if (command.type === "thread.archive" && row) rows[threadId] = { ...row, archivedAt: new Date().toISOString() };
  else if (command.type === "thread.unarchive" && row) {
    // Back in the list already: the list is the one that knows it. Else it shows from here until the list does.
    if (shellStore.getState().shell.records[threadId]) delete rows[threadId];
    else rows[threadId] = { ...row, archivedAt: null };
  } else return;
  archive.setState({ rows });
}

// A row brought back is the list's again once the list has it: kept here, it would outlive a later removal.
shellStore.subscribe(({ shell }) => {
  const { rows } = archive.getState();
  const back = Object.keys(rows).filter((id) => rows[id].archivedAt === null && shell.records[id]);
  if (back.length > 0) archive.setState({ rows: Object.fromEntries(Object.entries(rows).filter(([id]) => !back.includes(id))) });
});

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
  archive.setState({ rows, read: true });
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
