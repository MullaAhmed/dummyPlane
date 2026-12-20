import { defineMessages } from "@/i18n";

/** The texts of a chat run by the engine (src/engine, src/nodes/terminal/ChatNode.tsx). */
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
  /** A start made no copy of the chats' database (`engine_copy_missed`): told once until a copy is made again. */
  noCopy: {
    title: "No copy of your chats was made",
    room: "There is not enough room on the disk",
    damaged: "Their database does not read through",
    failed: "The copy could not be written",
  },
  /** Going back to a message while a turn runs. */
  stopFirst: "Stop the agent first",
  /** A change asked for while the engine is being reached again. */
  outOfReach: "The engine is out of reach for a moment: nothing was changed",
  /** Under a message that did not arrive while something else was being written. */
  unsent: { label: "Not sent", again: "Send again", drop: "Remove" },
  /** The Add menu's row (src/agents/AgentMenu.tsx). */
  menu: {
    chat: "Chat",
    chatHint: "an agent as a conversation, run by the engine",
  },
  /** The chat's frame, for assistive technology. */
  conversation: (name: string) => `Conversation with ${name}`,
  connecting: "Starting the engine…",
  missing: {
    title: "The engine is not installed",
    where: "dummyPlane looks for it at",
    how: "Put the engine there, then retry",
  },
  failed: "The chat could not reach the engine",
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
  retry: "Retry",
  empty: "Ask for anything. The agent works in this folder, and asks before it changes a file or runs a command.",
  field: (name: string) => `Message to ${name}`,
  placeholder: "Message the agent…",
  send: "Send (Enter)",
  stop: "Stop",
  stopping: "Stopping…",
  /** The engine sent no word on a run that ended in failure. */
  runFailed: "The run failed",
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
    allow: "Allow",
    deny: "Deny",
    sending: "Sending…",
    /** Allow or Deny pressed with no engine to hear it, and what is found once it is back. */
    away: "Not connected: your answer was not given. The request stays here",
    stillWaits: "Connected again: the agent still waits for your answer",
    lapsed: "Connected again: the request has lapsed, the agent no longer waits for it",
  },
  /** The transcript's line for a request: what was asked, then how it ended. */
  request: {
    allowed: "allowed",
    denied: "denied",
    waiting: "waiting for you",
    unanswered: "not answered",
  },
  /** Under the pinned approval: the others that wait their turn. */
  moreWaiting: (count: number) => (count === 1 ? "1 more request waits" : `${count} more requests wait`),
  /** Above the field: what was sent while the agent worked, and waits its turn. */
  queued: {
    label: "Waiting their turn",
    next: "Next:",
    held: "On hold:",
  },
  tool: {
    plan: (done: number, all: number) => `Plan: ${done} of ${all} done`,
    subagent: "Sub-agent",
    failed: "failed",
    running: "running",
  },
});
