import { createStore } from "zustand";
import { openSettings } from "@/settings/settingsStore";
import type { SkillDraft, SkillSource } from "./types";

/*
 * What another part of the app asks of Settings › Skills: the section's chosen skill and its editor are its own state
 * (`SkillsSection.tsx`), so the caller leaves a note here and opens the page. The section reads the note when it mounts
 * or when it changes, and clears it: a note is read once, never again.
 */

export type SkillsIntent =
  /** A new skill of dummyPlane's own, its editor open with these fields filled in: nothing is saved until the user saves. */
  | { kind: "new"; projectId: string; draft: SkillDraft; /** The user kept the unsaved skill they were editing instead: the draft was not opened. */ onKept?: () => void }
  /** A skill that exists, chosen in the list. */
  | { kind: "show"; projectId: string; source: SkillSource; name: string };

export const skillsIntentStore = createStore<{ intent: SkillsIntent | null }>()(() => ({ intent: null }));

function ask(intent: SkillsIntent) {
  skillsIntentStore.setState({ intent });
  void openSettings("skills");
}

/**
 * Settings › Skills on a new skill, its name, description and instructions filled in from `draft`, for the user to save.
 * An editor open there with unsaved changes asks first; `onKept` is told when the user keeps them.
 */
export const showNewSkill = (projectId: string, draft: SkillDraft, onKept?: () => void) => ask({ kind: "new", projectId, draft, onKept });

/** Settings › Skills with the skill `name` of `source`'s folder chosen. */
export const showSkill = (projectId: string, source: SkillSource, name: string) =>
  ask({ kind: "show", projectId, source, name });

/** The note, left unread and cleared in one go: null when there is none. */
export function takeSkillsIntent(): SkillsIntent | null {
  const { intent } = skillsIntentStore.getState();
  if (intent) skillsIntentStore.setState({ intent: null });
  return intent;
}
