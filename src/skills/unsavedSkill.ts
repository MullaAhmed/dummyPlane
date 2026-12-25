import type { OpenedSkill, SkillDraft } from "./types";

/*
 * The skill being written in Settings › Skills and not saved yet, one per project, kept outside the section: the Settings
 * tab and its sections are unmounted as soon as another is shown, and a half-written skill went with them. In memory
 * only: closing dummyPlane forgets it. It is also what says an editor holds unsaved changes, so there is one answer to
 * that whether the editor is on screen or not.
 */

/** What the editor was opened on: a new skill, filled in or not, or one of dummyPlane's own as it was read. */
export type SkillEditing = { kind: "new"; draft: SkillDraft; /** Told once it is saved (an accepted suggestion). */ onSaved?: () => void } | { kind: "edit"; skill: OpenedSkill };

export interface UnsavedSkill {
  editing: SkillEditing;
  /** Its fields as they stand now. */
  draft: SkillDraft;
}

const byProject = new Map<string, UnsavedSkill>();

export const unsavedSkill = (projectId: string): UnsavedSkill | undefined => byProject.get(projectId);

export const keepUnsavedSkill = (projectId: string, unsaved: UnsavedSkill): void => void byProject.set(projectId, unsaved);

/** Saved, cancelled or discarded. */
export const dropUnsavedSkill = (projectId: string): void => void byProject.delete(projectId);
