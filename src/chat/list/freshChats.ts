import type { ListChat } from "@/engine/manage/chat";
import type { MenuItem } from "@/engine/manage/menu";

/*
 * What the list knows of a chat beyond the engine's list. A chat is listed from its card as soon as it has one: the
 * engine has its thread only once its first message launched it. And where a chat has a card, the card's name is the
 * chat's one name, in the list as on the card and in the chat view's head.
 * Any agent of the project with a card could be listed this way: the rows ask only for its thread's id and its name.
 */

/** A chat with a card and no thread in the engine yet: listed with its card's name, at rest, nothing read of it. */
export function freshChat(id: string, name: string): ListChat {
  const key = `${id}\n${name}`;
  const had = fresh.get(key);
  if (had) return had;
  const chat: ListChat = {
    id,
    projectId: "",
    title: name,
    branch: null,
    status: "idle",
    createdAt: "",
    updatedAt: "",
    latestRunId: null,
    runRequestedAt: null,
    runStartedAt: null,
    runCompletedAt: null,
    userWroteAt: null,
    messagedAt: null,
    request: null,
    held: false,
    askedAt: null,
    lastVisitedAt: null,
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
  };
  fresh.set(key, chat);
  return chat;
}
const fresh = new Map<string, ListChat>();

/**
 * The engine's chat under its card's name: the same object as long as neither changes, so the rows that did not change
 * are not drawn again (`ChatListRow`'s `sameRow`).
 */
export function namedChat(chat: ListChat, name: string | undefined): ListChat {
  if (!name || name === chat.title) return chat;
  const had = named.get(chat);
  if (had?.title === name) return had;
  const renamed = { ...chat, title: name };
  named.set(chat, renamed);
  return renamed;
}
const named = new WeakMap<ListChat, ListChat>();

/**
 * The menu of chats of which `fresh` have no thread yet: those can only be renamed (their card) and deleted (their
 * card closes); the engine's changes are for the others.
 */
export function withFresh(items: readonly MenuItem[], fresh: readonly string[], all: number): MenuItem[] {
  if (fresh.length === 0) return [...items];
  // A delete the engine greys (a chat at work) stays for the new ones alone.
  const kept = items.map((item) => (item.id === "delete" ? { ...item, ids: item.disabled === null ? [...item.ids, ...fresh] : [...fresh], disabled: null } : item));
  if (all === 1) kept.push({ id: "rename", ids: [...fresh], disabled: null });
  if (!kept.some(({ id }) => id === "delete")) kept.push({ id: "delete", ids: [...fresh], disabled: null });
  return kept;
}
