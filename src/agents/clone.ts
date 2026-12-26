import { startsWithOwnId } from "@/agents/capabilities";
import type { ChatMode, TerminalPayload } from "@/nodes/types";
import { withoutFields } from "@/nodes/wentWithout";

/**
 * A new agent copying another: same agent, folder and shell; its own name and conversation. `mode`: the one the chat
 * copied runs in (`@/engine/chatMode`).
 */
export function cloneTerminalPayload(source: TerminalPayload, name: string, mode?: ChatMode): TerminalPayload {
  const copy: TerminalPayload = { ...source, name };
  delete copy.sessionId;
  // Its steps belong to the source's conversation.
  delete copy.steps;
  // A copy starts its agent itself: nothing of the source's shell stands for it.
  delete copy.fromShell;
  // A mission's model and Remote Control were asked for the source only.
  delete copy.model;
  delete copy.remoteControl;
  delete copy.permission;
  delete copy.linear;
  // A copy reports to nobody and counts toward no sub-agent tree.
  delete copy.spawnedBy;
  delete copy.forStep;
  delete copy.forCards;
  delete copy.task;
  delete copy.coordinator;
  delete copy.coordinatorOff;
  // Autonomy is the user's switch for one agent; a copy of the Decider is no second Decider.
  delete copy.autonomous;
  delete copy.decider;
  // A copy of a mission's Manager is a plain agent: the mission has its own Manager.
  delete copy.role;
  delete copy.fleet;
  // A copy is a new agent: it starts open, with no report of its own yet.
  delete copy.minimized;
  delete copy.expandedHeight;
  delete copy.expandedWidth;
  delete copy.askRoom;
  delete copy.lastReport;
  delete copy.worksIn;
  // What its preset lacked is read again at its own launch.
  delete copy.presetMissing;
  Object.assign(copy, withoutFields({}));
  // An install runs once, when asked for, and a copy starts by itself: it is a plain shell in the same folder.
  if (copy.oneShot) {
    copy.agent = "shell";
    copy.command = "";
    delete copy.oneShot;
  }
  // A copy of a chat is a new empty chat with the same model, effort and mode: its own thread and kit, and no CLI session id.
  // A chat in terminal view is a chat all the same: its copy is a new chat, not a terminal under it.
  const chat = source.engine ?? source.chatAside;
  if (chat) {
    const kept = mode ?? chat.mode;
    const { model, effort } = chat;
    copy.engine = { threadId: crypto.randomUUID(), model, ...(kept ? { mode: kept } : {}), ...(effort ? { effort } : {}) };
    delete copy.chatAside;
    if (source.chatAside) delete copy.underChat;
  }
  if (startsWithOwnId(copy.agent) && !copy.engine) copy.sessionId = crypto.randomUUID();
  return copy;
}
