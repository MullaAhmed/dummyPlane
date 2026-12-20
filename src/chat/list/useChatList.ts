import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { toast } from "sonner";
import { useStore } from "zustand";
import { removeFromStoredScene, removeNodes } from "@/agents/terminals";
import { viewportCenter } from "@/agents/placement";
import { canvasStore } from "@/canvas/canvasStore";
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
import { workspacesStore } from "@/store/workspaces";
import { openChatView } from "../chatViewStore";
import { chatSections, stateSince, type ChatCardFacts, type ListedRow } from "./listView";
import { chatListMessages } from "./messages";
import type { ChatListActions, ChatListShown, FoundChats } from "./shown";

/** A message search waits for a pause in the typing: each one is a call to the engine. */
const SEARCH_PAUSE_MS = 250;
/** The engine searches messages from this many letters on. */
const SEARCH_FROM = 2;
/** The times on the rows are told again this often. */
const TICK_MS = 30_000;

/** The card of each chat, by its id in the engine. */
export function cardsOfChats(nodes: Readonly<Record<string, NodeRecord>>, isClosed: (id: string) => boolean): Record<string, ChatCardFacts> {
  const cards: Record<string, ChatCardFacts> = {};
  for (const [nodeId, record] of Object.entries(nodes)) {
    const payload = terminalOf(record);
    if (!payload?.engine || isClosed(nodeId)) continue;
    const held = heldBy(nodeId)[0];
    const board = held && nodes[held.boardId];
    const column = board?.kind === "kanban" ? board.payload.columns.find(({ cardIds }) => cardIds.includes(held.card.id))?.title : undefined;
    cards[payload.engine.threadId] = { nodeId, name: payload.name, ...(column ? { column } : {}) };
  }
  return cards;
}

/** The list's moment: it moves on by itself, and to the second a snoozed chat wakes. */
function useListNow(chats: readonly ListChat[]): string {
  const [now, setNow] = useState(() => new Date().toISOString());
  useEffect(() => {
    const timer = setTimeout(() => setNow(new Date().toISOString()), Math.min(wakeDelay(chats, now) ?? TICK_MS, TICK_MS) + 50);
    return () => clearTimeout(timer);
  }, [chats, now]);
  // A change is dated by the clock of the moment: a list read at an older one would not show a chat just snoozed as such.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `chats` is what it is told again for
  useEffect(() => setNow(new Date().toISOString()), [chats]);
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
  const shell = useStore(shellStore, (s) => s.shell);
  const folder = useProjects((s) => s.projects.find((project) => project.id === s.activeId)?.path ?? null);
  const nodes = useNodes((s) => s.nodes);
  const isClosed = useNodes((s) => s.isClosed);
  const [query, setQuery] = useState("");
  const [settledShown, setSettledShown] = useState(SETTLED_PAGE);
  const [archive, setArchive] = useState<"reading" | "failed" | "read" | null>(null);

  useEffect(() => void wantChatList(), []);

  // The engine keeps a project for each folder: another project's chats are its own list's.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- read of the shell's projects
  const projectId = useMemo(() => (folder === null ? null : projectOfFolder(folder)), [folder, shell.projects]);
  const here = useMemo(() => (projectId === null ? [] : Object.values(byId).filter((chat) => chat.projectId === projectId)), [byId, projectId]);
  const cards = useMemo(() => cardsOfChats(nodes, isClosed), [nodes, isClosed]);
  const now = useListNow(here);
  const list = useMemo(() => chatSections(here, { now, openId, settledShown }, cards), [here, now, openId, settledShown, cards]);
  const { hits, state } = useMessageSearch(query);

  const shown = useMemo((): ChatListShown => {
    const row = (chat: ListChat): ListedRow => ({ chat, card: cards[chat.id], status: chatStatus(chat), unread: isUnread(chat, now), at: stateSince(chat, now) });
    const found = (): FoundChats => {
      const chats = Object.fromEntries(here.map((chat) => [chat.id, chat]));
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
      read: shell.sequence >= 0,
      query,
      found: query.trim() === "" ? null : found(),
      archive: archive === null ? null : { rows: archivedChats().filter((chat) => chat.projectId === projectId).map(row), state: archive },
      tags: tagsOf(here),
      groups: groupsOf(here),
      chatOf: (id) => byId[id],
      menuOf: (ids) => menuFor(ids.flatMap((id) => byId[id] ?? []), { now, groupsOn: true }),
      cardsOf: (ids) => ids.filter((id) => cards[id]).length,
    };
  }, [list, now, openId, shell.sequence, query, hits, state, archive, projectId, here, byId, cards]);

  const latest = useRef(cards);
  latest.current = cards;
  const actions = useMemo(
    (): ChatListActions => ({
      open: (id) => void open(id, latest.current),
      change: (ids, change) => void apply(ids, change, latest.current),
      newChat: () => void startChat(),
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

export async function startChat() {
  const { activeId } = workspacesStore.getState();
  if (activeId === null) return;
  try {
    const nodeId = await addChat(activeId, center());
    if (nodeId) openChatView(nodeId);
  } catch (error) {
    toastError(messages(chatListMessages).openFailed, { error });
  }
}

/** Takes the cards of chats deleted or archived off their canvases, on screen or not. */
function closeCards(nodeIds: readonly string[]) {
  const { nodes } = nodesStore.getState();
  const { activeId } = workspacesStore.getState();
  for (const workspaceId of new Set(nodeIds.flatMap((id) => nodes[id]?.workspaceId ?? []))) {
    const ids = nodeIds.filter((id) => nodes[id]?.workspaceId === workspaceId);
    if (workspaceId === activeId) removeNodes(ids);
    else removeFromStoredScene(workspaceId, new Set(ids));
  }
}

/** Makes the change, then says what it did, with Undo when the engine can take it back, and what it refused in its own words. */
async function apply(ids: readonly string[], change: Change, cards: Readonly<Record<string, ChatCardFacts>>) {
  const t = messages(chatListMessages);
  const result = await chatChanges.change(ids, change);
  if (change.type === "delete" || change.type === "archive") closeCards(result.done.flatMap((id) => cards[id]?.nodeId ?? []));
  const told = change.type in t.did ? t.did[change.type as keyof typeof t.did] : null;
  if (told && result.done.length > 0) {
    const { undo } = result;
    toast.success(told(result.done.length), undo ? { action: { label: t.undo, onClick: () => void undo().then(refusals) } } : undefined);
  }
  refusals(result);
}

function refusals({ refused }: ChangeResult) {
  if (refused.length === 0) return;
  toastError(messages(chatListMessages).refused(refused.length), { error: new Error([...new Set(refused.map(({ words }) => words))].join("\n")) });
}
