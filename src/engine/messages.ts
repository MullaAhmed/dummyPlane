import { defineMessages } from "@/i18n";

/** The texts of a chat run by the engine (src/engine, src/nodes/terminal/ChatNode.tsx). */
export const engineMessages = defineMessages({
  /** A restart asked of a chat: the engine runs it, there is no process of its own to start again. */
  noProcess: "A chat runs in the engine: it has no process of its own to restart",
  placeFailed: "Could not open the chat",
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
  /** The engine's socket closed while the chat was open. */
  lost: "The engine stopped",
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
    stopping: "Stopping",
  },
  approval: {
    fileChange: "Wants to change a file",
    command: "Wants to run a command",
    other: "Wants your approval",
    allow: "Allow",
    deny: "Deny",
    sending: "Sending…",
  },
  tool: {
    failed: "failed",
    running: "running",
  },
});
