import { defineMessages } from "@/i18n";

export const radialMessages = defineMessages(
  {
    closeMenu: "Close the menu",
    /** The hub's name inside a level (More, Arrange, Other agent): it goes back one step, to the level it replaced or to the ring. */
    backToMenu: "Back to the menu",
    backTo: (level: string) => `Back to ${level}`,
    /** The last chip of a level of more than 8 entries: how many the next page holds. */
    morePage: (count: number) => `More (${count})`,
    /** The hub at rest inside a level: its name, with a mark that it goes back. */
    levelName: (level: string) => `‹ ${level}`,
    clipboardUnreadable: "Could not read the clipboard",
    clipboardEmpty: "The clipboard is empty",
    clipboardNoText: "No text on the clipboard",
    pasteBlocked: "Cannot paste here",
    pasteBlockedNext: "A node is under this point",
    /** The More wedge's full name, in the hub; its arc's name for assistive technology. */
    more: "More",
    /** Why the selection ring's Arrange is greyed for drawings alone. */
    drawingsStay: "drawings stay where they are",
    /** Under the name of the layout marked in Arrange's arc, in the hub: the one of Settings → Arrange layout (the canvas's, a selection's). */
    savedLayout: "the saved layout",
    /** A group's Arrange: under the layout the group's own Arrange gave it, which it keeps as its agents open and close. */
    groupLayout: "this group's layout",
    /** A group's Arrange: under the tree, marked for an agent and its sub-agents that no Arrange of the group's laid out: each right of who opened it (@/agents/familyLayout). */
    groupFamily: "who opened whom",
    /** A group's Arrange: under the saved layout when the group stands in another one, or in none. */
    canvasLayout: "the canvas's saved layout",
    /** Under the name of the agent marked in Other agent's arc, in the hub: the one of the canvas ring's first wedge. */
    defaultAgent: "the default agent",
    /** The name under a wedge's icon: a word or two, the room is small. The hub tells the full name. */
    short: {
      copy: "Copy",
      toChat: "To a chat",
      paste: "Paste",
      rename: "Rename",
      restart: "Restart",
      close: "Close",
      duplicate: "Duplicate",
      note: "Note",
      pause: "Pause",
      resume: "Resume",
      stop: "Stop",
      fleet: "Fleet",
      kanban: "Kanban",
      text: "Text",
      arrange: "Arrange",
      otherAgent: "Other agent",
      inFolder: "In folder",
      overview: "Overview",
      console: "Console",
      copyLink: "Copy link",
      minimize: "Minimize",
      addAgent: "Add agent",
      linkFleet: "Link Fleet",
      group: "Group",
      ungroup: "Ungroup",
      zoom: "Zoom",
      write: "Write",
      delete: "Delete",
      link: "Link",
      toFront: "To front",
      toBack: "To back",
      lock: "Lock",
      unlock: "Unlock",
      more: "More",
      review: "Review",
      leaveGroup: "Leave group",
      fold: "Fold",
      unfold: "Unfold",
      export: "Export",
      import: "Import",
      png: "PNG",
      options: "Options",
      /** Other agent's arc when no agent of a program was found. */
      noAgent: "No agent",
    },
  },
);
