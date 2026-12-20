import type { Change } from "@/engine/manage/change";
import type { ChatGroup, ListChat } from "@/engine/manage/chat";
import type { MenuItem } from "@/engine/manage/menu";
import type { TextRange } from "@/engine/manage/search";
import type { ChatSections, ListedRow } from "./listView";
import type { RowPull } from "./rowPull";

/** What a search found: the chats by their title, then those whose messages hold the words. */
export interface FoundChats {
  chats: readonly { row: ListedRow; ranges: readonly TextRange[] }[];
  messages: readonly { row: ListedRow; snippet: string; ranges: readonly TextRange[] }[];
  /** The messages are still being searched, or could not be. */
  state: "searching" | "failed" | "done";
}

/** The chat list as it is drawn (`ChatList`); `useChatList` reads it from the engine. */
export interface ChatListShown {
  list: ChatSections;
  /** The moment it was read at: what times and wakes are told from (ISO). */
  now: string;
  /** The chat on screen, by its id in the engine. */
  openId: string | null;
  /** False until the engine's first list came: an empty list says nothing before. */
  read: boolean;
  query: string;
  /** Null while nothing is searched. */
  found: FoundChats | null;
  /** Null while the archive is shut; else its chats, or why they are not here. */
  archive: { rows: readonly ListedRow[]; state: "reading" | "failed" | "read" } | null;
  tags: readonly string[];
  groups: readonly ChatGroup[];
  chatOf: (id: string) => ListChat | undefined;
  menuOf: (ids: readonly string[]) => MenuItem[];
  /** How many of them have a card on a canvas, which goes with them when they are deleted. */
  cardsOf: (ids: readonly string[]) => number;
  /** By chat id: the pull request of those that have one. */
  pulls?: Readonly<Record<string, RowPull>>;
}

export interface ChatListActions {
  open: (id: string) => void;
  change: (ids: readonly string[], change: Change) => void;
  newChat: () => void;
  /** The same in a worktree of its own: asked for in a window (`@/worktrees/fresh`). */
  newWorktreeChat: () => void;
  setQuery: (query: string) => void;
  showOlder: () => void;
  showArchive: (open: boolean) => void;
}
