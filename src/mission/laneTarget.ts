import { planRoles, typedFleet } from "./fleetType";
import { laneNames, sameLane } from "./lanes";
import { sameName } from "./mission";
import type { Mission, PlanPreset, PlanRole, QueuedTask } from "./mission";
import type { Level } from "./router";

/**
 * The lane a task is sent to by name (`hand_off`'s `to`, `requeue_task`'s `lane`; docs/design/fleets.md, "Role lanes
 * and hand-off"): on a typed fleet one of its roster's roles, with what the role brings; on Generic one of the mission's
 * lanes. Apart from `./lanes`, which reads the mission alone: the roster is read from the fleet type.
 */

/** A lane a task goes to: its name as planned, and on a typed fleet the role it is, with its preset and default level. */
export interface LaneTarget {
  name: string;
  role?: PlanRole;
  preset?: PlanPreset;
  level?: Level;
}

/** Why no lane: none of that name (the lanes it could name), or the roster unread. */
export type LaneMiss = { why: "unknown"; lanes: string[] } | { why: "unread" };

/** The lane `raw` names, whatever its case: a role of the roster on a typed fleet (planned or not), else a lane of the mission. */
export async function laneTarget(fleetId: string, mission: Mission, raw: string): Promise<LaneTarget | LaneMiss> {
  const name = raw.trim();
  if (!typedFleet(fleetId)) {
    const lanes = laneNames(mission);
    const found = lanes.find((lane) => sameLane(lane, name));
    return found ? { name: found } : { why: "unknown", lanes };
  }
  const roles = await planRoles(fleetId, [{ role: name || "?" }]);
  const found = name ? roles?.find(name) : undefined;
  if (!found) {
    // Off the roster as it stands now (the type edited, deleted or unread since the plan), a lane of the mission is
    // still one: a role as its tasks were planned with, or a teammate's own lane.
    const planned = [...(mission.plan ?? []), ...(mission.queue ?? [])].find((task) => task.role && sameName(task.role.name, name));
    if (planned?.role) return { name: planned.role.name, role: planned.role, ...(planned.preset ? { preset: planned.preset } : {}) };
    const lane = laneNames(mission).find((other) => sameLane(other, name));
    if (lane) return { name: lane };
    return !roles || roles.none === "unread" ? { why: "unread" } : { why: "unknown", lanes: laneNames(mission, roles.names) };
  }
  return { name: found.role.name, role: found.role, ...(found.preset ? { preset: found.preset } : {}), ...(found.level ? { level: found.level } : {}) };
}

/** `target` is a lane, not a miss. */
export const isLane = (target: LaneTarget | LaneMiss): target is LaneTarget => "name" in target;

/**
 * `task` sent to `target`: on a typed fleet it takes the role, its preset (or none) and its default level (else keeps
 * its own); on Generic, the lane's name.
 */
export function retargeted<T extends QueuedTask>(task: T, target: LaneTarget): T {
  if (!target.role) return { ...task, lane: target.name };
  const moved: T = { ...task, role: target.role, ...(target.level ? { level: target.level } : {}) };
  delete moved.lane;
  if (target.preset) moved.preset = target.preset;
  else delete moved.preset;
  return moved;
}
