import { defineMessages } from "@/i18n";

/** The texts of a chat run by the engine (src/engine) outside its screens, whose texts are src/chat/messages.ts. */
export const engineMessages = defineMessages({
  /** A restart asked of a chat: the engine runs it, there is no process of its own to start again. */
  noProcess: "A chat runs in the engine: it has no process of its own to restart",
  placeFailed: "Could not open the chat",
  /** "Continue as chat": an old Claude terminal goes on as a chat of the engine, its conversation carried (`./continueAsChat.ts`). */
  carry: {
    action: "Continue as chat",
    done: (name: string) => `${name} goes on as a chat`,
    doneNote: "The same conversation, now a chat. Its terminal is closed",
    failed: (name: string) => `Could not carry ${name} over`,
    failedNext: "Its terminal goes on as it was",
    noEngine: "The engine could not be reached",
    notImported: "The engine did not find this conversation's saved file",
    stillRunning: "Its terminal did not stop in time",
    why: {
      gone: "This agent is gone",
      already: "It is a chat already",
      notClaude: "Only a Claude agent can go on as a chat",
      noSession: "It has no Claude conversation to carry over yet",
      ollama: "Claude on Ollama stays a terminal for now",
      otherAccount: "It runs on another account: chats run on your default one for now",
      decider: "The Decider stays a terminal for now",
      mission: "An agent of a mission stays a terminal while missions run terminals",
      remote: "Remote Control is on: turn it off first",
      working: "It is at work: wait for it to finish, or stop it first",
      waiting: "It waits for an answer: answer it first",
      typing: "Its prompt holds text you typed: send or clear it first",
      busy: "It is being carried over already",
      starting: "It is starting: wait for it",
      live: "Its conversation is open in another running terminal: close it there first",
      chatAlready: "This conversation is open as a chat already",
      chatsOwn: "This conversation is a chat's own: open that chat instead",
      inTerminal: (name: string) => `${name}'s terminal holds this conversation: use Continue as chat there`,
      noTranscript: "No saved conversation of that id is found on this PC",
      looser: "That chat runs looser than you may: ask the user to open it",
      held: "This conversation was brought in with another one and is not set up to run here yet: open it with Open a conversation",
    },
  },
  /** A step of a chat ran that dummyPlane's delete question was never asked about (`unheardCalls`). */
  unasked: "A command ran here without dummyPlane being asked first, so the turn was stopped. Something keeps dummyPlane's delete question from being asked: look at the agent's settings in this project before going on.",
  /** A line dummyPlane handed a chat that did not reach the engine: it is kept for the next try. */
  notSent: "The chat did not take the message",
  /** A message cut on its way, which the engine turned out not to have: it is back in the field, or waits in the chat. */
  notArrived: "The connection to the engine was lost, and your message did not arrive",
  /** Why a file does not go with a message. */
  files: {
    empty: "The file is empty",
    tooLarge: (megabytes: number) => `A file can be ${megabytes} MB at most`,
    pictureTooLarge: (megabytes: number) => `A picture can be ${megabytes} MB at most`,
    cut: "The transfer was cut",
    notKept: "It was still going up when the app closed: attach it again",
    refused: (status: number) => `The engine refused the file (${status})`,
  },
  /** A start made no copy of the chats' database (`engine_copy_missed`): told once until a copy is made again. */
  noCopy: {
    title: "No copy of your chats was made",
    room: "There is not enough room on the disk",
    damaged: "Their database does not read through",
    failed: "The copy could not be written",
  },
  /** The page's storage takes no more: what is typed in chats would be lost if the app closed. */
  notKept: { title: "What you type in chats is no longer kept", next: "Send or shorten your longest message: closing the app now would lose it" },
  /** Going back to a message while a turn runs. */
  stopFirst: "Stop the agent first",
  /** A change asked for while the engine is being reached again. */
  outOfReach: "The engine is out of reach for a moment: nothing was changed",
  /** The Add menu's row (src/agents/AgentMenu.tsx). */
  menu: {
    chat: "Chat",
    chatHint: "an agent as a conversation, run by the engine",
    openConversation: "Open a conversation…",
    openConversationHint: "a chat or a saved session, with its history",
  },
  /** The picker of "Open a conversation…" (`@/agents/ConversationPicker`). */
  picker: {
    title: "Open a conversation",
    description: "A chat of the engine, or a conversation a terminal saved on this PC. It opens as a chat with its history.",
    search: "Search by words",
    chats: "Chats",
    sessions: "Saved conversations",
    archived: "archived",
    onCanvas: (name: string) => `on the canvas as ${name}`,
    inTerminal: (name: string) => `in ${name}'s terminal`,
    reading: "Reading…",
    none: "No conversation found",
    failed: "Could not open the conversation",
    readFailed: "Could not read the conversations",
  },
  /** The engine runs once on a PC's data: another dummyPlane has it (`engine-owned:`). */
  owned: "Another dummyPlane is using the engine. Close it, then retry",
  /** Why this PC could not get the engine, which it downloads once for each version. */
  notGot: {
    offline: "This PC is offline, or cannot reach GitHub",
    refused: (status: string) => `The download was refused (${status})`,
    cut: "The download was cut",
    wrong: "What came was not the engine: it was deleted",
    room: (megabytes: string) => `There is not enough room on the disk: it needs ${megabytes} MB`,
    disk: (detail: string) => `It could not be written on the disk: ${detail}`,
  },
  /** Not the version this dummyPlane was made for (`engine-version:`). */
  version: "The engine is not the version this dummyPlane needs",
  states: {
    starting: "Starting",
    /** The engine was lost while the chat was open, and is being reached again. */
    reconnecting: "Reconnecting",
    stopping: "Stopping",
  },
  approval: {
    fileChange: "Wants to change a file",
    command: "Wants to run a command",
    other: "Wants your approval",
    question: "Has a question",
    secret: "Asks for a secret",
    /** Allow or Deny pressed with no engine to hear it, and what is found once it is back. */
    away: "Not connected: your answer was not given. The request stays here",
    stillWaits: "Connected again: the agent still waits for your answer",
    lapsed: "Connected again: the request has lapsed, the agent no longer waits for it",
  },
});
