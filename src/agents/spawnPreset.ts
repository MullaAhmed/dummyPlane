import { agentPresetsStore, projectOfNode, type AgentPreset } from "@/agentPresets";
import { messages } from "@/i18n";
import { EXTRA_KINDS } from "@/ipc/subagentExtras";
import { agentMessages } from "@/mcp/messages";
import { nodesStore } from "@/store/nodes";
import { AGENTS } from "./catalog";
import { childAgentOf, EXTRA_ARGS, spawnerOf, type SpawnArgs } from "./spawn";

/**
 * spawn_agent's `preset` (docs/design/agent-presets.md, "Sub-agents"): a sub-agent opens from one of its repo's agent
 * presets instead of the three lists a spawner picks. The repo is the spawner's project, a mission's worktrees
 * included. Presets add a shortcut: whenever none applies, today's way stands unchanged.
 */

const t = () => messages(agentMessages).spawn;

/** A repo's presets, read for one spawner: only a repo that has some, never an empty one. */
export interface RepoPresets {
  presets: AgentPreset[];
  /** The preset a sub-agent gets when its spawner gives neither lists nor preset. */
  subagentDefault?: AgentPreset;
}

/** What the table decides for one call. */
export interface PresetChoice {
  /** The preset the sub-agent starts from; none: the lists, or the refusal. */
  preset?: AgentPreset;
  /** The Sub-agent default, given for want of a preset and of lists. */
  fromDefault?: true;
  /** The repo's presets, for what is said of them (a manager's brief). */
  repo?: RepoPresets;
  /** Refused: the text, nothing opens. */
  refusal?: string;
}

/**
 * The presets of `nodeId`'s project, read now (a preset made a minute ago counts), or undefined when it has none or they
 * could not be read: it then spawns, and is described, as it was before presets.
 */
export async function repoPresetsOf(nodeId: string): Promise<RepoPresets | undefined> {
  try {
    const projectId = await projectOfNode(nodeId);
    if (!projectId) return undefined;
    await agentPresetsStore.getState().load(projectId);
    const state = agentPresetsStore.getState();
    if (state.status[projectId] !== "ready") return undefined;
    const presets = state.list(projectId);
    if (presets.length === 0) return undefined;
    const defaultId = state.byProject[projectId]?.subagentDefaultId;
    return { presets, subagentDefault: defaultId ? state.get(projectId, defaultId) : undefined };
  } catch {
    return undefined;
  }
}

/** Whether the sub-agents of `nodeId` run Claude, the only CLI with presets in the first version. */
function claudeChild(nodeId: string): { claude: boolean; cli: string } | undefined {
  const parent = spawnerOf(nodesStore.getState().nodes[nodeId], nodeId);
  if (!parent) return undefined;
  const agent = childAgentOf(parent);
  return { claude: agent === "claude", cli: AGENTS[agent].label };
}

/**
 * The presets spawn_agent's tools list for `nodeId`, as the router reads them at `tools/list`: its repo's, when its
 * sub-agents run Claude and the repo has some.
 */
export async function listedPresetsOf(nodeId: string): Promise<RepoPresets | undefined> {
  if (!claudeChild(nodeId)?.claude) return undefined;
  return repoPresetsOf(nodeId);
}

/** An argument given: left out, null and an empty text are none. */
const given = (value: unknown) => value !== undefined && value !== null && value !== "";

/**
 * The table of a spawn_agent call, which the tool's handler reads before anything opens:
 *
 * - `preset` names one of the repo's presets: that preset; the lists as well are refused.
 * - `preset` names none of them: refused, naming the repo's presets and saying to use the lists.
 * - the three lists, no `preset`: today's way (the call's own check, `missingExtras`, still holds).
 * - neither, and the repo has a Sub-agent default: that preset.
 * - neither, and none: nothing chosen, and the lists are required as before.
 *
 * A manager (`role`) keeps its own setup: it takes no preset and never the Sub-agent default.
 */
export async function choosePreset(parentId: string, args: SpawnArgs): Promise<PresetChoice> {
  const wanted = args.preset;
  const named = given(wanted);
  if (named && typeof wanted !== "string") return { refusal: t().presetShape };
  const name = typeof wanted === "string" ? wanted.trim() : "";
  const manager = args.role === "manager";
  const lists = givenLists(args);
  if (manager) return named ? { refusal: t().presetManager } : { repo: await repoPresetsOf(parentId) };
  const child = claudeChild(parentId);
  // A parent that is gone, or whose sub-agents are not Claude's: the call itself says it, or the lists stand.
  if (!child) return named ? { refusal: t().gone } : {};
  if (!child.claude) return named ? { refusal: t().presetCli(child.cli) } : {};
  // The lists given and no preset named: today's way, the repo's presets not even read.
  if (!named && lists.length > 0) return {};
  const repo = await repoPresetsOf(parentId);
  if (!named) return repo?.subagentDefault ? { repo, preset: repo.subagentDefault, fromDefault: true } : { repo };
  if (!repo) return { refusal: await unreadOrNone(parentId, name) };
  const preset = repo.presets.find((p) => p.name.trim().toLowerCase() === name.toLowerCase());
  if (!preset) return { repo, refusal: t().presetUnknown(name, repo.presets.map((p) => p.name)) };
  if (lists.length) return { repo, refusal: t().presetWithLists(preset.name, lists) };
  return { repo, preset };
}

/** The lists of the call, by their argument's name: `[]` is a list given, a missing or null one is none (`missingExtras`' reading). */
const givenLists = (args: SpawnArgs): string[] => EXTRA_KINDS.map((kind) => EXTRA_ARGS[kind]).filter((arg) => args[arg] !== undefined && args[arg] !== null);

/** Why a named preset has no repo to be found in: its presets could not be read, or the repo has none. */
async function unreadOrNone(parentId: string, name: string): Promise<string> {
  try {
    const projectId = await projectOfNode(parentId);
    const state = agentPresetsStore.getState();
    if (projectId && state.status[projectId] === "error") return t().presetUnread;
  } catch {
    return t().presetUnread;
  }
  return t().presetUnknown(name, []);
}

/** The most presets one description lists: the rest are named by their count. */
const MAX_LISTED = 25;

/** Text from disk or from the user on one line, cut: a name or an instruction lands in a tool's description. */
const flat = (text: string, max: number) => {
  const line = text.replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").replace(/\s+/g, " ").trim();
  return line.length > max ? `${line.slice(0, max - 1).trimEnd()}…` : line;
};

/** What a preset brings, as counts of what it turns on: its servers include the ones it carries. */
function kitOf(preset: AgentPreset): string {
  const parts = [
    ["skills", preset.skills.length],
    ["plugins", preset.plugins.length],
    ["MCP servers", preset.mcpServers.length + preset.carriedMcpServers.length],
    ["subagents", preset.subagents.length],
  ].filter(([, n]) => (n as number) > 0);
  return parts.length ? parts.map(([kind, n]) => `${kind} ${n}`).join(", ") : "no skills, plugins or MCP servers";
}

/** One preset in spawn_agent's description: name, whether it is the Sub-agent default, its model, its kit, what it is for. */
export function presetLine(preset: AgentPreset, isDefault: boolean): string {
  const first = flat(preset.instructions.split(/\r?\n/).find((line) => line.trim()) ?? "", 100);
  return `- ${flat(preset.name, 60)}${isDefault ? " [Sub-agent default]" : ""} (${preset.model ? flat(preset.model, 60) : "router"}; ${kitOf(preset)})${first ? `: ${first}` : ""}`;
}

/** The lines of a repo's presets, the Sub-agent default marked; the rest past `MAX_LISTED` by their count. */
export function presetLines(repo: RepoPresets): string[] {
  const lines = repo.presets.slice(0, MAX_LISTED).map((preset) => presetLine(preset, preset.id === repo.subagentDefault?.id));
  const more = repo.presets.length - MAX_LISTED;
  return more > 0 ? [...lines, `- … and ${more} more`] : lines;
}
