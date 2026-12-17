import { messages } from "@/i18n";
import { logError, toastError } from "@/lib/errorToast";
import { agentPresetsMessages } from "./messages";
import { markSaved } from "./savedStore";
import { agentPresetsStore, PresetError, type PresetErrorCode } from "./store";
import type { AgentPreset, AgentPresetPatch } from "./types";

/** A refusal of the store in the user's words (`agentPresetsMessages.errors`). */
export function presetErrorText(error: PresetError): string {
  const words = messages(agentPresetsMessages).errors[error.code];
  return typeof words === "function" ? words(error.subject ?? "") : words;
}

/** A save that failed, told: a refusal of the store in its words (its code goes to the log alone), anything else with its own. */
function toastSaveFailure(error: unknown) {
  const t = messages(agentPresetsMessages);
  if (!(error instanceof PresetError)) return void toastError(t.saveFailed, { error, next: t.saveNext });
  logError(t.saveFailed, error);
  toastError(t.saveFailed, { next: presetErrorText(error) });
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
    toastSaveFailure(error);
    return null;
  }
}

/** Runs a change of the presets (create, duplicate, delete, a mark), a failure said in a toast; its result, or undefined. */
export async function presetsChange<T>(run: () => Promise<T>): Promise<T | undefined> {
  try {
    return await run();
  } catch (error) {
    toastSaveFailure(error);
    return undefined;
  }
}
