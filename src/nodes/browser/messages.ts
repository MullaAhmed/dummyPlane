import { defineMessages } from "@/i18n";

export const browserNodeMessages = defineMessages({
  title: "Browser",
  of: (chat: string) => `${chat}'s browser`,
  close: "Close",
  noChat: "Its chat is gone",
  noChatNext: "Close this node",
  putFailed: "The browser was not put on the canvas",
});
