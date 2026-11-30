import { presetErrorText } from "@/agentPresets/save";
import { PresetError } from "@/agentPresets/store";
import { messages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { fleetTypesMessages } from "./messages";
import { fleetTypesStore, FleetTypeError, type FleetTypeErrorCode, type FleetTypePatch } from "./store";
import type { FleetType } from "./types";

/** A refusal of the store in the user's words (`fleetTypesMessages.errors`). */
export function fleetTypeErrorText(error: FleetTypeError): string {
  const words = messages(fleetTypesMessages).errors[error.code];
  return typeof words === "function" ? words(error.subject ?? "") : words;
}

/** What to try, in a toast: a refusal of the store in its words, a preset's too (a template makes some), else the generic line. */
function failureNext(error: unknown): string {
  if (error instanceof FleetTypeError) return fleetTypeErrorText(error);
  if (error instanceof PresetError) return presetErrorText(error);
  return messages(fleetTypesMessages).saveNext;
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
  const t = messages(fleetTypesMessages);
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
    toastError(t.saveFailed, { error, next: failureNext(error) });
    return null;
  }
}

/** Runs a change of the types (create, duplicate, delete), a failure said in a toast; its result, or undefined. */
export async function fleetTypesChange<T>(run: () => Promise<T>): Promise<T | undefined> {
  const t = messages(fleetTypesMessages);
  try {
    return await run();
  } catch (error) {
    toastError(t.saveFailed, { error, next: failureNext(error) });
    return undefined;
  }
}
