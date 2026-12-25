import { defineMessages } from "@/i18n";

/** What the agents' `open_conversation` tool says (`./conversationTool`). Text an agent reads keeps its periods. */
export const conversationMessages = defineMessages({
  description:
    "Finds and opens an existing conversation: a chat of the engine (open, closed, archived, another project's) or a Claude session saved on this PC (by its session id). " +
    "With no thread nor session it lists them, the chats first, newest first, of folder and holding all words when given. With one it opens it on your canvas beside you, as a chat with its history, never above your own mode: a conversation a card shows already is that card's, and one a terminal or a running claude holds is refused. Link it with link_agent to talk to it. " +
    "With link, a T3 Code thread link (https://app.t3.codes/threads/<environment>/<thread>, or dummyplane://open?url=…), it opens that thread when it is a chat of this engine; a thread of the person's own T3 Code is theirs to open.",
  thread: "Optional: a chat's thread id, as the list gives it.",
  session: "Optional: a Claude session's id, as the list gives it.",
  folder: "Optional: the folder whose conversations to list (an absolute path). By default, your own folder's.",
  words: "Optional: words its title or its saved text holds, all of them, case aside.",
  notText: (arg: string) => `${arg} is text: give it as a string.`,
  link: "Optional: a T3 Code thread link, as someone pasted it.",
  both: "Give one of thread, session or link.",
  notALink: "That is not a T3 Code thread link (https://app.t3.codes/threads/<environment>/<thread>).",
  homeLink: "That thread belongs to the person's own T3 Code, which is not connected to dummyPlane: only the person connects it (read only) and opens it. Tell them to paste the link on the canvas.",
  homeShown: "That thread of the person's own T3 Code is shown to them, read only. Only they can continue it in dummyPlane: you cannot read it or send to it.",
  unknownLink: "That thread belongs to a T3 Code install dummyPlane cannot reach from this PC. Nothing was opened.",
  noEngine: "The engine could not be reached, so whose thread this is cannot be told. Nothing was opened.",
  none: "No conversation found.",
  chatLine: (id: string, title: string, where: string) => `- chat ${id}: ${title}${where}`,
  sessionLine: (id: string, title: string, where: string) => `- session ${id}: ${title}${where}`,
  archived: "archived",
  onCard: (name: string) => `on the canvas as ${name}`,
  onClosed: (name: string, canvas: string) => `${name}'s, on the closed canvas "${canvas}": only the user opens it again`,
  inTerminal: (name: string) => `held by ${name}'s terminal`,
  opened: (name: string) => `${name} opened beside you with that conversation. Link it with link_agent to talk to it.`,
  already: (name: string) => `${name} shows that conversation already: nothing was opened.`,
  notOpened: (why: string) => `Not opened: ${why}.`,
});
