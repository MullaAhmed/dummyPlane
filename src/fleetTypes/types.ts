import type { Level } from "@/mission/router";

/**
 * Fleet types (docs/design/fleets.md): a Fleet set up in advance for one kind of work, per repo (a dummyPlane project).
 * Only the user writes one (Settings › Fleet types, or a template they pick): they live in dummyPlane's database
 * (`fleetTypesKey`), never in the repo nor in `~/.claude`. A fleet with no `fleetTypeId` is Generic, today's Fleet:
 * Generic is never stored, has no editor and cannot be deleted.
 */

/** One role of a type's roster: what `propose_plan`'s and `add_tasks`' `role` names. */
export interface FleetRole {
  /** Unique in its type, whatever the case; at most 40 characters. */
  name: string;
  /** What the role does, in one or two sentences: the roster block of the Fleet's prompt reads it. */
  description: string;
  /** The agent preset its agents run on (an id of the project's agent presets); null: the Fleet's own kit, as today. */
  presetId: string | null;
  /** The level a sub-task of this role takes when the plan gives none; null: the plan's, else medium. */
  level: Level | null;
  /** How many agents of this role work at once; null: no cap but the mission's. */
  maxAtOnce: number | null;
  /**
   * "own": each agent gets its own worktree and branch, squash-merged on its report (today). "shared": the role's agents
   * of one phase work in one worktree and branch, made by the first of them (auditors writing one report each). They
   * write but never commit (parallel commits in one worktree race on git's index lock): dummyPlane commits what they
   * wrote once the last of them reported, then merges it like any branch. Never no worktree: the user chose worktrees.
   */
  isolation: "own" | "shared";
}

/** One phase of a type's flow: the Fleet plans it, the Manager runs it, and a gate may hold it for the user. */
export interface FleetPhase {
  /** Short, unique in its type: "Capture". */
  title: string;
  /** What happens in it, and what it hands the next phase. */
  goal: string;
  /** The roles (names of the roster) that work in it. */
  roles: string[];
  /** The question the user answers before the phase starts (`need_user`); "" for no gate. */
  gate: string;
}

/**
 * Which parts of today's mission machinery a type uses (docs/design/fleets.md, "Less rigid"). Generic is all of
 * today's values.
 */
export interface FleetSwitches {
  /** "enforced": told at 80 % and 100 %, red at twice the budget (today). "targets": budgets are only targets, as at night. */
  budgets: "enforced" | "targets";
  /**
   * "whole": the whole plan is approved before anything starts, later changes as amendments (today). "phase": the user
   * approves the first phase; inside an approved phase the Fleet adds, edits and drops tasks nobody holds without an
   * amendment; each later phase is planned from what the one before found and approved at its gate.
   */
  planApproval: "whole" | "phase";
}

/** Today's Fleet: what a fleet with no type runs on. The Manager stays in every type (the user did not find it rigid). */
export const GENERIC_SWITCHES: FleetSwitches = { budgets: "enforced", planApproval: "whole" };

export interface FleetType {
  id: string;
  /** Unique in its project, whatever the case; never "Generic". */
  name: string;
  /** One line, in the picker and on the Fleet's header tooltip. */
  description: string;
  /** Added to the Fleet's role prompt, and the Manager's: the phases, what each hands the next, what done means, what to ask first. English. */
  playbook: string;
  roles: FleetRole[];
  /** In order; may be empty (the Fleet plans freely, with the roster). */
  phases: FleetPhase[];
  switches: FleetSwitches;
  /** Max active agents of its missions; null: the mission's default. */
  maxActive: number | null;
  /** Where its agents commit reports, relative to the repo's root; `{mission}` stands for the mission's slug; "" for none. */
  reportsFolder: string;
  /**
   * Where its agents build and share what nobody keeps (a harness, captures), outside the repo. `{tmp}` stands for a folder
   * of dummyPlane's under the OS temp folder (`<OS temp>/dummyplane/<project id>`, as a preset's carried servers' `{tmp}` is
   * one under it), `{mission}` for the mission's slug; else an absolute path the user gives, never inside the repo; "" for
   * none. dummyPlane makes it at the go-ahead and starts every Claude session of the mission with `--add-dir` on it (Codex
   * sessions get no such grant).
   */
  scratchFolder: string;
  /** The template it was made from (`FLEET_TYPE_TEMPLATES`), so a newer template can be offered later; null: made by hand. */
  templateId: string | null;
}

/** A template's role: it names an agent preset TEMPLATE, made in the repo (or found there by name) when the type is added. */
export interface FleetRoleTemplate extends Omit<FleetRole, "presetId"> {
  /** The id of an agent preset template (`AGENT_PRESET_TEMPLATES`, src/agentPresets/templates.ts); null: no preset. */
  presetTemplateId: string | null;
}

/**
 * A ready-made fleet type (`FLEET_TYPE_TEMPLATES`, src/fleetTypes/templates/index.ts): never created by itself. Settings ›
 * Fleets' "New from template" adds it to the repo as an ordinary type, the user's to edit, after making each role's
 * preset the repo lacks from its preset template.
 */
export interface FleetTypeTemplate {
  readonly id: string;
  /** One line in the interface's language, read from the messages when called: the picker's and the type's description. */
  readonly description: () => string;
  /** The type it adds, but for what adding it fills in: its id, its description, its roles' preset ids and `templateId`. */
  readonly type: Omit<FleetType, "id" | "description" | "roles" | "templateId"> & { roles: FleetRoleTemplate[] };
}

/** One project's fleet types, as saved under `fleetTypesKey(projectId)`. */
export interface ProjectFleetTypes {
  types: FleetType[];
}

export const EMPTY_PROJECT_FLEET_TYPES: ProjectFleetTypes = { types: [] };

/** The settings key of a project's fleet types, like `agentPresets.<projectId>`: per project, never per folder. */
export const fleetTypesKey = (projectId: string) => `fleetTypes.${projectId}`;

/** The name Generic answers to: reserved, a stored type may not take it (whatever the case). */
export const GENERIC_NAME = "Generic";
