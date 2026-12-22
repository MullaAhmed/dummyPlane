import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { useStore } from "zustand";
import { viewportCenter } from "@/agents/placement";
import { canvasStore } from "@/canvas/canvasStore";
import { loadScene } from "@/canvas/sceneCache";
import { openThread } from "@/engine/openThread";
import { addChat } from "@/engine/placeChat";
import type { Change } from "@/engine/manage/change";
import type { ListChat } from "@/engine/manage/chat";
import type { ChangeResult } from "@/engine/manage/changes";
import { groupsOf, SETTLED_PAGE, tagsOf } from "@/engine/manage/list";
import { archivedChats, chatChanges, loadArchive, searchEngineMessages } from "@/engine/manage/live";
import { menuFor } from "@/engine/manage/menu";
import { matchRanges, searchAll, type MessageHit } from "@/engine/manage/search";
import { wakeDelay } from "@/engine/manage/snooze";
import { chatStatus, isUnread } from "@/engine/manage/status";
import { projectOfFolder, shellStore, wantChatList } from "@/engine/roster";
import { messages } from "@/i18n";
import { heldBy } from "@/kanban/carriedCards";
import { toastError } from "@/lib/errorToast";
import { currentWorkArea } from "@/shell/lane";
import { nodesStore, terminalOf, useNodes, type NodeRecord } from "@/store/nodes";
import { useProjects } from "@/store/projects";
import { ownFolder } from "@/store/workspaceFolder";
import { askFresh } from "@/worktrees/fresh/freshStore";
import { isCanvas, useWorkspaces, workspacesStore, type Workspace } from "@/store/workspaces";
import { openChatView } from "../chatViewStore";
import { closeCards, closeCardsOf } from "../closeCards";
import { freshChat, namedChat, withFresh } from "./freshChats";
import { chatSections, stateSince, type ChatCardFacts, type ListedRow } from "./listView";
import { rowPulls } from "./rowPull";
import { isTerminalRow, useTerminalRows } from "./terminalRows";
import { chatListMessages } from "./messages";
import type { ChatListActions, ChatListShown, FoundChats } from "./shown";
import { threadOfPayload } from "@/engine/nodes";

/** A message search waits for a pause in the typing: each one is a call to the engine. */
const SEARCH_PAUSE_MS = 250;
/** The engine searches messages from this many letters on. */
const SEARCH_FROM = 2;
/** The times on the rows are told again this often. */
const TICK_MS = 30_000;

/**
 * The card of each chat that has one on a canvas of the open project, by the chat's id in the engine; and those whose
 * thread was never launched, which the engine does not know yet.
 */
function cardsOfChats(nodes: Readonly<Record<string, NodeRecord>>, isClosed: (id: string) => boolean, workspaces: readonly Workspace[]): { cards: Record<string, ChatCardFacts>; unlaunched: ReadonlySet<string> } {
  const cards: Record<string, ChatCardFacts> = {};
  const unlaunched = new Set<string>();
  for (const [nodeId, record] of Object.entries(nodes)) {
    const payload = terminalOf(record);
    // A chat in terminal view keeps its row, and its card.
    const threadId = threadOfPayload(payload);
    if (!payload || !threadId || isClosed(nodeId) || !workspaces.some(({ id }) => id === record.workspaceId)) continue;
    const held = heldBy(nodeId)[0];
    const board = held && nodes[held.boardId];
    const column = board?.kind === "kanban" ? board.payload.columns.find(({ cardIds }) => cardIds.includes(held.card.id))?.title : undefined;
    // The chat of the agent that spawned this one: its row stands under its parent's in their group.
    const parent = payload.spawnedBy ? threadOfPayload(terminalOf(nodes[payload.spawnedBy])) : undefined;
    cards[threadId] = { nodeId, name: payload.name, ...(column ? { column } : {}), ...(payload.chatAside ? { terminal: true as const } : {}), ...(parent ? { parent } : {}) };
    if (payload.engine && !payload.engine.launched) unlaunched.add(threadId);
  }
  return { cards, unlaunched };
}

/** The list's moment: it moves on by itself, and to the second a snoozed chat wakes. */
function useListNow(chats: readonly ListChat[]): string {
  const [tick, setTick] = useState(0);
  // A change is dated by the clock of the moment: a list read at an older one would not show a chat just snoozed as such.
  // Told with the chats themselves, not after them: the list would be read and drawn twice for each news.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `chats` and `tick` are what it is told again for
  const now = useMemo(() => new Date().toISOString(), [chats, tick]);
  useEffect(() => {
    const timer = setTimeout(() => setTick((count) => count + 1), Math.min(wakeDelay(chats, now) ?? TICK_MS, TICK_MS) + 50);
    return () => clearTimeout(timer);
  }, [chats, now]);
  return now;
}

/** The messages that hold the words, searched once the typing pauses; an answer to words since changed is dropped. */
function useMessageSearch(query: string): { hits: readonly MessageHit[]; state: FoundChats["state"] } {
  const wanted = query.trim();
  const [answer, setAnswer] = useState<{ query: string; hits: readonly MessageHit[]; failed: boolean }>({ query: "", hits: [], failed: false });
  useEffect(() => {
    if (wanted.length < SEARCH_FROM) return;
    let over = false;
    const timer = setTimeout(() => {
      searchEngineMessages(wanted).then(
        (hits) => !over && setAnswer({ query: wanted, hits, failed: false }),
        (error: unknown) => {
          console.warn("messages not searched", error);
          if (!over) setAnswer({ query: wanted, hits: [], failed: true });
        },
      );
    }, SEARCH_PAUSE_MS);
    return () => {
      over = true;
      clearTimeout(timer);
    };
  }, [wanted]);
  if (wanted.length < SEARCH_FROM) return { hits: [], state: "done" };
  return answer.query === wanted ? { hits: answer.hits, state: answer.failed ? "failed" : "done" } : { hits: [], state: "searching" };
}

/** The chats of the open project as the list draws them, and what it does to them. `openId`: the chat on screen. */
export function useChatList(openId: string | null): { shown: ChatListShown; actions: ChatListActions } {
  const byId = useSyncExternalStore(chatChanges.subscribe, chatChanges.view);
  const projects = useStore(shellStore, (s) => s.shell.projects);
  const records = useStore(shellStore, (s) => s.shell.records);
  const archived = useStore(shellStore, (s) => s.shell.archived);
  const read = useStore(shellStore, (s) => s.shell.sequence >= 0);
  const folder = useProjects((s) => s.projects.find((project) => project.id === s.activeId)?.path ?? null);
  const nodes = useNodes((s) => s.nodes);
  const isClosed = useNodes((s) => s.isClosed);
  const workspaces = useWorkspaces((s) => s.workspaces);
  const [query, setQuery] = useState("");
  const [settledShown, setSettledShown] = useState(SETTLED_PAGE);
  const [archive, setArchive] = useState<"reading" | "failed" | "read" | null>(null);

  useEffect(() => void wantChatList(), []);
  // The cards on the canvases not opened yet are told too: their agents' names, and what Delete closes.
  useEffect(() => {
    for (const workspace of workspaces.filter(isCanvas)) loadScene(workspace.id).catch((error: unknown) => console.warn("a canvas could not be read", error));
  }, [workspaces]);

  const chatCards = useMemo(() => cardsOfChats(nodes, isClosed, workspaces), [nodes, isClosed, workspaces]);
  // The agents that run in a terminal have a row too, after the new chats (`./terminalRows.ts`).
  const terminals = useTerminalRows(workspaces);
  const { unlaunched } = chatCards;
  const cards = useMemo(() => ({ ...chatCards.cards, ...terminals.cards }), [chatCards, terminals]);
  // The engine keeps a project for each folder, and a workspace may work in a folder of its own: each of them is this
  // project's. A chat with a card here is here whatever its folder. The others are another project's, in its own list.
  const isHere = useMemo(() => {
    const ids = new Set([folder, ...workspaces.map(ownFolder)].flatMap((path) => (path ? (projectOfFolder(path) ?? []) : [])));
    return (chat: ListChat) => ids.has(chat.projectId) || cards[chat.id] !== undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `projectOfFolder` reads the shell's projects
  }, [folder, workspaces, cards, projects]);
  // Where a chat has a card, its agent's name is its one name: the row shows it, a search finds it, Rename starts from it.
  const here = useMemo(() => Object.values(byId).filter(isHere).map((chat) => namedChat(chat, cards[chat.id]?.name)), [byId, isHere, cards]);
  // A chat is listed as soon as it has a card, before its first message launches its thread; one launched that the
  // engine's list has not told of yet waits for it there.
  const fresh = useMemo(
    () => [...Object.entries(chatCards.cards).flatMap(([id, card]) => (byId[id] || !(unlaunched.has(id) || !read) ? [] : [freshChat(id, card.name)])), ...terminals.rows],
    [chatCards, unlaunched, byId, read, terminals],
  );
  const freshIds = useMemo(() => new Set(fresh.filter(({ id }) => unlaunched.has(id)).map(({ id }) => id)), [fresh, unlaunched]);
  const now = useListNow(here);
  const list = useMemo(() => chatSections(here, { now, openId, settledShown }, cards, fresh), [here, now, openId, settledShown, cards, fresh]);
  const { hits, state } = useMessageSearch(query);
  const pulls = useMemo(() => rowPulls({ ...archived, ...records }), [records, archived]);

  const named = useMemo(() => Object.fromEntries(here.map((chat) => [chat.id, chat])), [here]);
  const shown = useMemo((): ChatListShown => {
    const row = (chat: ListChat): ListedRow => ({ chat, card: cards[chat.id], status: chatStatus(chat), unread: isUnread(chat, now), at: stateSince(chat, now) });
    const found = (): FoundChats => {
      const chats = Object.fromEntries([...fresh, ...here].map((chat) => [chat.id, chat]));
      const all = searchAll({ query, chats, commands: [], messages: hits.filter(({ threadId }) => chats[threadId]), now: Date.parse(now) });
      return {
        chats: all.chats.map(({ chat, ranges }) => ({ row: row(chat), ranges })),
        messages: all.messages.map(({ threadId, snippet }) => ({ row: row(chats[threadId]), snippet, ranges: matchRanges(snippet, query) })),
        state,
      };
    };
    return {
      list,
      now,
      openId,
      read,
      query,
      found: query.trim() === "" ? null : found(),
      archive: archive === null ? null : { rows: archivedChats().filter(isHere).map(row), state: archive },
      tags: tagsOf(here),
      groups: groupsOf(here),
      chatOf: (id) => named[id] ?? fresh.find((chat) => chat.id === id),
      menuOf: (ids) => {
        const engine = ids.filter((id) => !freshIds.has(id) && !isTerminalRow(id));
        const items = withFresh(menuFor(engine.flatMap((id) => named[id] ?? []), { now, groupsOn: true, onCanvas: (chat) => cards[chat.id] !== undefined }), ids.filter((id) => freshIds.has(id)), ids.length);
        // A terminal agent is its card alone: renamed from here, nothing else (its process is closed on the canvas).
        return ids.length === 1 && isTerminalRow(ids[0]) ? [{ id: "rename", ids: [...ids], disabled: null }] : items;
      },
      cardsOf: (ids) => ids.filter((id) => cards[id]).length,
      pulls,
    };
  }, [list, now, openId, read, query, hits, state, archive, isHere, here, named, fresh, freshIds, cards, pulls]);

  const latest = useRef({ cards, freshIds });
  latest.current = { cards, freshIds };
  const actions = useMemo(
    (): ChatListActions => ({
      open: (id) => void open(id, latest.current.cards),
      change: (ids, change) => void changeChats(ids, change, latest.current),
      newChat: () => void startChat(),
      newWorktreeChat: askFresh,
      setQuery,
      showOlder: () => setSettledShown((count) => count + SETTLED_PAGE),
      showArchive: (wanted) => {
        setArchive(wanted ? "reading" : null);
        if (!wanted) return;
        const settle = (next: "read" | "failed") => setArchive((was) => (was === null ? null : next));
        loadArchive().then(
          () => settle("read"),
          (error: unknown) => {
            console.warn("archive not read", error);
            settle("failed");
          },
        );
      },
    }),
    [],
  );
  return { shown, actions };
}

const center = () => viewportCenter(canvasStore.getState().view, currentWorkArea());

/** The chat in the chat view: on the card it has, else on a new one for it (`openThread`, which never makes a second). */
async function open(id: string, cards: Readonly<Record<string, ChatCardFacts>>) {
  if (cards[id]) return openChatView(cards[id].nodeId);
  const { activeId } = workspacesStore.getState();
  if (activeId === null) return;
  const t = messages(chatListMessages);
  try {
    const card = await openThread(activeId, id, center());
    if (card) openChatView(card.nodeId);
    else toastError(t.openFailed, { next: t.noFolder });
  } catch (error) {
    toastError(t.openFailed, { error });
  }
}

export async function startChat(): Promise<string | null> {
  const { activeId } = workspacesStore.getState();
  if (activeId === null) return null;
  try {
    const nodeId = await addChat(activeId, center());
    if (nodeId) openChatView(nodeId);
    return nodeId;
  } catch (error) {
    toastError(messages(chatListMessages).openFailed, { error });
    return null;
  }
}

/**
 * A change to chats of the list. A chat's card carries its name: Rename renames it. A chat with no thread yet is its
 * card alone: Delete closes it; the engine makes the other changes, to the others.
 */
async function changeChats(ids: readonly string[], change: Change, { cards, freshIds }: { cards: Readonly<Record<string, ChatCardFacts>>; freshIds: ReadonlySet<string> }) {
  const fresh = ids.filter((id) => freshIds.has(id));
  // Renamed, a card's name reaches its thread in the engine by itself (`../chatNames`).
  const engine = ids.filter((id) => !freshIds.has(id) && !isTerminalRow(id) && !(change.type === "rename" && cards[id]));
  if (change.type === "rename") {
    for (const id of ids) if (cards[id]) nodesStore.getState().update(cards[id].nodeId, { name: change.title });
  } else if (change.type === "delete" && fresh.length > 0) {
    closeCards(fresh.flatMap((id) => cards[id]?.nodeId ?? []));
    if (engine.length === 0) toast.success(messages(chatListMessages).did.delete(fresh.length));
  }
  if (engine.length > 0) await apply(engine, change);
}

/** Makes the change, then says what it did, with Undo when the engine can take it back, and what it refused in its own words. */
async function apply(ids: readonly string[], change: Change) {
  const t = messages(chatListMessages);
  const result = await chatChanges.change(ids, change);
  if (change.type === "delete" || change.type === "archive") void closeCardsOf(result.done);
  const told = change.type in t.did ? t.did[change.type as keyof typeof t.did] : null;
  if (told && result.done.length > 0) {
    const { undo } = result;
    toast.success(told(result.done.length), {
      // What settling does beyond the list: the chat's idle session ends, and nothing is lost by it.
      ...(change.type === "settle" ? { description: t.settledMeans(result.done.length) } : {}),
      ...(undo ? { action: { label: t.undo, onClick: () => void undo().then(refusals) } } : {}),
    });
  }
  refusals(result);
}

function refusals({ refused }: ChangeResult) {
  if (refused.length === 0) return;
  toastError(messages(chatListMessages).refused(refused.length), { error: new Error([...new Set(refused.map(({ words }) => words))].join("\n")) });
}
