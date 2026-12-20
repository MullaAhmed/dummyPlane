/**
 * What a chat's card chose for it, as a terminal's launch takes it: written into the chat's kit at its launch, and
 * again when the chat is opened. A choice that cannot be applied is kept as the chat's `refusals`, for a screen to say
 * it with what the person can do: choose again (`applyChoices`), or start without what is missing (`startWithout`).
 */
import { createStore } from "zustand/vanilla";
import { presetApplies, presetOfAgent } from "@/agentPresets/fingerprint";
import { presetLaunchOf } from "@/agentPresets/ipc";
import { launchPresetOf } from "@/agentPresets/launch";
import { defineMessages, messages } from "@/i18n";
import { readExtensionChoice } from "@/ipc/claudeExtensions";
import type { KitChoices } from "@/ipc/engine";
import { readSubagentExtras } from "@/ipc/subagentExtras";
import { outputStyleOf } from "@/nodes/terminal/launch";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore, terminalOf } from "@/store/nodes";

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
    `This chat was given ${named}, which ${one ? "is" : "are"} not installed here. Choose its skills, servers and plugins again, or start it without ${one ? "it" : "them"}.`,
  why: (why: string) => `This chat cannot start: ${why}. Choose its skills, servers and plugins again.`,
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
  return {
    ...(extensions ? { extensions } : {}),
    ...(extras ? { extras } : {}),
    ...(applied ? { preset: presetLaunchOf(applied) } : {}),
    ...(outputStyle ? { outputStyle } : {}),
    ...(skip?.length ? { skip } : {}),
  };
}

/** Leaves out what chat `nodeId` was refused for, from its next launch or opening on. False when nothing is missing. */
export function leaveOut(nodeId: string): boolean {
  const engine = terminalOf(nodesStore.getState().nodes[nodeId])?.engine;
  const missing = refusals.getState().byNode[nodeId]?.missing ?? [];
  if (!engine || missing.length === 0) return false;
  const skip = [...new Set([...(engine.skip ?? []), ...missing.map(({ kind, name }) => `${kind}:${name}`)])].sort();
  nodesStore.getState().update(nodeId, { engine: { ...engine, skip } });
  setRefusal(nodeId, null);
  return true;
}
