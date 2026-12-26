import { defineMessages } from "@/i18n";
import { clip } from "@/agents/taskSummary";
import type { KanbanAgentStatus, KanbanPriority } from "@/nodes/types";

/** The texts of the Kanban node (issue #29). */
export const kanbanNodeMessages = defineMessages<{
  notFound: string;
  title: string;
  empty: string;
  addColumn: string;
  linkAgent: string;
  deleteBoard: string;
  deleteBoardRefused: string;
  newColumn: string;
  columnMenu: (title: string) => string;
  /** Read top to bottom beside a chat: a column folds to its title, and takes a card from its own button. */
  fold: (title: string) => string;
  unfold: (title: string) => string;
  rename: string;
  removeColumn: string;
  columnRemoved: (title: string) => string;
  columnRemovedNext: (cards: number) => string;
  columnStaysRemoved: (title: string) => string;
  missionHasColumns: string;
  cardRemoved: (title: string) => string;
  boardRemoved: (count: number) => string;
  undo: string;
  doubleClickRename: string;
  cardCount: (count: number) => string;
  newCard: string;
  addCardTo: (title: string) => string;
  editCard: string;
  cardTitle: string;
  cardTitlePlaceholder: string;
  notes: string;
  notesPlaceholder: string;
  due: string;
  dueNone: string;
  dueToday: string;
  dueTomorrow: string;
  dueNextWeek: string;
  dueDate: string;
  priority: string;
  priorities: Record<KanbanPriority, string>;
  save: string;
  cancel: string;
  remove: string;
  overdue: string;
  githubIssue: (repo: string, number: number) => string;
  /** A name on a card with no agent known to be on it; with one, where that agent stands (`carrierWords`). */
  agentChip: (name: string) => string;
  agentOn: (name: string, state: string) => string;
  agentAlert: Record<KanbanAgentStatus, (name: string) => string>;
  card: {
    /** On the card of the chat its board is drawn beside. */
    own: string;
    menu: string;
    moveTo: string;
    moveUp: string;
    moveDown: string;
    /** Why Move up, Move down and Move to are greyed. */
    alreadyFirst: string;
    alreadyLast: string;
    noOtherColumn: string;
    sendTo: string;
    noTerminal: string;
    moved: (column: string, position: number, count: number) => string;
    openIssue: string;
  };
  fleet: { plan: string; create: string; linked: (name: string) => string; numbered: (name: string, rank: number) => string; noCards: string };
  github: {
    boardMenu: string;
    link: string;
    editLink: string;
    unlink: string;
    sync: string;
    syncing: string;
    linkTitle: string;
    linkHint: string;
    repo: string;
    repoPlaceholder: string;
    detecting: string;
    notDetected: string;
    repoInvalid: string;
    project: string;
    projectPlaceholder: string;
    projectInvalid: string;
    confirm: string;
    createIssue: string;
    creatingIssue: string;
    linkedTo: (repo: string) => string;
  };
}>(
  {
    notFound: "Board not found",
    title: "Board",
    empty: "No columns yet",
    addColumn: "Add a column",
    linkAgent: "Link an agent…",
    deleteBoard: "Delete board",
    deleteBoardRefused: "A mission works this board",
    newColumn: "New column",
    columnMenu: (title) => `${title} column menu`,
    fold: (title) => `Fold ${title}`,
    unfold: (title) => `Show ${title}`,
    rename: "Rename",
    removeColumn: "Delete the column",
    // Said by the toast that can take the delete back.
    columnRemoved: (title) => `Column “${clip(title, 24)}” deleted`,
    columnRemovedNext: (cards) => `With its ${cards} card${cards === 1 ? "" : "s"}`,
    // Its Undo, once a mission runs on the board.
    columnStaysRemoved: (title) => `Column “${clip(title, 24)}” stays deleted`,
    missionHasColumns: "The mission on this board would then work with another column",
    cardRemoved: (title) => `Card “${clip(title, 32)}” deleted`,
    boardRemoved: (count) => (count === 1 ? "Board deleted" : `${count} boards deleted`),
    undo: "Undo",
    agentChip: (name) => `${name}'s card`,
    agentOn: (name, state) => `${name}: ${state}`,
    agentAlert: { blocked: (name) => `${name} is blocked`, failed: (name) => `${name} failed`, gone: (name) => `${name} was closed with no report: nobody is on it` },
    card: {
      own: "This chat's card",
      menu: "Card actions",
      moveTo: "Move to",
      moveUp: "Move up",
      moveDown: "Move down",
      alreadyFirst: "Already first in its column",
      alreadyLast: "Already last in its column",
      noOtherColumn: "No other column",
      sendTo: "Send to",
      noTerminal: "No agent on this canvas",
      moved: (column, position, count) => `Moved to ${column}, ${position} of ${count}`,
      openIssue: "Open the issue on GitHub",
    },
    fleet: { plan: "Plan with the Fleet", create: "New Fleet", linked: (name) => `${name} (linked)`, numbered: (name, rank) => `${name} #${rank}`, noCards: "no cards" },
    doubleClickRename: "Double-click to rename",
    cardCount: (count) => `${count} card${count === 1 ? "" : "s"}`,
    newCard: "New card",
    addCardTo: (title) => `New card in ${title}`,
    editCard: "Edit the card",
    cardTitle: "Title",
    cardTitlePlaceholder: "What needs doing?",
    notes: "Notes",
    notesPlaceholder: "Details, links, criteria…",
    due: "Due",
    dueNone: "None",
    dueToday: "Today",
    dueTomorrow: "Tomorrow",
    dueNextWeek: "Next week",
    dueDate: "Date",
    priority: "Priority",
    priorities: { none: "None", low: "Low", medium: "Medium", high: "High" },
    save: "Save",
    cancel: "Cancel",
    remove: "Delete",
    overdue: "Overdue",
    githubIssue: (repo, number) => `Issue ${repo}#${number}`,
    github: {
      boardMenu: "Board menu",
      link: "Link to GitHub…",
      editLink: "Edit the GitHub link…",
      unlink: "Unlink from GitHub",
      sync: "Sync",
      syncing: "Syncing…",
      linkTitle: "Link to GitHub",
      linkHint: "Issues become cards; moving a card updates the issue on GitHub",
      repo: "Repository",
      repoPlaceholder: "owner/name",
      detecting: "Detecting the repository…",
      notDetected: "No GitHub repository in the project's origin remote: type it in",
      repoInvalid: "Expected: owner/name",
      project: "Project v2 (optional)",
      projectPlaceholder: "owner/number or Project URL",
      projectInvalid: "Expected: owner/number or https://github.com/orgs/…/projects/N",
      confirm: "Link and sync",
      createIssue: "Create the issue on GitHub",
      creatingIssue: "Creating…",
      linkedTo: (repo) => `Linked to ${repo}`,
    },
  },
);
