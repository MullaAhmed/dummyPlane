import { createStore } from "zustand";
import { openSettings } from "@/settings/settingsStore";

/*
 * What another part of the app asks of Settings › Fleet types, as `@/agentPresets/presetsIntentStore` does for the presets:
 * the section's chosen type is its own state (`FleetTypesSection.tsx`), so the caller leaves a note here and opens the
 * page. The section reads the note when it mounts or when it changes, and clears it: a note is read once.
 */

/** A type to show: chosen in the editor, as if picked in the section's list (an accepted suggestion's). */
export interface FleetTypesIntent {
  projectId: string;
  typeId: string;
}

export const fleetTypesIntentStore = createStore<{ intent: FleetTypesIntent | null }>()(() => ({ intent: null }));

/** Settings on Fleets with the type `typeId` chosen. */
export function showFleetType(projectId: string, typeId: string) {
  fleetTypesIntentStore.setState({ intent: { projectId, typeId } });
  void openSettings("fleets");
}

/** The note, left unread and cleared in one go: null when there is none. */
export function takeFleetTypesIntent(): FleetTypesIntent | null {
  const { intent } = fleetTypesIntentStore.getState();
  if (intent) fleetTypesIntentStore.setState({ intent: null });
  return intent;
}
