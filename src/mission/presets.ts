import { AGENTS } from "@/agents/catalog";
import { projectOfNode, projectOfWorkspace } from "@/agentPresets/launch";
import { presetNamed, presetsOfRepo, presetsUnread } from "@/agentPresets/repo";
import { agentPresetsStore, findLoadedPreset } from "@/agentPresets/store";
import { messages } from "@/i18n";
import type { CopySelection } from "@/ipc/mission";
import { agentMessages } from "@/mcp/messages";
import { nodesStore } from "@/store/nodes";
import { presetGiven, type PlanPreset, type PresetLookup, type SubTask } from "./mission";
import { teamAgent } from "./teamModel";

/**
 * A Fleet's plan names an agent preset per sub-task (docs/design/fleets.md, "How it applies"): the new agent made for
 * it starts from that preset's kit, as spawn_agent(preset) opens a sub-agent, and the Fleet's Edit-panel offs give way
 * to it. Read here, apart from `./launch`: the repo's presets a plan's names are read against (`planPresets`), the
 * preset a new agent of the team starts from (`teamPreset`), and how the plan's readers name one (`presetLabel`).
 * Presets are Claude's only: a Codex team takes none.
 */

const t = () => messages(agentMessages);

/**
 * The repo's presets, for the tasks of a call (`propose_plan`'s sub-tasks, `add_tasks`' tasks) that name one; nothing
 * is read, and undefined, when none does. A team on another CLI than Claude is told why it takes none.
 */
export async function planPresets(fleetId: string, items: unknown): Promise<PresetLookup | undefined> {
  const named = Array.isArray(items) && items.some((item) => typeof item === "object" && item !== null && presetGiven(item as Record<string, unknown>));
  if (!named) return undefined;
  const agent = teamAgent(fleetId);
  if (agent !== "claude") return { names: [], find: () => undefined, cli: AGENTS[agent].label };
  const repo = await presetsOfRepo(fleetId);
  const presets = repo?.presets ?? [];
  const find = (name: string): PlanPreset | undefined => {
    const preset = presetNamed(presets, name);
    return preset ? { id: preset.id, name: preset.name } : undefined;
  };
  return { names: presets.map((p) => p.name), find, ...(!repo && (await presetsUnread(fleetId)) ? { unread: true } : {}) };
}

/** What a new agent of the team takes of its task's preset, read when it is made (`teamPreset`). */
export interface TeamPreset {
  /** The preset its terminal names (`TerminalPayload.presetId`): its launch applies the kit (`launchPresetOf`). */
  presetId?: string;
  /** The preset's own model, when it sets one: it wins over the level's, as for spawn_agent(preset). */
  model?: string;
  /** The preset was deleted since the plan: the agent starts without it, and its runner hears so (`presetGone`). */
  gone?: PlanPreset;
  /**
   * The skills and subagents the preset turns on, the only project files of `.claude` its agent's worktree takes
   * (`copyArgs`). Only when the preset was read: one gone, one unread, or none has the worktree take all of them.
   */
  copy?: CopySelection;
}

/** The last argument of `missionAddAgent` for an agent started from `preset`: its skills and subagents, or none to take all. */
export const copyArgs = (preset: TeamPreset): [CopySelection] | [] => (preset.copy ? [preset.copy] : []);

/**
 * The preset a new agent made for `task` starts from, read now: a preset deleted since the plan is `gone`, and the
 * agent starts without it, as before presets. Presets that cannot be read leave its id on the terminal: unknown, not
 * gone, its launch reads them again and says why it cannot (`launchPresetOf`). A preset read also says which skills and
 * subagents its agent's worktree takes (`copy`); one gone or unread, all of them. Nothing for a task without one, read
 * without a wait: the queue holds its seats before its first.
 */
export async function teamPreset(fleetId: string, task: Pick<SubTask, "preset">): Promise<TeamPreset> {
  const planned = task.preset;
  if (!planned || teamAgent(fleetId) !== "claude") return {};
  try {
    const projectId = await projectOfNode(fleetId);
    if (projectId) await agentPresetsStore.getState().load(projectId);
    const state = agentPresetsStore.getState();
    if (!projectId || state.status[projectId] !== "ready") return { presetId: planned.id };
    const preset = state.get(projectId, planned.id);
    return preset ? { presetId: preset.id, ...(preset.model ? { model: preset.model } : {}), copy: { skills: [...preset.skills], agents: [...preset.subagents] } } : { gone: planned };
  } catch {
    return { presetId: planned.id };
  }
}

/** The line its runner hears of an agent whose task's preset was deleted since the plan: it started without it. */
export const presetGone = (agent: string, task: string, gone: PlanPreset) => t().lines.presetGone(agent, task, gone.name);

/**
 * A task's preset as far as the app knows it now: its name now (renamed since the plan, its new one), or the one it was
 * planned with, deleted once its repo's presets, read, lack it (or the app saw it deleted). Never deleted before the
 * repo's presets are read. `presetLabel` and the mission panel read it.
 */
export function presetState(fleetId: string, planned: PlanPreset): { name: string; deleted: boolean } {
  const projectId = projectOfWorkspace(nodesStore.getState().nodes[fleetId]?.workspaceId ?? null);
  const state = agentPresetsStore.getState();
  const read = projectId !== null && state.status[projectId] === "ready";
  const now = read ? state.get(projectId, planned.id) : findLoadedPreset(planned.id);
  if (now) return { name: now.name, deleted: false };
  return { name: planned.name, deleted: read || state.deleted[planned.id] === true };
}

/** A task's preset as `mission` and `queue` name it (`presetState`): marked deleted once its repo's presets lack it. */
export function presetLabel(fleetId: string, planned: PlanPreset): string {
  const { name, deleted } = presetState(fleetId, planned);
  return deleted ? t().answers.presetDeleted(name) : name;
}

/** The model a task's preset sets, as far as the app knows it now: what its new agent will run on, over its level's. */
export const presetModelOf = (planned: PlanPreset | undefined): string | undefined => (planned ? findLoadedPreset(planned.id)?.model || undefined : undefined);
