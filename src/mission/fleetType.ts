import { projectOfNode } from "@/agentPresets/launch";
import { presetsOfRepo } from "@/agentPresets/repo";
import { fleetTypesStore } from "@/fleetTypes/store";
import { sameName } from "@/fleetTypes/read";
import type { FleetRole, FleetType } from "@/fleetTypes/types";
import { messages } from "@/i18n";
import { fleetScratchFolder } from "@/ipc/fleetScratch";
import type { AgentId } from "@/ipc/pty";
import { agentMessages } from "@/mcp/messages";
import { outLevel } from "@/mcp/protocol";
import { nodesStore, sessionOf } from "@/store/nodes";
import { missionFolder } from "./folder";
import { MAX_AGENTS, oneLine, roleGiven, type Mission, type MissionFolders, type PlanPreset, type PlanRole, type RoleLookup, type SubTask } from "./mission";
import { missionOf } from "./store";
import { teamAgent } from "./teamModel";

/**
 * A fleet's type reaches its mission (docs/design/fleets.md, "How it applies", build order 5): the block of the Fleet's
 * and the Manager's prompts (`fleetTypeBlock`), the roster a plan's `role` is read against (`planRoles`), the type's
 * Max active agents (`typeMaxActive`), its folders resolved at the go-ahead (`missionFolders`), the lines each agent's
 * brief gets (`typedBriefNote`) and the scratch folder its Claude sessions are granted (`grantedFolders`). A fleet with
 * no `fleetTypeId` is Generic: none of these says or changes anything for it.
 */

const t = () => messages(agentMessages).fleetType;

/** What a launch reads of a typed fleet, from the nodes alone (`./fleetGrants`): here too for the mission's code. */
export { grantedFolders, missionScratch, typeBlockFor, typedFleet } from "./fleetGrants";

/** A fleet's type as read now: none (Generic), the project's type, a type deleted since the fleet was made, or types that could not be read. */
export type FleetTypeRead = { kind: "generic" } | { kind: "type"; type: FleetType; projectId: string } | { kind: "deleted" } | { kind: "unread" };

/** What a Generic fleet reads as, without a wait: callers skip `fleetTypeOf` for a fleet with no type (`typedFleet`). */
export const GENERIC_READ: FleetTypeRead = { kind: "generic" };

/** The type of the fleet `fleetId`, its project's fleet types read first. Never throws: a failed read is `unread`. */
export async function fleetTypeOf(fleetId: string): Promise<FleetTypeRead> {
  const record = nodesStore.getState().nodes[fleetId];
  const typeId = record?.kind === "fleet" ? record.payload.fleetTypeId : undefined;
  if (!typeId) return { kind: "generic" };
  try {
    const projectId = await projectOfNode(fleetId);
    if (!projectId) return { kind: "unread" };
    await fleetTypesStore.getState().load(projectId);
    const state = fleetTypesStore.getState();
    if (state.status[projectId] !== "ready") return { kind: "unread" };
    const type = state.get(projectId, typeId);
    return type ? { kind: "type", type, projectId } : { kind: "deleted" };
  } catch {
    return { kind: "unread" };
  }
}

/** A role of the roster as a task keeps it (`PlanRole`): its name, its cap and whether it shares a worktree. */
export const planRoleOf = (role: FleetRole): PlanRole => ({
  name: role.name,
  ...(role.maxAtOnce !== null ? { maxAtOnce: role.maxAtOnce } : {}),
  ...(role.isolation === "shared" ? { shared: true as const } : {}),
});

/**
 * The repo's presets the roles name, by id, as a task takes them: none for a team on another CLI than Claude (presets are
 * Claude's), and none for a role whose preset the repo no longer has (or whose presets could not be read).
 */
async function rolePresets(fleetId: string, type: FleetType): Promise<Map<string, PlanPreset>> {
  const found = new Map<string, PlanPreset>();
  if (teamAgent(fleetId) !== "claude" || !type.roles.some((role) => role.presetId)) return found;
  const repo = await presetsOfRepo(fleetId);
  for (const preset of repo?.presets ?? []) found.set(preset.id, { id: preset.id, name: preset.name });
  return found;
}

/** The roster of `type` as a plan reads a `role` (`RoleLookup`), each role's preset resolved in `presets`. */
export function rosterLookup(type: FleetType, presets: ReadonlyMap<string, PlanPreset>): RoleLookup {
  return {
    names: type.roles.map((role) => role.name),
    find: (name) => {
      const role = type.roles.find((r) => sameName(r.name, name));
      if (!role) return undefined;
      const preset = role.presetId ? presets.get(role.presetId) : undefined;
      return { role: planRoleOf(role), ...(preset ? { preset } : {}), ...(role.level ? { level: role.level } : {}) };
    },
  };
}

/**
 * The fleet type's roster, for the tasks of a call (`propose_plan`'s sub-tasks, `add_tasks`' tasks) that name a role;
 * nothing is read, and undefined, when none does. A fleet with no roster says why (`RoleLookup.none`).
 */
export async function planRoles(fleetId: string, items: unknown): Promise<RoleLookup | undefined> {
  const named = Array.isArray(items) && items.some((item) => typeof item === "object" && item !== null && roleGiven(item as Record<string, unknown>));
  if (!named) return undefined;
  const read = await fleetTypeOf(fleetId);
  if (read.kind !== "type") return { names: [], find: () => undefined, none: read.kind };
  return rosterLookup(read.type, await rolePresets(fleetId, read.type));
}

/** The type's Max active agents, within what a mission takes; undefined on Generic or a type without one. */
export async function typeMaxActive(fleetId: string): Promise<number | undefined> {
  const read = await fleetTypeOf(fleetId);
  return read.kind === "type" && read.type.maxActive !== null ? Math.min(read.type.maxActive, MAX_AGENTS) : undefined;
}

/** A type's reports folder for the mission `slug`: `{mission}` replaced by it. */
export const reportsFolderFor = (template: string, slug: string) => template.split("{mission}").join(slug);

/** The folder a mission's go-ahead works from, as `launchMission` reads it. */
const projectFolder = (fleetId: string) => missionFolder(fleetId) || sessionOf(nodesStore.getState().nodes[fleetId])?.cwd || "";

/**
 * Why the fleet type's scratch folder cannot be made for a mission of `project`, read before any worktree is (not
 * absolute, or inside the repo); null when it can, or the fleet has none. `{mission}` is checked as it is written.
 */
export async function scratchRefusal(fleetId: string, project: string): Promise<string | null> {
  const read = await fleetTypeOf(fleetId);
  if (read.kind !== "type" || !read.type.scratchFolder) return null;
  try {
    await fleetScratchFolder({ project, projectId: read.projectId, template: read.type.scratchFolder, create: false });
    return null;
  } catch (error) {
    return t().scratchRefused(read.type.name, errorText(error));
  }
}

/**
 * A typed mission's folders at its go-ahead, for its slug: its reports folder, and its scratch folder, made now (it
 * throws, with why, when Rust refuses it). Undefined on Generic, a type deleted or not read, or a type with neither.
 */
export async function missionFolders(fleetId: string, project: string, slug: string): Promise<MissionFolders | undefined> {
  const read = await fleetTypeOf(fleetId);
  if (read.kind !== "type") return undefined;
  const { type } = read;
  const reports = type.reportsFolder ? reportsFolderFor(type.reportsFolder, slug) : "";
  let scratch: string | null = null;
  if (type.scratchFolder) {
    try {
      scratch = await fleetScratchFolder({ project, projectId: read.projectId, template: type.scratchFolder, mission: slug, create: true });
    } catch (error) {
      throw new Error(t().scratchRefused(type.name, errorText(error)));
    }
  }
  return reports || scratch ? { ...(reports ? { reports } : {}), ...(scratch ? { scratch } : {}) } : undefined;
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * Whether shared roles' agents share a worktree. TODO(card 7, shared isolation): false until card 7 gives a shared
 * role's agents of a phase one worktree; meanwhile each runs in its own and commits, as an "own" role's, its brief
 * says so (`sharesWorktree`), and the block overrules a playbook that says otherwise (`block.sharedForNow`).
 */
const SHARED_WORKTREES = false;

/** Who reads the block: the Fleet plans by it, the Manager runs the team by it. */
export type BlockReader = "fleet" | "manager";

/** A role's preset as the roster block names it. */
function presetWord(role: FleetRole, presets: ReadonlyMap<string, PlanPreset>, agent: AgentId): string {
  const b = t().block;
  if (agent !== "claude") return b.presetCodex;
  if (!role.presetId) return b.presetNone;
  return presets.get(role.presetId)?.name ?? b.presetGone;
}

function rosterLine(role: FleetRole, presets: ReadonlyMap<string, PlanPreset>, agent: AgentId): string {
  const b = t().block;
  return b.role(
    role.name,
    oneLine(role.description),
    presetWord(role, presets, agent),
    role.level ? outLevel(role.level) : null,
    role.maxAtOnce,
    role.isolation === "shared",
  );
}

/**
 * The folders lines of the block: resolved for the mission once it has them (its go-ahead), else as the type writes
 * them, `{mission}` explained and `{tmp}` resolved (or why the scratch folder will be refused).
 */
async function folderLines(fleetId: string, read: Extract<FleetTypeRead, { kind: "type" }>, mission: Mission | undefined, agent: AgentId): Promise<string[]> {
  const b = t().block;
  const { type } = read;
  const lines: string[] = [];
  const resolved = mission?.state !== "redaction" && mission?.state !== "plan" ? mission?.folders : undefined;
  if (type.reportsFolder) lines.push(resolved?.reports ? b.reports(resolved.reports) : b.reportsLater(type.reportsFolder));
  if (type.scratchFolder) {
    const codex = agent === "claude" ? "" : ` ${b.scratchCodex}`;
    if (resolved?.scratch) lines.push(b.scratch(resolved.scratch) + codex);
    else {
      try {
        const shown = await fleetScratchFolder({ project: projectFolder(fleetId), projectId: read.projectId, template: type.scratchFolder, create: false });
        lines.push(b.scratchLater(shown ?? type.scratchFolder) + codex);
      } catch (error) {
        lines.push(b.scratchRefused(type.scratchFolder, errorText(error)));
      }
    }
  }
  return lines;
}

/**
 * The block a typed fleet's Fleet and Manager read after their role prompt (`--append-system-prompt-file`, Codex's
 * profile): the type's name and description, its playbook, its roster, its phases, its switches, its Max active agents
 * and its folders. One line for a type deleted since the fleet was made (it runs as Generic) or not read; undefined on
 * Generic, whose prompt stays as it was. Built at each launch: a type edited since applies at the next one.
 */
export async function fleetTypeBlock(fleetId: string, reader: BlockReader, agent: AgentId): Promise<string | undefined> {
  const read = await fleetTypeOf(fleetId);
  const b = t().block;
  if (read.kind === "generic") return undefined;
  if (read.kind === "deleted") return b.deleted;
  if (read.kind === "unread") return b.unread;
  const { type } = read;
  const presets = await rolePresets(fleetId, type).catch(() => new Map<string, PlanPreset>());
  const mission = missionOf(nodesStore.getState().nodes[fleetId]);
  const parts: string[] = [b.header(type.name, oneLine(type.description), reader)];
  if (type.playbook.trim()) parts.push(`${b.playbook}\n${type.playbook.trim()}`);
  // Until shared worktrees exist (card 7), what a playbook says of a shared role never committing is overruled: each
  // agent commits on its own branch, or its work would be merged empty.
  const sharedNow = !SHARED_WORKTREES && type.roles.some((role) => role.isolation === "shared") ? [b.sharedForNow] : [];
  if (type.roles.length > 0) parts.push([reader === "fleet" ? b.rosterFleet : b.rosterManager, ...type.roles.map((role) => rosterLine(role, presets, agent)), ...sharedNow].join("\n"));
  else if (reader === "fleet") parts.push(b.rosterEmpty);
  if (type.phases.length > 0) parts.push([b.phases, ...type.phases.map((phase, i) => b.phase(i + 1, phase.title, oneLine(phase.goal), phase.roles, oneLine(phase.gate)))].join("\n"));
  const settings = [b.budgets[type.switches.budgets], b.approval[type.switches.planApproval], ...(type.maxActive !== null ? [b.maxActive(Math.min(type.maxActive, MAX_AGENTS))] : [])];
  parts.push([...settings, ...(await folderLines(fleetId, read, mission, agent))].join("\n"));
  return parts.join("\n\n");
}

/** Whether a role's agents share a worktree, and so write without committing (`SHARED_WORKTREES`). */
export const sharesWorktree = (role: PlanRole | undefined) => SHARED_WORKTREES && role?.shared === true;

/**
 * What an agent of a typed mission is told beyond its sub-task (`subTaskText`'s `typed`): its role and what it does,
 * where it commits its report, the scratch folder and its commit rule. "" on Generic, whose brief stays as it was, and
 * on a type deleted or not read.
 */
export function typedBriefNote(read: FleetTypeRead, mission: Mission, task: Pick<SubTask, "role">, agent: AgentId): string {
  if (read.kind !== "type") return "";
  const b = t().brief;
  const role = task.role;
  const described = role ? read.type.roles.find((r) => sameName(r.name, role.name)) : undefined;
  const folders = mission.folders;
  return [
    ...(role ? [b.role(role.name, oneLine(described?.description ?? ""))] : []),
    ...(folders?.reports ? [b.reports(folders.reports)] : []),
    ...(folders?.scratch ? [b.scratch(folders.scratch) + (agent === "claude" ? "" : ` ${b.scratchCodex}`)] : []),
    sharesWorktree(role) ? b.commitShared : b.commitOwn,
  ].join(" ");
}
