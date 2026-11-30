import { readLevel } from "@/mission/router";
import { EMPTY_PROJECT_FLEET_TYPES, GENERIC_NAME, GENERIC_SWITCHES, type FleetPhase, type FleetRole, type FleetSwitches, type FleetType, type ProjectFleetTypes } from "./types";

/** The longest a role's name may be: the plan's `role` names it, and the roster block of a prompt lists it. */
export const MAX_ROLE_NAME = 40;

/** Two names are the same whatever their case and the spaces around them: types, roles and phases are looked up that way. */
export const sameName = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Generic is the fleet with no type: a stored type may not take its name, whatever the case. */
export const isGenericName = (name: string): boolean => sameName(name, GENERIC_NAME);

/** Why a scratch folder is refused: it is not a full path, it climbs out with `..`, or it lies inside the repo. */
export type ScratchFolderRefusal = "scratchRelative" | "scratchClimbs" | "scratchInRepo";

const WITH_TMP = /^\{tmp\}(?:[\\/]|$)/;
const ABSOLUTE = /^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/]|\/)/;

/** A path with its slashes unified, a trailing one dropped, and its case ignored: how two paths are compared for "inside". */
const comparable = (path: string): string => path.trim().replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

/**
 * Whether a scratch folder is one dummyPlane may make and grant: "" is none; a value starting with `{tmp}` (alone or
 * followed by a slash) is a folder of dummyPlane's under the OS temp folder, only its `..` checked; else a full path
 * (`C:\x`, `\\server\share`, `/var/x`) with no `..` segment and, when the repo's folder is given, not the repo nor inside
 * it (its agents could commit it). Null when it holds.
 */
export function scratchFolderRefusal(value: string, repo?: string): ScratchFolderRefusal | null {
  const text = value.trim();
  if (!text) return null;
  const tmp = WITH_TMP.test(text);
  if (!tmp && !ABSOLUTE.test(text)) return "scratchRelative";
  if (text.split(/[\\/]/).includes("..")) return "scratchClimbs";
  if (tmp || !repo?.trim()) return null;
  const folder = comparable(text);
  const root = comparable(repo);
  return folder === root || folder.startsWith(`${root}/`) ? "scratchInRepo" : null;
}

/** A count the plan can hold: a whole number of one or more, else none. */
function readCount(raw: unknown): number | null {
  return typeof raw === "number" && Number.isInteger(raw) && raw >= 1 ? raw : null;
}

/** A stored role, checked; undefined without a name. A name over `MAX_ROLE_NAME` is cut. */
export function readFleetRole(raw: unknown): FleetRole | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  const name = typeof r.name === "string" ? r.name.trim().slice(0, MAX_ROLE_NAME).trim() : "";
  if (!name) return undefined;
  return {
    name,
    description: typeof r.description === "string" ? r.description.trim() : "",
    presetId: typeof r.presetId === "string" && r.presetId.trim() ? r.presetId.trim() : null,
    level: readLevel(r.level) ?? null,
    maxAtOnce: readCount(r.maxAtOnce),
    isolation: r.isolation === "shared" ? "shared" : "own",
  };
}

/** A stored phase, checked against the roster's names (what its `roles` may name); undefined without a title. */
export function readFleetPhase(raw: unknown, roster: readonly string[]): FleetPhase | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  const title = typeof r.title === "string" ? r.title.trim() : "";
  if (!title) return undefined;
  const roles: string[] = [];
  if (Array.isArray(r.roles)) {
    for (const named of r.roles) {
      if (typeof named !== "string") continue;
      // A role the roster lost is dropped; one named in another case is the roster's.
      const known = roster.find((name) => sameName(name, named));
      if (known && !roles.includes(known)) roles.push(known);
    }
  }
  return { title, goal: typeof r.goal === "string" ? r.goal.trim() : "", roles, gate: typeof r.gate === "string" ? r.gate.trim() : "" };
}

/** Stored switches, each read on its own: a value this version does not know is Generic's. */
export function readFleetSwitches(raw: unknown): FleetSwitches {
  const r = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {};
  return {
    budgets: r.budgets === "targets" ? "targets" : GENERIC_SWITCHES.budgets,
    planApproval: r.planApproval === "phase" ? "phase" : GENERIC_SWITCHES.planApproval,
  };
}

/**
 * A stored fleet type, checked; undefined without an id or a name, or under the reserved name "Generic". A role or a
 * phase that does not read, or repeats an earlier one's name, is dropped; a phase names only roles of the roster.
 */
export function readFleetType(raw: unknown): FleetType | undefined {
  if (typeof raw !== "object" || raw === null) return undefined;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === "string" ? r.id.trim() : "";
  const name = typeof r.name === "string" ? r.name.trim() : "";
  if (!id || !name || isGenericName(name)) return undefined;

  const roles: FleetRole[] = [];
  for (const entry of Array.isArray(r.roles) ? r.roles : []) {
    const role = readFleetRole(entry);
    if (role && !roles.some((kept) => sameName(kept.name, role.name))) roles.push(role);
  }
  const roster = roles.map((role) => role.name);
  const phases: FleetPhase[] = [];
  for (const entry of Array.isArray(r.phases) ? r.phases : []) {
    const phase = readFleetPhase(entry, roster);
    if (phase && !phases.some((kept) => sameName(kept.title, phase.title))) phases.push(phase);
  }
  return {
    id,
    name,
    description: typeof r.description === "string" ? r.description.trim() : "",
    playbook: typeof r.playbook === "string" ? r.playbook : "",
    roles,
    phases,
    switches: readFleetSwitches(r.switches),
    maxActive: readCount(r.maxActive),
    reportsFolder: typeof r.reportsFolder === "string" ? r.reportsFolder.trim() : "",
    scratchFolder: typeof r.scratchFolder === "string" ? r.scratchFolder.trim() : "",
    templateId: typeof r.templateId === "string" && r.templateId.trim() ? r.templateId.trim() : null,
  };
}

/**
 * A project's stored fleet types, checked, and how much of them the read left out (as `readProjectPresets` says it):
 * `some` when a type did not read (or repeated another's id or name), `all` when the value is not fleet types at all.
 */
export function readProjectFleetTypes(raw: unknown): { value: ProjectFleetTypes; leftOut: "none" | "some" | "all" } {
  const empty = (): ProjectFleetTypes => ({ ...EMPTY_PROJECT_FLEET_TYPES, types: [] });
  if (raw === null || raw === undefined) return { value: empty(), leftOut: "none" };
  if (typeof raw !== "object" || Array.isArray(raw) || !Array.isArray((raw as Record<string, unknown>).types)) return { value: empty(), leftOut: "all" };
  const stored = (raw as Record<string, unknown>).types as unknown[];
  const ids = new Set<string>();
  const names = new Set<string>();
  const types: FleetType[] = [];
  for (const entry of stored) {
    const type = readFleetType(entry);
    if (!type || ids.has(type.id) || names.has(type.name.toLowerCase())) continue;
    ids.add(type.id);
    names.add(type.name.toLowerCase());
    types.push(type);
  }
  const leftOut = types.length === stored.length ? "none" : types.length === 0 ? "all" : "some";
  return { value: { types }, leftOut };
}
