import { defineMessages, plural } from "@/i18n";

/** The plain terminal under a chat, and what goes from any terminal into a chat's message. */
export const chatTerminalMessages = defineMessages({
  title: "dummyPlane terminal",
  open: "Terminal",
  /** Under the title: whose terminals these are. */
  where: "In this chat's folder",
  tabs: "Terminals in this chat's folder",
  another: "New terminal here",
  onCanvas: "Show on canvas",
  hide: "Hide",
  /** The terminals' top edge, which is dragged (or moved by the arrows) to make them taller or shorter. */
  resize: "Resize the terminals",
  /** The dock's button once text is selected in it. */
  add: (name: string) => `Add to ${name}'s message`,
  none: "No terminal in this folder yet",
  openOne: "Open a terminal",
  failed: "Could not open a terminal",
  menu: "Add to a chat",
  newChat: "New chat",
  added: (name: string) => `Added to ${name}'s message`,
  lines: (count: number) => plural(count, "line", "lines"),
  openChat: "Open the chat",
  /** The file a selection travels as: what the chip in the message says. `n`: the second of that name, the third… */
  file: (count: number, n = 1) => `Terminal${n > 1 ? ` ${n}` : ""}, ${plural(count, "line", "lines")}.txt`,
});
