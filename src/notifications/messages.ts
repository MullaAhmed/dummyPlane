import { defineMessages } from "@/i18n";

/** The notification panel's texts: the bell, the list of what agents and boards told, its sections and actions. */
export const notificationsMessages = defineMessages({
  title: "Notifications",
  /** The bell's name; with unread ones it says its number first, as the pip shows it (WCAG 2.5.3 label in name). */
  bell: "Notifications",
  bellUnread: (count: number) => `Notifications, ${count} unread`,
  /** Where the bell says who waits (`@/agents/waitVoice`): its pip counts them. */
  bellWaiting: (count: number) => (count === 1 ? "Notifications, 1 agent is waiting for you" : `Notifications, ${count} agents are waiting for you`),
  close: "Close notifications",
  /** The list's sections, by what the person must do; "changes" heads the view of the changes agents made. */
  section: { needs: "Needs you", decider: "With the Decider", finished: "Finished", earlier: "Earlier", changes: "Changes" },
  /** The header's way to the changes, and back to the news. */
  changes: "Changes",
  back: "Back",
  /** The word at the end of a row that asks for the person. */
  open: "Open",
  /** A wait the Decider holds whose question was not read off the agent's screen. */
  deciderAsks: "Has a question",
  list: "Notifications, newest first",
  markAllRead: "Mark all read",
  clear: "Clear",
  empty: "Nothing yet. Questions, finished work, boards and changes appear here",
  /** What a notification is about, where its title does not say it: the widget's rows. */
  types: { finished: "Finished", board: "Board", question: "Question", change: "Change" },
  noChanges: "No changes",
  /** The news alone is listed first: said when there is none but agents made changes, which have their own view. */
  onlyChanges: "No news. What agents changed is under Changes",
  unread: "Unread",
  /** A section's name for a screen reader: its heading, and how many of its rows are unread. */
  sectionUnread: (section: string, count: number) => `${section}, ${count} unread`,
  /** Where a notification was about when its workspace or project is gone. */
  closed: "(closed)",
  /** A notification that came with no project open (the home screen): the widget's and the toasts' place line. */
  noProject: "No project open",
  openFailed: (project: string) => `Could not open ${project}`,
  /** What an agent's change shows: its toast, and the panel entry's Undo, which they share. */
  change: {
    undo: "Undo",
    /** The Undo button's name: it says which change it takes back, and starts with its visible word. */
    undoChange: (text: string) => `Undo: ${text}`,
    /** The toast and the row after an Undo that put everything back. */
    undone: "Undone",
    /** The toast after an Undo that could not put everything back, over why, in the tool's own words. */
    partlyUndone: "Partly undone",
    /** What an Undo that threw says: the change stays as it is. */
    undoFailed: "It could not be put back",
    /** The end of the change's quiet line when its workspace is not the one on screen. */
    inWorkspace: (workspace: string) => `in ${workspace}`,
    /** The toast that counts an agent's changes while it stands, and the one that counts several agents'. */
    several: (who: string, count: number) => `${who} · ${count} changes`,
    byAgents: (agents: number, count: number) => `${agents} agents · ${count} changes`,
    /** Its buttons: the panel, on the changes, each with its Undo; and the Undo of them all. */
    seeAll: "See all",
    undoAll: "Undo all",
    allUndone: (count: number) => (count === 1 ? "Undone" : `${count} changes undone`),
    someUndone: (done: number, count: number) => `${done} of ${count} changes undone`,
    /** The toast's button when what the agent made stands out of view: it pans there at the zoom the person has. */
    show: "Show",
  },
});
