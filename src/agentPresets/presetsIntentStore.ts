import { createStore } from "zustand";
import { openSettings } from "@/settings/settingsStore";

/*
 * What the Presets pop-up asks of the Settings section: the section's chosen preset, its fresh name field and its
 * template dialog are its own state (`AgentPresetsSection.tsx`), so the pop-up leaves a note here and opens the page.
 * The section reads the note when it mounts or when it changes, and clears it: a note is read once, never again.
 */

export type PresetsIntent =
  /** A preset just created (blank): chosen in the editor, its name field ready to type. */
  | { kind: "fresh"; projectId: string; presetId: string }
  /** An existing preset to edit (a terminal's Edit): chosen in the editor, as if picked in the section's own list. */
  | { kind: "edit"; projectId: string; presetId: string }
  /** The New preset dialog, on its blank preset: the pop-up's "New preset…". */
  | { kind: "new"; projectId: string }
  /** The New preset dialog, on a template of the registry: what it sets up, what this PC lacks. */
  | { kind: "template"; projectId: string; templateId: string }
  /** An agent's proposal waiting for the user (`./proposals.ts`): its card brought into view and focused. */
  | { kind: "proposal"; projectId: string; proposalId: string };

export const presetsIntentStore = createStore<{ intent: PresetsIntent | null }>()(() => ({ intent: null }));

/** Leaves the note, then opens Settings on Agent presets, where the section takes it. */
function ask(intent: PresetsIntent) {
  presetsIntentStore.setState({ intent });
  openSettings("agent-presets");
}

/** Settings on Agent presets with `presetId`, which was just created, chosen and its name field ready to type. */
export const showFreshPreset = (projectId: string, presetId: string) => ask({ kind: "fresh", projectId, presetId });

/** Settings on Agent presets with `presetId`, an existing preset, chosen in the editor. */
export const showPreset = (projectId: string, presetId: string) => ask({ kind: "edit", projectId, presetId });

/** Settings on Agent presets with the New preset dialog open on its blank preset. */
export const showNewPreset = (projectId: string) => ask({ kind: "new", projectId });

/** Settings on Agent presets with the New preset dialog open on the template `templateId`: what it sets up, what this PC lacks. */
export const showTemplate = (projectId: string, templateId: string) => ask({ kind: "template", projectId, templateId });

/** Settings on Agent presets with the card of the proposal `proposalId` in view: the toast's Review. */
export const showProposal = (projectId: string, proposalId: string) => ask({ kind: "proposal", projectId, proposalId });

/** The note, left unread and cleared in one go: null when there is none. */
export function takePresetsIntent(): PresetsIntent | null {
  const { intent } = presetsIntentStore.getState();
  if (intent) presetsIntentStore.setState({ intent: null });
  return intent;
}
