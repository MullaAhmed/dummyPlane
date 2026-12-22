/**
 * What a chat's card chose for it, as a terminal's launch takes it: written into the chat's kit at its launch, and
 * again when the chat is opened. A choice that cannot be applied is kept as the chat's `refusals`, for a screen to say
 * it with what the person can do: choose again (`applyChoices`), or start without what is missing (`startWithout`).
 */
import { createStore } from "zustand/vanilla";
import { profileNamed } from "@/accounts/store";
import { presetApplies, presetOfAgent } from "@/agentPresets/fingerprint";
import { presetLaunchOf } from "@/agentPresets/ipc";
import { launchPresetOf } from "@/agentPresets/launch";
import { defineMessages, messages } from "@/i18n";
import { readExtensionChoice } from "@/ipc/claudeExtensions";
import type { KitChoices, KitShape } from "@/ipc/engine";
import { MANAGER_ROLE, STORED_FLEET_ROLE } from "@/ipc/pty";
import { grantedFolders } from "@/mission/fleetGrants";
import { readSubagentExtras } from "@/ipc/subagentExtras";
import { outputStyleOf } from "@/nodes/terminal/launch";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore, sessionOf, updateSession } from "@/store/nodes";

/** One thing a chat was given that is not there to give. */
export interface Missing {
  kind: "skill" | "plugin" | "mcpServer" | "subagent";
  name: string;
}

export interface Refusal {
  missing: Missing[];
  why: string | null;
  /** The whole of it in a sentence, as the chat says it. */
  text: string;
}

/** Each chat whose choices could not be applied, by node. */
export const refusals = createStore<{ byNode: Record<string, Refusal> }>()(() => ({ byNode: {} }));

const KINDS = { skill: "the skill", plugin: "the plugin", mcpServer: "the MCP server", subagent: "the subagent" };

const refusalMessages = defineMessages({
  missing: (named: string, one: boolean) =>
    `This chat was given ${named}, which ${one ? "is" : "are"} not installed here.`,
  why: (why: string) => `This chat cannot start: ${why}.`,
});

/** The refusal in an error of the engine's kit writer (`engine-choices: <json>`), or null. */
export function refusalIn(error: unknown): Refusal | null {
  const text = error instanceof Error ? error.message : String(error);
  const at = text.indexOf("engine-choices:");
  if (at < 0) return null;
  let told: { missing?: Missing[]; why?: string | null };
  try {
    told = JSON.parse(text.slice(at + "engine-choices:".length).trim()) as typeof told;
  } catch {
    return null;
  }
  const missing = told.missing ?? [];
  const t = messages(refusalMessages);
  const names = missing.map(({ kind, name }) => `${KINDS[kind]} "${name}"`);
  const named = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names.join("");
  return { missing, why: told.why ?? null, text: missing.length > 0 ? t.missing(named, missing.length === 1) : t.why(told.why ?? "its choices cannot be applied") };
}

/** Keeps `refusal` as chat `nodeId`'s, or forgets the one it had. */
export function setRefusal(nodeId: string, refusal: Refusal | null) {
  refusals.setState(({ byNode }) => {
    const { [nodeId]: had, ...rest } = byNode;
    if (!refusal) return had ? { byNode: rest } : { byNode };
    return { byNode: { ...rest, [nodeId]: refusal } };
  });
}

/** Rejects when its preset cannot be read: a chat does not start without what it was given. */
export async function chatChoices(nodeId: string, payload: TerminalPayload | undefined): Promise<KitChoices> {
  if (!payload) return {};
  const { preset } = await launchPresetOf(nodeId, payload);
  const applied = preset && presetApplies(payload) && preset.id === payload.presetId && presetOfAgent(preset, payload) ? preset : undefined;
  const extensions = readExtensionChoice(payload.extensions);
  // Picked in another order, the same kit: each kit is an instance of the engine.
  const picked = readSubagentExtras(payload.extras);
  const extras = picked && Object.fromEntries(Object.entries(picked).map(([kind, names]) => [kind, [...new Set(names)].sort()]));
  const outputStyle = outputStyleOf(payload);
  const skip = payload.engine?.skip;
  // Its account's folder if that profile still exists, else the default account, as for a terminal.
  const configDir = profileNamed(payload.accountId)?.configDir;
  return {
    ...(configDir ? { configDir } : {}),
    ...(extensions ? { extensions } : {}),
    ...(extras ? { extras } : {}),
    ...(applied ? { preset: presetLaunchOf(applied) } : {}),
    ...(outputStyle ? { outputStyle } : {}),
    ...(skip?.length ? { skip } : {}),
  };
}

/**
 * What makes chat `nodeId`'s kit besides its choices, as a terminal's launch reads it: its role (a mission's Manager, a
 * Fleet's own session, the Decider), the folders it works in besides its own (`grantedFolders`), and the no-push rule of
 * a launch with a mission's permission, or of a role that reads only.
 */
export function kitShapeOf(nodeId: string, payload: TerminalPayload | undefined): KitShape {
  if (!payload) return {};
  const fleet = payload.role === STORED_FLEET_ROLE || nodesStore.getState().nodes[nodeId]?.kind === "fleet";
  const role = payload.decider ? "decider" : payload.role === MANAGER_ROLE ? "manager" : fleet ? "fleet" : "agent";
  const addDirs = grantedFolders(nodeId, payload);
  const noPush = Boolean(payload.permission) || role === "manager" || role === "fleet";
  return { ...(role !== "agent" ? { role } : {}), ...(addDirs.length ? { addDirs } : {}), ...(noPush ? { noPush } : {}) };
}

/** Leaves out what chat `nodeId` was refused for, from its next launch or opening on. False when nothing is missing. */
export function leaveOut(nodeId: string): boolean {
  const engine = sessionOf(nodesStore.getState().nodes[nodeId])?.engine;
  const missing = refusals.getState().byNode[nodeId]?.missing ?? [];
  if (!engine || missing.length === 0) return false;
  const skip = [...new Set([...(engine.skip ?? []), ...missing.map(({ kind, name }) => `${kind}:${name}`)])].sort();
  updateSession(nodeId, { engine: { ...engine, skip } });
  setRefusal(nodeId, null);
  return true;
}
