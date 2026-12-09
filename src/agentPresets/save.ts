import { messages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { agentPresetsMessages } from "./messages";
import { markSaved } from "./savedStore";
import { agentPresetsStore, PresetError, type PresetErrorCode } from "./store";
import type { AgentPreset, AgentPresetPatch } from "./types";

/** A refusal of the store in the user's words (`agentPresetsMessages.errors`). */
export function presetErrorText(error: PresetError): string {
  const words = messages(agentPresetsMessages).errors[error.code];
  return typeof words === "function" ? words(error.subject ?? "") : words;
}

/**
 * Saves a change to a preset, computed from the preset as the store holds it now (not as a render saw it: two quick
 * switches both count), once: each save may offer its terminals a restart. A refusal the caller says in place is
 * returned (`inline`); anything else is a toast. Null when it saved, or had nothing to save.
 */
export async function savePreset(
  projectId: string,
  id: string,
  change: AgentPresetPatch | ((preset: AgentPreset) => AgentPresetPatch | null),
  inline: readonly PresetErrorCode[] = [],
): Promise<PresetError | null> {
  const t = messages(agentPresetsMessages);
  const store = agentPresetsStore.getState();
  const current = store.get(projectId, id);
  if (!current) return null;
  const patch = typeof change === "function" ? change(current) : change;
  if (!patch) return null;
  try {
    await store.update(projectId, id, patch);
    markSaved(id);
    return null;
  } catch (error) {
    if (error instanceof PresetError && inline.includes(error.code)) return error;
    toastError(t.saveFailed, { error, next: error instanceof PresetError ? presetErrorText(error) : t.saveNext });
    return null;
  }
}

/** Runs a change of the presets (create, duplicate, delete, a mark), a failure said in a toast; its result, or undefined. */
export async function presetsChange<T>(run: () => Promise<T>): Promise<T | undefined> {
  const t = messages(agentPresetsMessages);
  try {
    return await run();
  } catch (error) {
    toastError(t.saveFailed, { error, next: error instanceof PresetError ? presetErrorText(error) : t.saveNext });
    return undefined;
  }
}
