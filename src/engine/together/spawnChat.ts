/** A chat's sub-agent is a chat too: what its card starts with, and its task sent as its first message. */
import type { AgentPreset } from "@/agentPresets/types";
import { markLaunching } from "@/agents/spawnFamily";
import { signalWire } from "@/canvas/wireActivity";
import { messages } from "@/i18n";
import { agentMessages } from "@/mcp/messages";
import { notify } from "@/mission/events";
import type { ChatMode, EngineChat, TerminalPayload } from "@/nodes/types";
import { stricter } from "../chatMode";
import { sendChatLine } from "../chatSession";
import { CHAT_MODEL } from "../placeChat";

/** A preset's permission as a chat's mode: nothing a chat is given goes as far as full access. */
const MODE_OF = { ask: "asks", edits: "edits", work: "auto" } as const;

/**
 * Makes `payload` a chat's sub-agent: its mode the stricter of its parent's and what `preset` asks. `lowered`: what was
 * asked, when the parent's mode kept it from that.
 */
export function chatChild(payload: TerminalPayload, parent: EngineChat, model: string | undefined, preset: AgentPreset | undefined): { mode: ChatMode; lowered?: ChatMode } {
  const own = parent.mode ?? "asks";
  const asked = preset?.permission ? MODE_OF[preset.permission] : undefined;
  const mode = asked ? stricter(asked, own) : own;
  // Its conversation is the engine's thread, and its mode says what its permission would.
  delete payload.sessionId;
  delete payload.permission;
  delete payload.model;
  payload.engine = { threadId: crypto.randomUUID(), model: model || CHAT_MODEL, mode, ...(preset?.effort ? { effort: preset.effort } : {}) };
  return { mode, ...(asked && asked !== mode ? { lowered: asked } : {}) };
}

/** Sends the task, which launches the chat; its parent hears of a failure. */
export async function deliverChat(parentId: string, childId: string, name: string, text: string): Promise<void> {
  try {
    await sendChatLine(childId, text, { by: "agent" });
    signalWire(childId, "toAgent", parentId);
  } catch (error) {
    notify(parentId, messages(agentMessages).spawn.notSent(name, error instanceof Error ? error.message : String(error)));
  } finally {
    markLaunching(childId, false);
  }
}
