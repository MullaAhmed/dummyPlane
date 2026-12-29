/**
 * Open a conversation (the user, 2026-12-21): a chat of the engine (open, closed, archived, another project's) or a
 * Claude session saved on this PC, put on the canvas as a chat with its history. Never two at once: a conversation a
 * card shows already is that card's, and a session a terminal or a running `claude` holds is refused. A session goes
 * through the gate of "Continue as chat" (`./sessions.ts`): imported, its mode set, never above what opens it, moved
 * onto a kit, then its card placed. A chat's own session (the engine's import copies those too) is never opened as a
 * second thread: its chat is, or nothing.
 */
import type { Point } from "@/agents/terminals";
import { messages } from "@/i18n";
import { claudeSessionInfo, claudeSessionLive, claudeSessionsList, type ClaudeSession } from "@/ipc/claudeSessions";
import type { ChatMode } from "@/nodes/types";
import { closedHolding } from "@/store/closedCanvases";
import { nodesStore, sessionOf, updateSession } from "@/store/nodes";
import { everyClosedCanvas } from "@/store/places";
import { readTerminalOf } from "./cardsAnywhere";
import { stricter } from "./chatMode";
import { messageOf, type EngineConnection } from "./connection";
import { firstShell, sameFolder } from "./engine";
import { heldImport, isImported, markGating } from "./imports";
import { searchMessages } from "./manage/changes";
import { nodeOfThread } from "./nodes";
import { launchModel } from "./launchChat";
import { engineMessages } from "./messages";
import { cardOfThread, closedCardOf, reopenOn } from "./openThread";
import { placeChatOf } from "./placeChat";
import type { Raw } from "./reducer";
import { connected, forget, gateThread, holdBack, importSession, isImportOf, unarchive } from "./sessions";
import { readThreadSession } from "./threadSession";
import { applyShellItem, emptyShell } from "./shell";

const t = () => messages(engineMessages).carry;

/** One conversation that can be opened. */
export interface Conversation {
  kind: "chat" | "session";
  /** The thread's id, or the Claude session's. */
  id: string;
  title: string;
  folder?: string;
  /** When it last changed, in ms since 1970. */
  at: number;
  archived?: true;
  /** The line of a message that has the words, where the title does not. */
  line?: string;
  /** The card that shows it already: its chat's, or the terminal that holds the session ("Continue as chat" there). `closed`: the closed canvas it stands on. */
  card?: { nodeId: string; name: string; terminal?: true; closed?: string };
}

/**
 * What to open: a thread of the engine, or a Claude session by its id. `home`: the session of a thread of the person's
 * own upstream app, which they chose to continue in dummyPlane (`@/links/homeThread`): that engine's entry point is in its
 * transcript, and it is carried over all the same once no chat of ours runs on it.
 */
export type ConversationTarget = { thread: string } | { session: string; home?: true };

/** What an open did: the card that shows it now (`already`: it showed it before), or why not, in the person's words. */
export type Opened = { ok: true; nodeId: string; workspaceId: string; already?: true } | { ok: false; why: string; card?: string };

const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);
const timeOf = (value: unknown) => (typeof value === "string" ? Date.parse(value) || 0 : 0);
const nameOf = (nodeId: string) => sessionOf(nodesStore.getState().nodes[nodeId])?.name ?? "";

export type ThreadsOf = Awaited<ReturnType<typeof threadsOf>>;

/** The engine's threads now, open and archived, with its projects. */
export async function threadsOf(connection: EngineConnection) {
  const shell = applyShellItem(emptyShell, await firstShell(connection));
  const archived = await connection.call<{ threads?: Raw[] }>("orchestration.getArchivedShellSnapshot", {});
  const rows: Record<string, { record: Raw; archived: boolean }> = {};
  for (const [id, record] of Object.entries(shell.records)) rows[id] = { record, archived: false };
  for (const record of archived.threads ?? []) if (typeof record?.id === "string") rows[record.id] = { record, archived: true };
  const folderOf = (record: Raw) => text(record.worktreePath) ?? shell.projects[text(record.projectId) ?? ""]?.workspaceRoot;
  return { rows, folderOf };
}

/** The live card of chat `threadId` on the canvases read, and of the terminal holding session `sessionId`. */
const cardOfChat = (threadId: string) => nodeOfThread(threadId);
export const terminalOfSession = (sessionId: string, but?: string) =>
  Object.entries(nodesStore.getState().nodes).find(([id, record]) => {
    const payload = sessionOf(record);
    return id !== but && !nodesStore.getState().isClosed(id) && payload !== undefined && !payload.engine && payload.sessionId === sessionId;
  })?.[0];

/** The agent of a closed canvas whose terminal holds session `sessionId`. */
export const closedTerminalOf = (sessionId: string) => closedHolding(everyClosedCanvas(), (agent) => agent.sessionId === sessionId);
type Held = NonNullable<ReturnType<typeof closedCardOf>>;
const closedCard = ({ canvas, agent }: Held) => ({ nodeId: agent.id, name: agent.name, closed: canvas.name });

/** An agent of a closed canvas has the conversation: the person gets the canvas open again on it, an agent is told where it is. */
async function onClosed({ canvas, agent }: Held, at: OpenAt): Promise<Opened> {
  if (at.by) return { ok: false, why: t().why.onClosedCanvas(agent.name, canvas.name) };
  return { ok: true, ...(await reopenOn(canvas.id, agent.id)), already: true };
}

const holds = (title: string, words: readonly string[]) => words.every((word) => title.toLowerCase().includes(word));

/** How long the search of the messages is waited for. */
export const SEARCH_WAIT_MS = 8000;

/** The line of each thread's messages that has the words, as the engine finds them; none when it cannot say. */
async function saidIn(connection: EngineConnection, words: string): Promise<Map<string, string>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const given = new Promise<never[]>((resolve) => (timer = setTimeout(() => resolve([]), SEARCH_WAIT_MS)));
  const hits = await Promise.race([searchMessages((tag, payload) => connection.call(tag, payload), words).catch(() => []), given]);
  clearTimeout(timer);
  const lines = new Map<string, string>();
  for (const { threadId, snippet } of hits) if (!lines.has(threadId)) lines.set(threadId, snippet.replace(/\s+/g, " ").trim());
  return lines;
}

/**
 * The conversations to open: the engine's chats (but the imports nobody gated, `heldImport`), then the Claude sessions
 * saved on the default account (but the engine's own, listed as their chats), of `folder` and holding all `words` when
 * given, newest first, `limit` of each at most.
 *
 * With `later` and words, the chats' messages are searched too: the answer is still the title matches, at once, and
 * `later` is called once with them and, after the chats among them, those whose messages have the words. A search that
 * fails or takes too long calls it with the title matches alone.
 */
export async function conversations(query: { words?: string; folder?: string; limit?: number; began?: true } = {}, later?: (list: Conversation[]) => void): Promise<Conversation[]> {
  const words = (query.words ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const limit = query.limit ?? 50;
  const connection = await connected();
  const { rows, folderOf } = await threadsOf(connection);
  const all: Conversation[] = Object.entries(rows)
    .filter(([id, { record }]) => !heldImport(id, record))
    .map(([id, { record, archived }]): Conversation => {
      const card = cardOfChat(id);
      const shut = card ? null : closedCardOf(id);
      return {
        kind: "chat",
        id,
        title: text(record.title) ?? "",
        folder: folderOf(record),
        at: timeOf(record.updatedAt),
        ...(archived ? { archived: true as const } : {}),
        ...(card ? { card: { nodeId: card, name: nameOf(card) } } : shut ? { card: closedCard(shut) } : {}),
      };
    })
    .filter((chat) => !query.folder || (chat.folder !== undefined && sameFolder(chat.folder, query.folder)))
    .sort((a, b) => b.at - a.at);
  const chats = all.filter((chat) => holds(chat.title, words)).slice(0, limit);
  // A chat bears its agent's name, so several read alike: with `began`, each also says how it began.
  if (query.began) await Promise.all(chats.map(async (chat) => void (chat.line = await beganWith(connection, chat.id))));
  // A session carried into a chat already is that chat, listed or not (another folder's, past the limit).
  const asChats = Object.entries(rows).filter(([id, { record }]) => isImported(id) && !heldImport(id, record)).map(([id]) => id);
  const listed: ClaudeSession[] = await claudeSessionsList({ cwd: query.folder, words: query.words, limit: limit * 2 }).catch(() => []);
  const sessions = listed
    // The engine's own are its chats; one carried into a chat already is that chat.
    .filter((session) => !session.engine && !asChats.some((id) => isImportOf(id, session.id)))
    .slice(0, limit)
    .map((session): Conversation => {
      const terminal = terminalOfSession(session.id);
      const shut = terminal ? null : closedTerminalOf(session.id);
      return {
        kind: "session",
        id: session.id,
        title: session.first ?? session.id,
        folder: session.cwd,
        at: session.modifiedMs,
        ...(terminal ? { card: { nodeId: terminal, name: nameOf(terminal), terminal: true as const } } : shut ? { card: { ...closedCard(shut), terminal: true as const } } : {}),
      };
    });
  const titled = [...chats, ...sessions];
  if (later && words.length > 0) {
    void saidIn(connection, query.words!).then((lines) => {
      const found = all
        .filter((chat) => !holds(chat.title, words) && lines.has(chat.id))
        .slice(0, limit)
        .map((chat) => ({ ...chat, line: lines.get(chat.id) }));
      later([...chats, ...found, ...sessions]);
    });
  }
  return titled;
}

/** The first message of chat `threadId`, of its session's transcript; none when it names no one session. */
export async function beganWith(connection: EngineConnection, threadId: string): Promise<string | undefined> {
  const sessionId = isImported(threadId) ? threadId.slice(threadId.lastIndexOf(":") + 1) : await readThreadSession(connection, threadId).then((read) => read.sessionId, () => null);
  return sessionId ? (await claudeSessionInfo(sessionId).catch(() => null))?.first : undefined;
}

/** Where a conversation is opened, and by whom: an agent's own mode is the most it is given (`ceiling`). */
export interface OpenAt {
  workspaceId: string;
  center: Point;
  /** The agent that opens it, if one does: its kit's choices are the default ones, its project the same. */
  by?: string;
  /** The loosest mode it may run in: the opener's. A person's opens go up to auto, as the chats they start. */
  ceiling?: ChatMode;
}

const MODE_OF_RUNTIME: Record<string, ChatMode> = { "approval-required": "asks", "auto-accept-edits": "edits", auto: "auto", "full-access": "auto" };
const modeOfRecord = (record: Raw): ChatMode => (record.interactionMode === "plan" ? "plan" : (MODE_OF_RUNTIME[text(record.runtimeMode) ?? ""] ?? "auto"));
const looser = (mode: ChatMode, ceiling: ChatMode) => stricter(mode, ceiling) !== mode;

const opening = new Map<string, Promise<Opened>>();

/** Opens `target` on canvas `at.workspaceId` (see above). One open of a conversation at a time: a second waits for the first. */
export function openConversation(target: ConversationTarget, at: OpenAt): Promise<Opened> {
  const key = "thread" in target ? `t:${target.thread}` : `s:${target.session}`;
  const under = opening.get(key);
  if (under) return under;
  const opened = ("thread" in target ? openChatThread(target.thread, at) : openSession(target.session, at, target.home === true))
    .catch((error: unknown): Opened => ({ ok: false, why: messageOf(error) }))
    .finally(() => opening.delete(key));
  opening.set(key, opened);
  return opened;
}

/** Thread `threadId` of the engine: its card, else a new one; an import nobody gated goes through the gate. */
async function openChatThread(threadId: string, at: OpenAt): Promise<Opened> {
  const card = await cardOfThread(threadId);
  if (card) return { ok: true, ...card, already: true };
  const shut = closedCardOf(threadId);
  if (shut) return onClosed(shut, at);
  const connection = await connected();
  const { rows, folderOf } = await threadsOf(connection);
  const row = rows[threadId];
  if (!row) return { ok: false, why: t().why.gone };
  // An import nobody gated is opened as its session is: through the gate, or not at all (a chat's own session).
  if (heldImport(threadId, row.record)) return openSession(threadId.slice(threadId.lastIndexOf(":") + 1), at);
  const cwd = folderOf(row.record);
  if (!cwd) return { ok: false, why: t().why.gone };
  // An agent never gets through it a chat looser than itself.
  if (at.ceiling && looser(modeOfRecord(row.record), at.ceiling)) return { ok: false, why: t().why.looser };
  if (row.archived) await unarchive(connection, threadId);
  const nodeId = await placeChatOf(at.workspaceId, at.center, { threadId, cwd, title: text(row.record.title), model: text((row.record.modelSelection as Raw | undefined)?.model) });
  return nodeId ? { ok: true, nodeId, workspaceId: at.workspaceId } : { ok: false, why: t().why.gone };
}

/**
 * The engine thread whose own Claude session is `sessionId` (`providerThreads`, set after its first turn), among the
 * chats of folder `cwd`, where its transcript says it ran: one call each, side by side, well within a tool's time.
 */
export async function chatOfSession(connection: EngineConnection, threads: ThreadsOf, sessionId: string, cwd: string | undefined): Promise<string | undefined> {
  const ids = Object.entries(threads.rows)
    .filter(([id, { record }]) => !isImported(id) && cwd !== undefined && threads.folderOf(record) !== undefined && sameFolder(threads.folderOf(record)!, cwd))
    .map(([id]) => id);
  const found = await Promise.all(
    ids.map(async (id) => {
      const projection = await connection.call<{ providerThreads?: { nativeThreadRef?: { nativeId?: unknown } | null }[] }>("orchestration.getThreadProjection", { threadId: id, fields: ["providerThreads"] }).catch(() => undefined);
      return projection?.providerThreads?.some((thread) => thread.nativeThreadRef?.nativeId === sessionId) ? id : undefined;
    }),
  );
  return found.find((id) => id !== undefined);
}

/** Claude session `sessionId`: refused where it is held, else imported, gated and placed. */
async function openSession(sessionId: string, at: OpenAt, home = false): Promise<Opened> {
  const why = t().why;
  const session = await claudeSessionInfo(sessionId);
  if (!session) return { ok: false, why: why.noTranscript };
  const connection = await connected();
  const threads = await threadsOf(connection);
  const { rows } = threads;
  // A chat's own session: that chat, never a copy of it.
  const own = session.engine ? await chatOfSession(connection, threads, sessionId, session.cwd) : undefined;
  if (own) return openChatThread(own, at);
  // Another engine's own (the person's upstream app's) is carried over only when they asked for that thread's.
  if (session.engine && !home) return { ok: false, why: why.chatsOwn };
  // A terminal of any project that holds it writes it: never two on one session.
  await readTerminalOf(sessionId);
  const terminal = terminalOfSession(sessionId);
  if (terminal) return { ok: false, why: why.inTerminal(nameOf(terminal)), card: terminal };
  const shut = closedTerminalOf(sessionId);
  if (shut) return onClosed(shut, at);
  // Carried into a chat already (its card on a canvas, or closed since): that chat, as it was set up, never gated again.
  const chat = Object.entries(rows).find(([id, { record }]) => isImportOf(id, sessionId) && !heldImport(id, record))?.[0];
  if (chat) return openChatThread(chat, at);
  if (await claudeSessionLive(sessionId).catch(() => false)) return { ok: false, why: why.live };
  const cwd = session.cwd;
  if (!cwd) return { ok: false, why: why.noTranscript };
  const imported = await importSession(connection, sessionId, cwd, (id) => cardOfChat(id) !== undefined || closedCardOf(id) !== null);
  let brought = imported.others;
  let onKit: string | undefined;
  let placed = false;
  const { threadId } = imported;
  try {
    if (!threadId) return { ok: false, why: t().notImported };
    if (cardOfChat(threadId) || closedCardOf(threadId)) return { ok: false, why: why.chatAlready };
    markGating(threadId, true);
    brought = [...brought, threadId];
    const mode = stricter("auto", at.ceiling ?? "auto");
    const model = await launchModel(cwd);
    const instance = await gateThread(connection, threadId, { kitNode: at.by ?? crypto.randomUUID(), cwd, mode, model });
    // On its kit now: held back, it would open from the archive as any chat. Deleted instead, should anything fail.
    brought = imported.others;
    onKit = threadId;
    if (imported.archived) await unarchive(connection, threadId);
    if (await claudeSessionLive(sessionId).catch(() => false)) return { ok: false, why: why.live };
    const nodeId = await placeChatOf(at.workspaceId, at.center, { threadId, cwd, title: session.first, model });
    if (!nodeId) return { ok: false, why: why.gone };
    placed = true;
    const engine = sessionOf(nodesStore.getState().nodes[nodeId])?.engine;
    if (engine) updateSession(nodeId, { engine: { ...engine, mode, instance } });
    // Its one name is its agent's, as every chat's.
    const name = nameOf(nodeId);
    if (name) await connection.call("orchestration.dispatchCommand", { type: "thread.metadata.update", commandId: crypto.randomUUID(), threadId, title: name }).catch(() => undefined);
    return { ok: true, nodeId, workspaceId: at.workspaceId };
  } finally {
    if (brought.length > 0) await holdBack(connection, brought);
    if (onKit && !placed) await forget(connection, [onKit]);
    if (threadId) markGating(threadId, false);
  }
}
