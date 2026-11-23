import { messages } from "@/i18n";
import { agentPresetsMessages } from "./messages";
import { freeName } from "./presetLists";
import { presetsChange } from "./save";
import { agentPresetsStore } from "./store";
import type { AgentPreset } from "./types";

/**
 * A blank preset under a free name ("New preset", "New preset (2)"…): the Settings section's "New preset" and the
 * Presets pop-up's. A failure is a toast (`presetsChange`); the preset made, or undefined.
 */
export function createBlankPreset(projectId: string): Promise<AgentPreset | undefined> {
  const name = messages(agentPresetsMessages).newName;
  return presetsChange(() => agentPresetsStore.getState().create(projectId, { name: freeName(name, agentPresetsStore.getState().list(projectId)) }));
}
