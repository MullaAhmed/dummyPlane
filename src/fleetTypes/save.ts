import { presetErrorText } from "@/agentPresets/save";
import { PresetError } from "@/agentPresets/store";
import { messages } from "@/i18n";
import { logError, toastError } from "@/lib/errorToast";
import { fleetTypesMessages } from "./messages";
import { fleetTypesStore, FleetTypeError, type FleetTypeErrorCode, type FleetTypePatch } from "./store";
import type { FleetType } from "./types";

/** A refusal of the store in the user's words (`fleetTypesMessages.errors`). */
export function fleetTypeErrorText(error: FleetTypeError): string {
  const words = messages(fleetTypesMessages).errors[error.code];
  return typeof words === "function" ? words(error.subject ?? "") : words;
}

/**
 * A save that failed, told: a refusal of the store in its words, a preset's too (a template makes some), its code to the
 * log alone; anything else with its own words and the generic next step.
 */
function toastSaveFailure(error: unknown) {
  const t = messages(fleetTypesMessages);
  const refusal = error instanceof FleetTypeError ? fleetTypeErrorText(error) : error instanceof PresetError ? presetErrorText(error) : undefined;
  if (refusal === undefined) return void toastError(t.saveFailed, { error, next: t.saveNext });
  logError(t.saveFailed, error);
  toastError(t.saveFailed, { next: refusal });
}

/**
 * Saves a change to a type, computed from the type as the store holds it now (not as a render saw it: two quick
 * changes both count). A refusal the caller says in place is returned (`inline`); anything else is a toast. Null when it
 * saved, or had nothing to save.
 */
export async function saveFleetType(
  projectId: string,
  id: string,
  change: FleetTypePatch | ((type: FleetType) => FleetTypePatch | null),
  inline: readonly FleetTypeErrorCode[] = [],
): Promise<FleetTypeError | null> {
  const store = fleetTypesStore.getState();
  const current = store.get(projectId, id);
  if (!current) return null;
  const patch = typeof change === "function" ? change(current) : change;
  if (!patch) return null;
  try {
    await store.update(projectId, id, patch);
    return null;
  } catch (error) {
    if (error instanceof FleetTypeError && inline.includes(error.code)) return error;
    toastSaveFailure(error);
    return null;
  }
}

/** Runs a change of the types (create, duplicate, delete), a failure said in a toast; its result, or undefined. */
export async function fleetTypesChange<T>(run: () => Promise<T>): Promise<T | undefined> {
  try {
    return await run();
  } catch (error) {
    toastSaveFailure(error);
    return undefined;
  }
}
