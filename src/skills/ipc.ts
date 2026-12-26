import { call } from "@/ipc/invoke";
import type { OpenedSkill, SkillCopyOutcome, SkillDeleteOutcome, SkillDraft, SkillList, SkillSource, SkillWriteOutcome } from "./types";

/*
 * The project's skills, through Rust's `skills.rs`: names and sources only cross, never paths. Writing and deleting
 * touch dummyPlane's own folder alone (`.dummyplane/skills/`); the CLIs' folders are read, and written only by a copy
 * the user asked for.
 */

/** Every skill of the project, dummyPlane's own first, then each CLI folder's. */
export const listProjectSkills = (projectId: string) => call<SkillList>("skills_list", { projectId });

/** One skill whole, from `source`'s folder. */
export const readProjectSkill = (projectId: string, source: SkillSource, name: string) =>
  call<OpenedSkill>("skills_read", { projectId, source, name });

/**
 * Writes a skill of dummyPlane's own, `.dummyplane/skills/<name>/SKILL.md`, its front matter made from the draft's
 * name and description, if the disk still holds `expected`: null (the default) for a new skill, which never overwrites
 * one of that name; an edit passes the version it read. A name the Agent Skills format refuses is an error
 * (`isValidSkillName`). The Suggestions inbox calls it when the user accepts a skill suggestion.
 */
export const writeProjectSkill = (projectId: string, draft: SkillDraft, expected: string | null = null) =>
  call<SkillWriteOutcome>("skills_write", {
    projectId,
    name: draft.name,
    description: draft.description,
    body: draft.body,
    expected,
  });

/** Deletes a skill of dummyPlane's own, its whole folder, if its SKILL.md still holds `expected`. */
export const deleteProjectSkill = (projectId: string, name: string, expected: string) =>
  call<SkillDeleteOutcome>("skills_delete", { projectId, name, expected });

/** Takes back a skill just made: a conflict too when anything was put beside its SKILL.md since. */
export const unmakeProjectSkill = (projectId: string, name: string, expected: string) =>
  call<SkillDeleteOutcome>("skills_delete", { projectId, name, expected, justMade: true });

/** Brings a deleted skill back by the `kept` its delete answered; `taken` when one of its name was made meanwhile. */
export const restoreProjectSkill = (projectId: string, name: string, kept: string) =>
  call<{ status: "restored" | "taken" }>("skills_restore", { projectId, name, kept });

/**
 * Copies a skill's whole folder from one source's folder to another's, on the user's command: into dummyPlane's own
 * (an import) or out of it to a CLI's (an export). Never over a skill of that name already there (`exists`).
 */
export const copyProjectSkill = (projectId: string, name: string, from: SkillSource, to: SkillSource) =>
  call<SkillCopyOutcome>("skills_copy", { projectId, name, from, to });

/** The skills of the project an agent's node belongs to: its `skills` tool. */
export const listAgentSkills = (nodeId: string) => call<SkillList>("skills_agent_list", { nodeId });

/** One skill whole for an agent's `skill` tool: in `source`'s folder, or (null) dummyPlane's own, else the first that has it. */
export const readAgentSkill = (nodeId: string, name: string, source: SkillSource | null) =>
  call<OpenedSkill>("skills_agent_read", { nodeId, name, source });
