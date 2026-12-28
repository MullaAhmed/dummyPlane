/**
 * A chat's sub-agent is a chat too: what its card starts with, and its task sent as its first message. One a level sends
 * to another CLI is that CLI's terminal, held to what the chat may do (`holdUnderChat`).
 */
import type { AgentPreset } from "@/agentPresets/types";
import { markLaunching } from "@/agents/spawnFamily";
import { signalWire } from "@/canvas/wireActivity";
import { messages } from "@/i18n";
import type { AgentId, Permission } from "@/ipc/pty";
import { agentMessages } from "@/mcp/messages";
import { notify } from "@/mission/events";
import type { ChatMode, TerminalPayload } from "@/nodes/types";
import { stricter } from "../chatMode";
import { sendChatLine } from "../chatSession";
import { startable } from "@/modelProxy/startModel";
import { CHAT_MODEL } from "../placeChat";

/** A preset's permission as a chat's mode: nothing a chat is given goes as far as full access. */
const MODE_OF = { ask: "asks", edits: "edits", work: "auto" } as const;

/**
 * Makes `payload` a chat's sub-agent: its mode the stricter of its parent's and what `preset` asks. `lowered`: what was
 * asked, when the parent's mode kept it from that.
 */
export function chatChild(payload: TerminalPayload, own: ChatMode, model: string | undefined, preset: AgentPreset | undefined): { mode: ChatMode; lowered?: ChatMode } {
  const asked = preset?.permission ? MODE_OF[preset.permission] : undefined;
  const mode = asked ? stricter(asked, own) : own;
  // Its conversation is the engine's thread, and its mode says what its permission would.
  delete payload.sessionId;
  delete payload.permission;
  delete payload.model;
  payload.engine = { threadId: crypto.randomUUID(), model: model || startable(CHAT_MODEL), mode, ...(preset?.effort ? { effort: preset.effort } : {}) };
  return { mode, ...(asked && asked !== mode ? { lowered: asked } : {}) };
}

/**
 * What a chat's mode lets a helper on another CLI do unasked. Never `work`, which is full access on those CLIs. A chat in
 * plan mode opens none (`./spawn` refuses it): they have no such mode.
 */
const MOST = { plan: "ask", asks: "ask", edits: "edits", auto: "edits" } as const satisfies Record<ChatMode, Permission>;
const STRICTEST_FIRST: readonly Permission[] = ["ask", "edits", "work"];

/** The most a terminal opened by `parent` may do unasked: by a chat in mode `own`, or by a terminal under one. None for any other. */
export function mostUnderChat(parent: TerminalPayload, own: ChatMode): Permission | undefined {
  if (parent.engine) return MOST[own];
  // A chat in terminal view: its chat's mode, whatever its edit panel says of its permission since.
  if (parent.chatAside) return MOST[parent.chatAside.mode ?? "asks"];
  // As the chat held it, unless the user gave it more since.
  return parent.underChat ? (parent.permission ?? "ask") : undefined;
}

/**
 * The most a terminal on `child` may do unasked, opened by a terminal of another CLI, `opener`, that runs under
 * `permission`; none when both are the same CLI, where a permission means the same. None said is the opener's own CLI's
 * settings, which nothing here reads: its child asks. A Claude's `work` refuses what it was not given, where another
 * CLI's is full access: `edits`, as under a chat in auto.
 */
export function mostAcross(opener: AgentId, child: AgentId, permission: Permission | undefined): Permission | undefined {
  if (opener === child) return undefined;
  if (!permission) return "ask";
  return opener === "claude" ? MOST[MODE_OF[permission]] : permission;
}

/**
 * Holds `payload`, a terminal opened under a chat or by another CLI's, to `most`. Its permission is always said: none
 * would be the user's own settings of its CLI, which may ask nothing. `lowered`: it was asked to have more (a preset's,
 * its parent's).
 */
export function holdUnderChat(payload: TerminalPayload, most: Permission, asked: Permission | undefined): { permission: Permission; lowered: boolean } {
  const permission = asked && STRICTEST_FIRST.indexOf(asked) < STRICTEST_FIRST.indexOf(most) ? asked : most;
  payload.permission = permission;
  payload.underChat = true;
  return { permission, lowered: asked !== undefined && asked !== permission };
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
