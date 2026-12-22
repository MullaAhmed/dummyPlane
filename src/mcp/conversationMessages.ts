import { defineMessages } from "@/i18n";

/** What the agents' `open_conversation` tool says (`./conversationTool`). Text an agent reads keeps its periods. */
export const conversationMessages = defineMessages({
  description:
    "Finds and opens an existing conversation: a chat of the engine (open, closed, archived, another project's) or a Claude session saved on this PC (by its session id). " +
    "With no thread nor session it lists them, the chats first, newest first, of folder and holding all words when given. With one it opens it on your canvas beside you, as a chat with its history, never above your own mode: a conversation a card shows already is that card's, and one a terminal or a running claude holds is refused. Link it with link_agent to talk to it.",
  thread: "Optional: a chat's thread id, as the list gives it.",
  session: "Optional: a Claude session's id, as the list gives it.",
  folder: "Optional: the folder whose conversations to list (an absolute path). By default, your own folder's.",
  words: "Optional: words its title or its saved text holds, all of them, case aside.",
  notText: (arg: string) => `${arg} is text: give it as a string.`,
  both: "Give thread or session, not both.",
  none: "No conversation found.",
  chatLine: (id: string, title: string, where: string) => `- chat ${id}: ${title}${where}`,
  sessionLine: (id: string, title: string, where: string) => `- session ${id}: ${title}${where}`,
  archived: "archived",
  onCard: (name: string) => `on the canvas as ${name}`,
  inTerminal: (name: string) => `held by ${name}'s terminal`,
  opened: (name: string) => `${name} opened beside you with that conversation. Link it with link_agent to talk to it.`,
  already: (name: string) => `${name} shows that conversation already: nothing was opened.`,
  notOpened: (why: string) => `Not opened: ${why}.`,
});
