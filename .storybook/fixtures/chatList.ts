import { chatSections, stateSince, type ChatCardFacts, type ListedRow } from "@/chat/list/listView";
import type { ChatListActions, ChatListShown } from "@/chat/list/shown";
import type { ListChat } from "@/engine/manage/chat";
import { groupsOf, tagsOf } from "@/engine/manage/list";
import { menuFor } from "@/engine/manage/menu";
import { matchRanges } from "@/engine/manage/search";
import { chatStatus } from "@/engine/manage/status";
import { log } from "./chat";

const NOW = Date.now();
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();
export const LIST_NOW = new Date(NOW).toISOString();

const chat = (id: string, title: string, more: Partial<ListChat> = {}): ListChat => ({
  id,
  projectId: "p",
  title,
  branch: null,
  status: "completed",
  createdAt: ago(300),
  updatedAt: ago(60),
  latestRunId: `${id}-run`,
  runRequestedAt: ago(62),
  runStartedAt: ago(62),
  runCompletedAt: ago(60),
  userWroteAt: ago(62),
  messagedAt: ago(62),
  request: null,
  held: false,
  askedAt: null,
  lastVisitedAt: ago(1),
  opens: null,
  pinnedAt: null,
  pinOrderKey: null,
  activeOrderKey: null,
  activeOrderAt: null,
  settled: false,
  settledAt: null,
  unsettledAt: null,
  snoozedAt: null,
  snoozedUntil: null,
  autoSettle: true,
  archivedAt: null,
  deletedAt: null,
  tags: [],
  group: null,
  parentId: null,
  inside: false,
  delegatedFrom: null,
  ...more,
});
const working = (minutes: number): Partial<ListChat> => ({ status: "running", runStartedAt: ago(minutes), runRequestedAt: ago(minutes), runCompletedAt: null });
const rested = (minutes: number, unread = false): Partial<ListChat> => ({ runCompletedAt: ago(minutes), lastVisitedAt: ago(unread ? minutes + 5 : 0) });
const LAUNCH = { id: "launch", name: "Sign-in launch" };

export const CHATS: ListChat[] = [
  chat("t1", "Release checklist", { ...rested(62), pinnedAt: ago(900), pinOrderKey: "a" }),
  chat("t2", "Docs for the plugins page", { ...working(4), pinnedAt: ago(800), pinOrderKey: "b", tags: ["docs"] }),
  chat("t3", "Review the payment changes", { ...working(3), request: { kind: "command", createdAt: ago(2), blocking: true } }),
  chat("t4", "End-to-end test of the sign-in page", { status: "failed", runCompletedAt: ago(14), lastVisitedAt: ago(30), group: LAUNCH }),
  chat("t5", "The redirect after sign-in loops back to /login", { ...working(3), group: LAUNCH }),
  chat("t6", "Remember the page people asked for, and send them there once they have signed in", { ...rested(22), group: LAUNCH }),
  chat("t7", "Upgrade the date library", rested(35, true)),
  chat("t8", "Faster cold start", rested(125)),
  chat("t9", "Bump the dependencies", { ...rested(240), snoozedAt: ago(100), snoozedUntil: new Date(NOW + 20 * 3_600_000).toISOString() }),
  chat("t10", "Port the test suite", { ...rested(300), snoozedAt: ago(100), snoozedUntil: "9999-12-31T23:59:59.000Z" }),
  chat("t11", "Undo a removed card", { ...rested(400), settled: true, settledAt: ago(6) }),
  chat("t12", "Clean up old flags", { ...rested(500), settled: true, settledAt: ago(90) }),
  ...Array.from({ length: 23 }, (_, i) => chat(`old${i}`, `Rename the cart module, part ${i + 1}`, { ...rested(3000 + i * 900), settled: true, settledAt: ago(2900 + i * 900) })),
];

const card = (name: string, column?: string): ChatCardFacts => ({ nodeId: name, name, column });
const CARDS: Record<string, ChatCardFacts> = {
  t1: card("Nova", "In progress"),
  t2: card("Thor"),
  t3: card("Hulk", "Review"),
  t4: card("Nehemia"),
  t5: card("Quill", "In progress"),
  t6: card("Wren"),
  t7: card("Gamora"),
  t9: card("Echo"),
  t11: card("Finch"),
};

export function listShown(extra: Partial<ChatListShown> = {}, chats: readonly ListChat[] = CHATS): ChatListShown {
  const byId = new Map(chats.map((one) => [one.id, one]));
  return {
    list: chatSections(chats, { now: LIST_NOW, openId: "t5", settledShown: 4 }, CARDS),
    now: LIST_NOW,
    openId: "t5",
    read: true,
    query: "",
    found: null,
    archive: null,
    tags: tagsOf(chats),
    groups: groupsOf(chats),
    chatOf: (id) => byId.get(id),
    menuOf: (ids) => menuFor(ids.flatMap((id) => byId.get(id) ?? []), { now: LIST_NOW, groupsOn: true }),
    cardsOf: (ids) => ids.filter((id) => CARDS[id]).length,
    ...extra,
  };
}

/** The list as the canvas groups it: the "Sign-in team" group of the canvas, Wren a sub-agent of Quill, Quill's of Nova. */
export function canvasGroupsShown(): ChatListShown {
  const team = { id: "dp-frame-1", name: "Sign-in team" };
  const chats = CHATS.map((one) => (["t4", "t5", "t6", "t8"].includes(one.id) ? { ...one, group: team } : one.group ? { ...one, group: null } : one));
  const cards: Record<string, ChatCardFacts> = { ...CARDS, t8: card("Nova"), t5: { ...card("Quill", "In progress"), parent: "t8" }, t6: { ...card("Wren"), parent: "t5" } };
  const byId = new Map(chats.map((one) => [one.id, one]));
  return {
    ...listShown({}, chats),
    list: chatSections(chats, { now: LIST_NOW, openId: "t5", settledShown: 4 }, cards),
    chatOf: (id) => byId.get(id),
    menuOf: (ids) => menuFor(ids.flatMap((id) => byId.get(id) ?? []), { now: LIST_NOW, groupsOn: true, onCanvas: (one) => cards[one.id] !== undefined }),
  };
}

const rowOf = (id: string): ListedRow => {
  const one = CHATS.find((each) => each.id === id)!;
  return { chat: one, card: CARDS[id], status: chatStatus(one), unread: false, at: stateSince(one, LIST_NOW) };
};

export function foundShown(): ChatListShown {
  const query = "sign-in";
  const hit = (id: string) => ({ row: rowOf(id), ranges: matchRanges(rowOf(id).chat.title, query) });
  const message = (id: string, snippet: string) => ({ row: rowOf(id), snippet, ranges: matchRanges(snippet, query) });
  return listShown({
    query,
    found: {
      chats: [hit("t5"), hit("t4")],
      messages: [message("t8", "…the sign-in page waits for the fonts before it draws…"), message("t9", "…version 4 drops the old sign-in helper, so keep ours…"), message("t11", "…no change to sign-in was needed here…")],
      state: "done",
    },
  });
}

export function archiveShown(): ChatListShown {
  const archived = ["t8", "t12", "old1", "old2"].map((id, i): ListedRow => {
    const one = { ...rowOf(id).chat, archivedAt: ago(60 * 24 * (i + 1)) };
    return { chat: one, card: undefined, status: chatStatus(one), unread: false, at: one.archivedAt };
  });
  return listShown({
    archive: { rows: archived, state: "read" },
    menuOf: (ids) => menuFor(archived.flatMap(({ chat: one }) => (ids.includes(one.id) ? [one] : [])), { now: LIST_NOW, groupsOn: true }),
  });
}

export const listActions: ChatListActions = {
  open: log("open"),
  change: log("change"),
  newChat: log("new chat"),
  newWorktreeChat: log("new chat in a worktree"),
  setQuery: log("search"),
  showOlder: log("show more"),
  showArchive: log("archive"),
};

/** The same chats as the engine's list sends them, whole rows by id: what the app reads them from. */
export const rawChats = (projectId: string, threads: Readonly<Record<string, string>> = {}) =>
  Object.fromEntries(
    CHATS.map((one) => {
      const id = threads[one.id] ?? one.id;
      return [
        id,
        {
          id,
          projectId,
          title: one.title,
          status: one.status,
          createdAt: one.createdAt,
          updatedAt: one.updatedAt,
          latestRunId: one.latestRunId,
          latestRunRequestedAt: one.runRequestedAt,
          latestRunStartedAt: one.runStartedAt,
          latestRunCompletedAt: one.runCompletedAt,
          latestUserAuthoredMessageAt: one.userWroteAt,
          pendingRuntimeRequest: one.request && { ...one.request },
          lastVisitedAt: one.lastVisitedAt,
          pinnedAt: one.pinnedAt,
          pinOrderKey: one.pinOrderKey,
          settledOverride: one.settled ? "settled" : null,
          settledAt: one.settledAt,
          snoozedAt: one.snoozedAt,
          snoozedUntil: one.snoozedUntil,
          tags: one.tags,
          group: one.group,
        },
      ];
    }),
  );
