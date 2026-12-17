import type { AgentId } from "@/ipc/pty";
import { messages } from "@/i18n";
import { agentPresetsMessages } from "./messages";
import { freeName } from "./presetLists";
import { presetsChange } from "./save";
import { agentPresetsStore } from "./store";
import type { AgentPresetTemplate } from "./templates";
import type { AgentPreset } from "./types";

/**
 * A blank preset under a free name ("New preset", "New preset (2)"…): the Settings section's "New preset" and the
 * Presets pop-up's, and for `agent`'s CLI a terminal's Edit panel's "New" (none named: the store's own, Claude). A
 * failure is a toast (`presetsChange`); the preset made, or undefined.
 */
export function createBlankPreset(projectId: string, agent?: AgentId): Promise<AgentPreset | undefined> {
  const name = messages(agentPresetsMessages).newName;
  return presetsChange(() => agentPresetsStore.getState().create(projectId, { name: freeName(name, agentPresetsStore.getState().list(projectId)), ...(agent ? { agent } : {}) }));
}

/**
 * An ordinary preset made from a template, under a free name when its own is taken: Settings › Agent presets' "New from
 * template", and a fleet type template's roles (`@/fleetTypes/fromTemplate`). The project's presets are read first, so
 * the free name is free among all of them. A refusal of the store is thrown (`PresetError`): each caller says it its way.
 */
export async function createPresetFromTemplate(projectId: string, from: AgentPresetTemplate): Promise<AgentPreset> {
  await agentPresetsStore.getState().load(projectId);
  const t = messages(agentPresetsMessages);
  const name = freeName(from.preset.name.trim() || t.newName, agentPresetsStore.getState().list(projectId));
  // The template's own line says what it is for: the preset keeps it as its description, the user's to change.
  return agentPresetsStore.getState().create(projectId, { description: from.description(t), ...from.preset, name });
}
