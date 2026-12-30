import { stateWords } from "@/agents/messages";
import { engineMessages } from "@/engine/messages";
import type { MenuId, MenuItem } from "@/engine/manage/menu";
import { defineMessages } from "@/i18n";
import { plural } from "@/lib/format";
import { freshMessages } from "@/worktrees/fresh/messages";
import type { SectionId } from "./listView";

/** A change's name in the menu, and what its toast says it did. */
const MENU: Record<MenuId, string> = {
  pin: "Pin",
  unpin: "Unpin",
  settle: "Settle",
  unsettle: "Reopen",
  snooze: "Snooze",
  unsnooze: "Wake",
  markUnread: "Mark unread",
  rename: "Rename",
  tag: "Tags",
  group: "Group",
  ungroup: "Take out of its group",
  autoSettleOn: "Settle by itself",
  autoSettleOff: "Never settle by itself",
  archive: "Archive",
  unarchive: "Restore from the archive",
  delete: "Delete chat",
};

const GREYED: Record<NonNullable<MenuItem["disabled"]>, string> = {
  request: "It waits for your answer first",
  running: "It is still working",
  working: "It is still working",
  queued: "A message still waits its turn",
  background: "Its background work is still running",
  noReply: "It has no reply yet",
  groupsOff: "Groups are off",
};

const SECTIONS: Record<SectionId, string> = { pinned: "Pinned", needs: "Needs you", active: "Active", snoozed: "Snoozed", settled: "Settled" };

const chats = (count: number) => plural(count, "chat", "chats");

/** The chat list's own texts. The state words are the app's (`stateWords`). */
export const chatListMessages = defineMessages({
  title: "Chats",
  show: "Show the chats",
  hide: "Hide the chats",
  search: "Search chats",
  newChat: "New chat",
  startOne: "Start a chat",
  newWorktreeChat: freshMessages.menu,
  none: "No chats yet",
  nothingFound: "No chat found",
  searching: "Searching the messages…",
  searchFailed: "Could not search the messages",
  found: { chats: "Chats", messages: "In messages" },
  pick: "Pick a chat, or start a new one",
  sections: SECTIONS,
  /** The menu's Delete over several chats. */
  deleteSeveral: "Delete chats",
  /** What a chat does, under its title. `name` is its agent's, when it has a card. */
  state: {
    working: stateWords.working,
    ready: stateWords.ready,
    failed: stateWords.failed,
    snoozed: "Snoozed",
    settled: "Settled",
    archived: "Archived",
    command: engineMessages.approval.command,
    fileChange: engineMessages.approval.fileChange,
    approval: engineMessages.approval.other,
    question: engineMessages.approval.question,
    /** It waits on something the person does elsewhere, a sign-in link. */
    elsewhere: "Waits for you",
    /** An agent that runs in a terminal (`./terminalRows.ts`): said quietly before its state. */
    terminal: (state: string) => `Terminal · ${state}`,
  },
  unread: "Unread",
  wakes: {
    never: "until you wake it",
    now: "now",
    in: (count: number, unit: "minute" | "hour" | "day") => `in ${count} ${{ minute: "min", hour: "h", day: "d" }[unit]}`,
  },
  olderSettled: (count: number) => `Show ${count} more`,
  menuOf: (title: string) => `Menu of ${title}`,
  untitled: "Untitled chat",
  menu: MENU,
  greyed: GREYED,
  snooze: {
    of: (title: string) => `Snooze ${title}`,
    after: (minutes: number) => (minutes % 60 === 0 ? `In ${plural(minutes / 60, "hour", "hours")}` : `In ${minutes} min`),
    today: "This evening",
    tomorrow: "Tomorrow",
    day: (name: string) => `Next ${name}`,
    indefinite: "Until you wake it",
    custom: "Pick a time",
    early: "Comes back early if it needs you",
    title: "Snooze until",
    date: "Day",
    time: "Time",
    past: "Pick a time that is still to come",
    confirm: "Snooze",
  },
  rename: { title: "Rename the chat", label: "Title", confirm: "Rename" },
  tag: { add: "New tag", title: "New tag", label: "Tag", confirm: "Add" },
  group: { add: "New group", title: "New group", label: "Name", confirm: "Make" },
  cancel: "Cancel",
  delete: {
    title: (count: number) => (count === 1 ? "Delete the chat?" : `Delete ${chats(count)}?`),
    body: (cards: number) => (cards === 0 ? "This cannot be undone" : cards === 1 ? "Its card on the canvas closes too. This cannot be undone" : `Their ${cards} cards on the canvas close too. This cannot be undone`),
    confirm: "Delete",
  },
  picked: { count: (count: number) => `${count} picked`, clear: "Clear", pick: (title: string) => `Pick ${title}` },
  archive: { open: "Archived chats", back: "All chats", none: "Nothing is archived", failed: "Could not read the archive" },
  /** What a change did, with Undo beside it when it can be undone. */
  did: {
    pin: (count: number) => `Pinned ${chats(count)}`,
    unpin: (count: number) => `Unpinned ${chats(count)}`,
    settle: (count: number) => `Settled ${chats(count)}`,
    unsettle: (count: number) => `Reopened ${chats(count)}`,
    snooze: (count: number) => `Snoozed ${chats(count)}`,
    unsnooze: (count: number) => `Woke ${chats(count)}`,
    archive: (count: number) => `Archived ${chats(count)}`,
    unarchive: (count: number) => `${chats(count)} restored from the archive`,
    delete: (count: number) => `Deleted ${chats(count)}`,
  },
  /** Under "Settled 2 chats": what it does beyond the list. */
  settledMeans: (count: number) => (count === 1 ? "It stopped. A new message brings it back" : "They stopped. A new message brings one back"),
  /** Over the settled chats: how they got there, and the way back. The way out is in each one's menu (Never settle by itself). */
  settledHow: "Quiet chats settle by themselves and stop. A new message brings one back",
  undo: "Undo",
  refused: (count: number) => `Could not change ${chats(count)}`,
  openFailed: "Could not open the chat",
  noFolder: "Its folder is not known here",
});
