import type { Level } from "@/mission/router";

/**
 * Fleet types (docs/design/fleets.md): a Fleet set up in advance for one kind of work, per repo (a dummyPlane project).
 * Only the user writes one (Settings › Fleets, or a template they pick): they live in dummyPlane's database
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
  /** "separate": a Manager terminal runs the team (today). "fleet": the Fleet runs the team itself. */
  manager: "separate" | "fleet";
  /** "enforced": told at 80 % and 100 %, red at twice the budget (today). "targets": budgets are only targets, as at night. */
  budgets: "enforced" | "targets";
  /** "whole": the whole plan is approved before anything starts (today). "phase": the first phase is approved; each later phase is planned and approved at its gate. */
  planApproval: "whole" | "phase";
}

export const GENERIC_SWITCHES: FleetSwitches = { manager: "separate", budgets: "enforced", planApproval: "whole" };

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
  /** The template it was made from (`FLEET_TYPE_TEMPLATES`), so a newer template can be offered later; null: made by hand. */
  templateId: string | null;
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
