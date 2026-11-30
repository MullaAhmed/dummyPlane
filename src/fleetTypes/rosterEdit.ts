import { isGenericName, MAX_ROLE_NAME, sameName } from "./read";
import type { FleetPhase, FleetRole, FleetType } from "./types";

/*
 * The edits of a type's roster and phases, as pure changes the editor saves through the store. A phase names its roles
 * by their names, so a change to the roster that renames or removes a role says what the phases become in the same
 * patch: the store would refuse (or its reader would drop) a phase left naming a role the roster no longer has.
 */

/** What a change to a type's lists is: the fields to save together. */
export interface RosterPatch {
  roles: FleetRole[];
  phases: FleetPhase[];
}

/** The first of "name", "name (2)", "name (3)"… that is not `taken`. */
function freeOf(name: string, taken: (candidate: string) => boolean): string {
  if (!taken(name)) return name;
  for (let n = 2; ; n += 1) if (!taken(`${name} (${n})`)) return `${name} (${n})`;
}

/** A name for a new type or a copy: free among the project's types, and never the reserved "Generic": it is every project's. */
export function freeTypeName(name: string, types: readonly FleetType[]): string {
  return freeOf(name.trim(), (candidate) => isGenericName(candidate) || types.some((type) => sameName(type.name, candidate)));
}

/** A name for a new role, cut to the limit before the counter is added so that it stays within it. */
export function freeRoleName(name: string, roles: readonly FleetRole[]): string {
  const taken = roles.map((role) => role.name);
  for (let n = 1; ; n += 1) {
    const suffix = n === 1 ? "" : ` (${n})`;
    const candidate = `${name.trim().slice(0, MAX_ROLE_NAME - suffix.length).trim()}${suffix}`;
    if (!taken.some((other) => sameName(other, candidate))) return candidate;
  }
}

/** A title for a new phase, free among the type's phases. */
export function freePhaseTitle(title: string, phases: readonly FleetPhase[]): string {
  return freeOf(title.trim(), (candidate) => phases.some((phase) => sameName(phase.title, candidate)));
}

/** The list with the item at `from` moved by `by` places (-1 up, 1 down); the list itself when that leaves it where it is. */
export function moved<T>(list: readonly T[], from: number, by: number): T[] {
  const to = from + by;
  if (from < 0 || from >= list.length || to < 0 || to >= list.length) return [...list];
  const next = [...list];
  const [item] = next.splice(from, 1);
  next.splice(to, 0, item);
  return next;
}

/** A role changed at `index`; its name changing renames it in every phase that names it. */
export function changeRole(type: Pick<FleetType, "roles" | "phases">, index: number, change: Partial<FleetRole>): RosterPatch {
  const before = type.roles[index];
  const roles = type.roles.map((role, at) => (at === index ? { ...role, ...change } : role));
  const to = change.name?.trim();
  if (!before || to === undefined || to === before.name) return { roles, phases: type.phases };
  const phases = type.phases.map((phase) => ({ ...phase, roles: phase.roles.map((name) => (name === before.name ? to : name)) }));
  return { roles, phases };
}

/** The roster without the role at `index`, and the phases without it. */
export function removeRole(type: Pick<FleetType, "roles" | "phases">, index: number): RosterPatch {
  const gone = type.roles[index];
  return {
    roles: type.roles.filter((_, at) => at !== index),
    phases: gone ? type.phases.map((phase) => ({ ...phase, roles: phase.roles.filter((name) => name !== gone.name) })) : type.phases,
  };
}

/** A role added at the end of the roster, under a free name. */
export function addedRole(type: Pick<FleetType, "roles">, name: string): FleetRole[] {
  return [...type.roles, { name: freeRoleName(name, type.roles), description: "", presetId: null, level: null, maxAtOnce: null, isolation: "own" }];
}

/** A phase added at the end of the flow, under a free title. */
export function addedPhase(type: Pick<FleetType, "phases">, title: string): FleetPhase[] {
  return [...type.phases, { title: freePhaseTitle(title, type.phases), goal: "", roles: [], gate: "" }];
}

/** A phase's roles with `name` in or out, kept in the roster's order whatever the order they were ticked in. */
export function phaseRoles(roster: readonly FleetRole[], phase: FleetPhase, name: string, on: boolean): string[] {
  const chosen = new Set(phase.roles);
  if (on) chosen.add(name);
  else chosen.delete(name);
  return roster.map((role) => role.name).filter((role) => chosen.has(role));
}
