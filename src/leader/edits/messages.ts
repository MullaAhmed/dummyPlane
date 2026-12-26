import { defineMessages, plural } from "@/i18n";

/** What a browser is told of an edit the window did not take, and what the window says of one that took something away. */
export const editMessages = defineMessages({
  failed: "It could not be changed on the PC",
  differs: "Someone changed it meanwhile: this is how it is now",
  restarted: "dummyPlane started again meanwhile: this is how it is now",
  canvasGone: "This canvas is closed",
  gone: "It is not there any more",
  notYours: "Only drawings are changed or erased this way",
  locked: "It is locked on the PC",
  tooLong: "This drawing is too long to send",
  notGrouped: "These cannot be put in one group",
  hostGone: "Its agent is not on this canvas any more",
  boardGone: "This board is not on its canvas any more",
  columnGone: "This column is not there any more",
  cardGone: "This card is not there any more",
  columnFuller: "Cards came into this column meanwhile. Look at them, then delete it again.",
  lastColumn: "A board keeps one column",
  mission: "A mission works with this column: it is changed on the PC, once the mission is over",
  noRepo: "This board has no repository on GitHub, or the card has its issue already",
  notOnGithub: "GitHub did not take it. The PC says why.",
  notUndone: "It cannot be taken back any more",
  /** What a browser asked for, where nothing came of it. */
  asked: "Changes to a canvas or a board",
  told: {
    card: "deleted this card",
    column: (cards: number) => (cards > 0 ? `deleted this column and ${plural(cards, "card", "cards")}` : "deleted this column"),
    note: "deleted a quick note",
    ungrouped: "ungrouped it",
  },
});
