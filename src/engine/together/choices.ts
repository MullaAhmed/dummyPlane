/** What a chat's card chose for it, as a terminal's launch takes it: written into the chat's kit at its launch. */
import { presetApplies, presetOfAgent } from "@/agentPresets/fingerprint";
import { presetLaunchOf } from "@/agentPresets/ipc";
import { launchPresetOf } from "@/agentPresets/launch";
import { readExtensionChoice } from "@/ipc/claudeExtensions";
import type { KitChoices } from "@/ipc/engine";
import { readSubagentExtras } from "@/ipc/subagentExtras";
import { outputStyleOf } from "@/nodes/terminal/launch";
import type { TerminalPayload } from "@/nodes/types";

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
  return {
    ...(extensions ? { extensions } : {}),
    ...(extras ? { extras } : {}),
    ...(applied ? { preset: presetLaunchOf(applied) } : {}),
    ...(outputStyle ? { outputStyle } : {}),
  };
}
