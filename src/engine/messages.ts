import { defineMessages } from "@/i18n";

/** The texts of a chat run by the engine (src/engine) outside its screens, whose texts are src/chat/messages.ts. */
export const engineMessages = defineMessages({
  /** A restart asked of a chat: the engine runs it, there is no process of its own to start again. */
  noProcess: "A chat runs in the engine: it has no process of its own to restart",
  placeFailed: "Could not open the chat",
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
  /** Going back to a message while a turn runs. */
  stopFirst: "Stop the agent first",
  /** A change asked for while the engine is being reached again. */
  outOfReach: "The engine is out of reach for a moment: nothing was changed",
  /** The Add menu's row (src/agents/AgentMenu.tsx). */
  menu: {
    chat: "Chat",
    chatHint: "an agent as a conversation, run by the engine",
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
  },
});
