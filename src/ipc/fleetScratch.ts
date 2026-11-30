import { call } from "./invoke";

/**
 * A fleet type's scratch folder resolved by Rust (`commands::fleet_types`): `{tmp}` is dummyPlane's folder for the
 * project under the OS temp folder, `{mission}` the mission's slug (kept as written without one). Refused, with why,
 * when it is not absolute or lies inside the repo `project`; made when `create` (a mission's go-ahead). Null for a
 * type without one.
 */
export const fleetScratchFolder = ({ project, projectId, template, mission, create }: { project: string; projectId: string; template: string; mission?: string; create: boolean }) =>
  call<string | null>("fleet_scratch_folder", { project, projectId, template, mission: mission ?? null, create });
