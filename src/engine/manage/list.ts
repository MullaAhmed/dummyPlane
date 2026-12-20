import type { ChatGroup, ListChat } from "./chat";

export interface ListView {
  now: string;
  /** The chat open now: kept in sight in a shortened shelf. */
  openId?: string | null;
  /** Chats with one of these tags are hidden, with what runs under them. */
  hiddenTags?: readonly string[] | null;
  projectId?: string | null;
  settledShown?: number;
  byReturn?: boolean;
}

export interface ChatList {
  pinned: ListChat[];
  active: ListChat[];
  snoozed: ListChat[];
  settled: ListChat[];
  /** Settled chats not shown yet. */
  olderSettled: number;
  /** Every chat shown, in order: what a range selection and the keyboard walk. */
  order: string[];
  unread: ReadonlySet<string>;
  /** How many wait on the person. */
  waiting: number;
}

export const SETTLED_PAGE = 20;

export function buildList(_chats: readonly ListChat[], _view: ListView): ChatList {
  throw new Error("buildList is not written yet");
}

export function hiddenByTags(_chats: readonly ListChat[], _hiddenTags: readonly string[] | null): ReadonlySet<string> {
  throw new Error("hiddenByTags is not written yet");
}

/** The archive as read once, kept current by the list's news; the last archived first. */
export function archivedList(_loaded: readonly ListChat[], _news: { archived: readonly ListChat[]; active: readonly ListChat[] }, _hiddenTags?: readonly string[] | null): ListChat[] {
  throw new Error("archivedList is not written yet");
}

export function tagsOf(_chats: readonly ListChat[]): string[] {
  throw new Error("tagsOf is not written yet");
}

export function groupsOf(_chats: readonly ListChat[]): ChatGroup[] {
  throw new Error("groupsOf is not written yet");
}
