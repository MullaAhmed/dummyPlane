import { presetApplies } from "@/agentPresets/fingerprint";
import { launchPresetOf, projectOfWorkspace } from "@/agentPresets/launch";
import { framesFromScene, groupOf, isGroup, type SceneGroup } from "@/canvas/groups";
import { signalWire } from "@/canvas/wireActivity";
import { messages } from "@/i18n";
import { editMessages } from "@/mcp/editMessages";
import { profileNamed } from "@/accounts/store";
import { cardAdHocAgent } from "@/kanban/adHocCards";
import { cardToCarry, takeCard } from "@/kanban/carriedCards";
import { readExtensionChoice, type ExtensionChoice } from "@/ipc/claudeExtensions";
import { AppError } from "@/ipc/invoke";
import { ptyWrite, type AgentId, type Permission } from "@/ipc/pty";
import { ptySendLine } from "@/agents/appLine";
import { checkSubagentExtras, EXTRA_KINDS, readSubagentExtras, subagentExtras, type ExtraItem, type ExtraKind, type SubagentExtras } from "@/ipc/subagentExtras";
import { agentMessages } from "@/mcp/messages";
import { outLevel } from "@/mcp/protocol";
import { duplicateWork } from "@/mission/activeWork";
import { ceilingOf } from "@/engine/chatMode";
import { accountsKnown, launchesChat, launchModel, MODE_OF_PERMISSION } from "@/engine/launchChat";
import { chatChild, deliverChat, holdUnderChat, mostAcross, mostUnderChat } from "@/engine/together/spawnChat";
import { notify } from "@/mission/events";
import { oneLine } from "@/mission/mission";
import { missionFolder } from "@/mission/folder";
import { memberOf } from "@/mission/store";
import { whenReady } from "@/mission/ready";
import { MODEL_ID, modelLabel, readLevel } from "@/mission/router";
import { modelProxyStore, servesTool } from "@/modelProxy/store";
import { newTerminalPayload } from "@/nodes/terminal/launch";
import { freshText, quietFor } from "@/nodes/terminal/registry";
import { cutWhole } from "@/lib/cut";
import { MAX_STORED_TASK, type ChatMode, type TerminalPayload } from "@/nodes/types";
import { isManagerNode, nodeNameOf, nodesStore, terminalOf, type NodeRecord } from "@/store/nodes";
import { isRunning } from "@/store/terminalStatus";
import { quietly } from "./arrivals";
import { agentsStore, isAvailable, loadedAgents } from "./agentsStore";
import { can, isTeamAgent } from "./capabilities";
import { AGENTS, defaultAgent } from "./catalog";
import { geminiExtensionStore } from "./geminiExtension";
import { carriedStep, markParentStep } from "./carriedSteps";
import { holdFor } from "./dialogs";
import { NODE_GAP, overlap } from "./groupLayout";
import { agentsMessages } from "./messages";
import { nameForNewAgent, pantheonForNewGroup } from "./naming";
import { sceneAccess } from "./sceneAccess";
import { adHocLimit, costlyModel, fullCap, whoWaits } from "./seats";
import { fullRect } from "./selectionGroup";
import { COSTLY_LEVELS, fellText, ladderText, levelsAcross, listedIn, readWorkKind, routineLevel, spawnModel, unroutedText, warmRoute, type SpawnModel } from "./spawnModel";
import { MAX_SPAWN_DEPTH, markLaunching, spawnDepth } from "./spawnFamily";
import { groupItemAnchors } from "./attachments";
import { missionBlockOf } from "./missionLayout";
import { draggedNow, withFamilyGroup, type FamilyOptions } from "./spawnGroup";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { PresetChoice } from "./spawnPreset";
import { reflowSpawnTree, spawnedBy, spawnLayoutOf } from "./spawnTree";
import { noteSpawned } from "@/suggestions/watch";
import { clip, taskSummary } from "./taskSummary";
import { addTerminal, placeTerminal, type PlaceTerminal } from "./terminals";
import { inFamilyGroup, withChildInFamily } from "./families";
import { laneCovers } from "./laneCover";
import { withBoardLink, withWire } from "./wires";

/**
 * spawn_agent: an agent, or a Fleet, delegates a task to a sub-agent that
 * opens as a real terminal beside it, in its folder, the user free to type into
 * it like into any other (Claude's built-in sub-agents run inside their parent
 * and cannot be). The sub-agent's report is typed back into its parent.
 */

/** A title longer than this is cut: spawn_agent's, and message_agent's for new work (`@/mcp/linkTools`). */
export const MAX_TITLE = 60;

const t = () => messages(agentMessages).spawn;

export interface SpawnArgs {
  task?: unknown;
  title?: unknown;
  model?: unknown;
  /** The task's difficulty, as `@/mcp/protocol` hands it (`faible`…): under a model router, it picks the model. */
  niveau?: unknown;
  /**
   * The skills, MCP servers and plugins the sub-agent gets (`@/ipc/subagentExtras`): each a list of names, `[]` for none.
   * The tool's handler refuses a call that leaves one out (`REQUIRED_EXTRA_KINDS`); `spawnAgent` itself still reads a
   * kind left out as its CLI's defaults.
   */
  skills?: unknown;
  mcp_servers?: unknown;
  plugins?: unknown;
  /** `manager`: the sub-agent runs its task with sub-agents of its own (`coordinator`); left out, it does the work. */
  role?: unknown;
  /** What the work is (`./spawnModel` WorkKind): `write` and `verify`, routine, open at medium at most; `plan`, or none, at the level given. */
  kind?: unknown;
  /** The title of one of the spawner's own steps that this sub-agent carries: it follows the sub-agent's report (`./carriedSteps`). */
  step?: unknown;
  /** A card of a board wired to the spawner that the sub-agent carries: the card follows it (`@/kanban/carriedCards`). */
  card?: unknown;
  /**
   * The name of one of the repo's agent presets. Read by the tool's handler (`choosePreset`), which hands the preset it
   * chose to `spawnAgent`: nothing here opens a sub-agent from the name alone.
   */
  preset?: unknown;
}

/** What spawn_agent answers: a text for the agent, an error when it refused. */
export interface SpawnResult {
  text: string;
  error?: boolean;
}

/** Calls run one at a time: two spawns of one turn would read the same names, spots and count. */
let chain: Promise<unknown> = Promise.resolve();

/**
 * spawn_agent of `parentId`'s agent. `chosen`: the preset the call's table gave it (`./spawnPreset` choosePreset), which
 * stands in for the three lists.
 */
export function spawnAgent(parentId: string, args: SpawnArgs, chosen?: PresetChoice): Promise<SpawnResult> {
  const arrived = Date.now();
  const run = chain.then(() => spawnNow(parentId, args, arrived, chosen));
  chain = run.catch(() => undefined);
  return run;
}

const refuse = (text: string): SpawnResult => ({ text, error: true });

/**
 * The title of the sub-agent's terminal, the line under its name and its Claude
 * session's name: the one given, else its task said in a line (taskSummary),
 * not the raw start of a brief.
 */
/**
 * Whether the sub-agent `childId` must stay where its placement put it: the tree's flowchart sets a first child right
 * of its parent, and with the Agents panel in the lane that may be under it (sub-agents-and-outputs
 * 09-11: Flash beside Batman, under the panel), while its placement kept it clear (laneCovers, freeCellClear). It is
 * then pinned there, as a node moved by hand: later layouts leave it, and lay out its own children from it. Not when
 * the lane is free, nor when its placement could not keep it clear either: the layout decides then, as before. Nor in
 * its family's group (./familyLayout.ts): one kept apart there broke the one column that says who belongs to whom, and
 * its arrival notice shows it wherever it opened.
 */
function keptOffLane(workspaceId: string, childId: string): boolean {
  const covers = laneCovers(workspaceId);
  const elements = sceneAccess(workspaceId)?.elements();
  const placed = elements?.find((e) => e.id === childId && !e.isDeleted);
  if (covers.length === 0 || !elements || !placed || inFamilyGroup(elements, childId)) return false;
  const underLane = (e: { x: number; y: number; width: number; height: number }) => covers.some((cover) => overlap(e, cover) > 0);
  if (underLane(placed)) return false;
  const laid = spawnLayoutOf(elements, childId)?.find((e) => e.id === childId);
  return laid !== undefined && underLane(laid);
}

function titleOf(title: unknown, task: string): string {
  const given = typeof title === "string" ? oneLine(title) : "";
  return clip(given || taskSummary(task) || oneLine(task), MAX_TITLE);
}

/**
 * What a sub-agent takes after: an agent's own terminal; for a Fleet, its
 * session on the Fleet's workspace folder, with what a team agent of its
 * mission gets unasked: the night's permission while one is set (none by day,
 * nor once the mission is finished: the user's usual prompts). Never the
 * manager's rails: the child gets no role, no Linear and the user's servers,
 * so it edits and runs commands like any agent.
 */
export function spawnerOf(record: NodeRecord | undefined, nodeId: string): TerminalPayload | undefined {
  if (record?.kind === "terminal") return record.payload;
  if (record?.kind !== "fleet" || !record.payload.session) return undefined;
  const { session, mission, name } = record.payload;
  const permission = mission && mission.state !== "terminee" ? mission.permission : undefined;
  // A typed mission's scratch folder, from its go-ahead: the Fleet's sub-agents may read and write it too (`--add-dir`).
  const scratch = mission && mission.state !== "redaction" && mission.state !== "plan" ? mission.folders?.scratch : undefined;
  return { ...session, name, cwd: missionFolder(nodeId) || session.cwd, permission, ...(scratch ? { addDirs: [scratch] } : {}) };
}

/**
 * Whether a sub-agent can run on `agent`: it is a team agent in the capability table (dummyPlane's tools, a role, a
 * permission, a prompt it can tell is up). Gemini's tools come with its extension: one chosen as a stand-in (`standIn`)
 * must have it linked already, whereas a Gemini parent that asks for a sub-agent has shown it has.
 */
const runsSubAgents = (agent: AgentId, standIn: boolean) => isTeamAgent(agent) && (!standIn || agent !== "gemini" || geminiExtensionStore.getState().linked === true);

/**
 * The CLI a sub-agent of `parent` runs: its parent's when that one can run sub-agents, else the Default agent when it can,
 * else a refusal that names both.
 */
export function childAgentFor(parent: TerminalPayload): { agent: AgentId } | { refusal: string } {
  if (runsSubAgents(parent.agent, false)) return { agent: parent.agent };
  const standIn = defaultAgent(agentsStore.getState().agents);
  if (runsSubAgents(standIn, true)) return { agent: standIn };
  return { refusal: t().noChildCli(AGENTS[parent.agent].label, AGENTS[standIn].label) };
}

/** `childAgentFor`'s CLI, for the places after the spawn was allowed: Claude when none can (spawn_agent refused it before). */
export const childAgentOf = (parent: TerminalPayload): AgentId => {
  const child = childAgentFor(parent);
  return "agent" in child ? child.agent : "claude";
};

/**
 * The sub-agent's terminal: its parent's folder, shell, account, skills and plugins (its Edit panel's choice, and the
 * kinds its own spawner picked for it) and mission permissions, its own conversation. `permission`: what the parent runs
 * under (`effectivePermission`), which its raw field is not when its preset sets it. `agent`: the CLI it runs, its
 * parent's sub-agents' unless a level sent it to another (`./spawnModel`): what is Claude's (its account, the Edit
 * panel's switches, the mission's folders) or the parent's own CLI's (its picks) is not carried to another CLI.
 */
export function childPayload(parent: TerminalPayload, parentId: string, name: string, title: string, model?: string, task?: string, permission?: Permission, agent: AgentId = childAgentOf(parent)): TerminalPayload {
  const payload = newTerminalPayload({ title, cwd: parent.cwd, agent, command: "", shell: parent.shell, accountId: parent.accountId }, name);
  if (model) payload.model = model;
  // What the parent turned off (skills, plugins, MCP servers, subagents) stays off for what it delegates, as at its own launch.
  const extensions = agent === "claude" ? readExtensionChoice(parent.extensions) : undefined;
  if (extensions) payload.extensions = extensions;
  // So does what its own spawner picked for it, kind by kind, on the same CLI: a kind its spawn_agent names replaces it (`withExtras`).
  const extras = agent === parent.agent && can(agent, "extras") ? readSubagentExtras(parent.extras) : undefined;
  if (extras) payload.extras = extras;
  // An unattended mission agent's rules (no git push…) bind what it delegates too: what the parent runs under, its preset's
  // permission included, not only the field its own terminal holds.
  const inherited = permission ?? parent.permission;
  if (inherited) payload.permission = inherited;
  // And the folders its mission granted it (a typed mission's scratch folder): what it delegates works there too.
  if (agent === "claude" && parent.addDirs?.length) payload.addDirs = [...parent.addDirs];
  payload.spawnedBy = parentId;
  if (task) payload.task = cutWhole(task, MAX_STORED_TASK);
  return payload;
}

/**
 * What `parent` runs under, as its launch reads it (`effectiveLaunch`): its own permission, else its preset's. A sub-agent
 * inherits this, not the raw field: a parent that launched from a preset holds none of its own, and its sub-agents would
 * start asking where it works, a mission's night rules (no git push) lost on the way. A preset gone, or presets that
 * cannot be read, leave the raw field: the call goes on, the parent's own permission as before presets.
 */
export async function effectivePermission(parentId: string, parent: TerminalPayload): Promise<Permission | undefined> {
  if (parent.permission || !presetApplies(parent)) return parent.permission;
  try {
    return (await launchPresetOf(parentId, parent)).preset?.permission ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * How long a call waits for Rust's listings of what a CLI has installed: the router gives up on a tool call after
 * 30 s, and a Codex that is cold takes about a minute. Past it the call is refused, nothing opened, while Rust goes
 * on reading and keeps what it reads (`extras::LISTING_WARM`): the same call made again is answered at once, and a
 * pick can never open a sub-agent after its caller was told it had not.
 */
export const EXTRAS_BUDGET_MS = 20_000;

/**
 * How long after it arrived a spawn_agent call may still open its sub-agent: the router answers "not responding" 30 s
 * after a call came in, and the calls are queued one at a time, so a call can wait behind slow checks. Past it, the call
 * opens nothing: its caller has been told it did not, and would ask again.
 */
export const CALL_DEADLINE_MS = 25_000;

const LATE = Symbol("late");

/** `work`'s answer, or LATE when it has not come within `ms`; a failure of it after that is nobody's. */
async function inTime<T>(work: Promise<T>, ms = EXTRAS_BUDGET_MS): Promise<T | typeof LATE> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<typeof LATE>((resolve) => {
    timer = setTimeout(() => resolve(LATE), Math.max(0, Math.min(ms, EXTRAS_BUDGET_MS)));
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

/** spawn_agent's argument for each kind of a pick. */
export const EXTRA_ARGS: Record<ExtraKind, keyof SpawnArgs> = { skills: "skills", mcpServers: "mcp_servers", plugins: "plugins" };

/**
 * The kinds a spawn_agent call must pick (`[]` for none): a kind left out would be its CLI's defaults, i.e. every skill,
 * plugin and server it loads. All three, so the spawner chooses what each sub-agent needs. The tool's schema lists them
 * as required (`@/mcp/agentTools`) and its handler refuses a call without them (`missingExtras`); nothing else that
 * starts an agent goes through that call (a mission's team, hand_off, the interface's own spawns).
 */
export const REQUIRED_EXTRA_KINDS: readonly ExtraKind[] = ["skills", "mcpServers", "plugins"];

/**
 * The refusal of a spawn_agent call that leaves out a kind it must pick (a missing or null argument), or undefined when
 * every required kind is there. Nothing is read or opened: it is the call's own shape, checked first.
 */
export function missingExtras(args: SpawnArgs): string | undefined {
  const names = REQUIRED_EXTRA_KINDS.map((kind) => EXTRA_ARGS[kind]).filter((arg) => args[arg] === undefined || args[arg] === null);
  return names.length ? t().extrasRequired(names) : undefined;
}

/** The kinds spawn_agent picks, as named (null is left out, as for the model), or the argument that is no list of names. */
function askedExtras(args: SpawnArgs): SubagentExtras | { bad: string } {
  const asked: SubagentExtras = {};
  for (const kind of EXTRA_KINDS) {
    const raw = args[EXTRA_ARGS[kind]];
    if (raw === undefined || raw === null) continue;
    if (!Array.isArray(raw) || !raw.every((name) => typeof name === "string")) return { bad: EXTRA_ARGS[kind] };
    asked[kind] = raw as string[];
  }
  return asked;
}

/** The Edit panel's switches of each kind (`ExtensionChoice`), which a pick of that kind replaces for the sub-agent. */
const CHOICE_OF: Record<ExtraKind, keyof ExtensionChoice> = { skills: "skillsOff", mcpServers: "mcpOff", plugins: "plugins" };

/** The profile folder a Claude sub-agent of `parent` starts with: its account's. */
const configDirOf = (parent: TerminalPayload, agent: AgentId) => (agent === "claude" ? profileNamed(parent.accountId)?.configDir : undefined);

/**
 * The kinds its spawner picked, checked by Rust against what the sub-agent's CLI loads in its folder before its
 * terminal opens (`check_subagent_extras`), each name as the CLI writes it; the refusal's text when the pick is
 * refused or could not be checked. Nothing to check when no kind is picked.
 */
async function checkedExtras(parent: TerminalPayload, asked: SubagentExtras, budget: number, agent: AgentId = childAgentOf(parent)): Promise<SubagentExtras | string> {
  const kinds = EXTRA_KINDS.filter((kind) => asked[kind] !== undefined);
  if (kinds.length === 0) return {};
  try {
    const checked = await inTime(checkSubagentExtras(agent, parent.cwd, configDirOf(parent, agent), asked), budget);
    if (checked === LATE) return t().extrasSlow(AGENTS[agent].label);
    return Object.fromEntries(kinds.map((kind) => [kind, checked[kind] ?? []])) as SubagentExtras;
  } catch (error) {
    if (error instanceof AppError && error.kind === "invalidInput") return t().extrasRefused(error.message);
    return t().extrasUnchecked(error instanceof Error ? error.message : String(error));
  }
}

/** A listed item a picked name stands for, as Rust matches it (`extras::check_listed`): the same name, else the one name equal to it, case aside. */
function itemNamed(items: readonly ExtraItem[], name: string): ExtraItem | undefined {
  const same = items.filter((item) => item.name.toLowerCase() === name.toLowerCase());
  return items.find((item) => item.name === name) ?? (same.length === 1 ? same[0] : undefined);
}

/**
 * The picks of a sub-agent a level sent to another CLI than the one its spawner picked them for (`installed_extras` lists
 * the spawner's sub-agents' CLI): each name that CLI has, and may be given, is kept under its own spelling; the others
 * are left out and named in the answer, rather than the call refused, since its spawner could not have known the level
 * goes there. A CLI that takes none from dummyPlane gets none: its picks are all left out, and it starts with its own.
 * Then Rust checks what is kept, as for any pick. The refusal's text when that CLI's list cannot be read in time.
 */
async function extrasAcross(parent: TerminalPayload, agent: AgentId, asked: SubagentExtras, level: string, budget: number): Promise<{ picked: SubagentExtras; note?: string } | string> {
  const kinds = EXTRA_KINDS.filter((kind) => asked[kind] !== undefined);
  const label = { skills: "skills", mcpServers: "MCP servers", plugins: "plugins" } as const;
  const named = kinds.filter((kind) => asked[kind]!.length > 0);
  if (!can(agent, "extras")) return { picked: {}, note: named.length ? t().extrasNoneThere(AGENTS[agent].label) : undefined };
  if (kinds.length === 0) return { picked: {} };
  let installed;
  try {
    const listed = await inTime(subagentExtras(agent, parent.cwd, configDirOf(parent, agent)), budget);
    if (listed === LATE) return t().extrasSlowAcross(AGENTS[agent].label, level);
    installed = listed;
  } catch (error) {
    return t().extrasUnchecked(error instanceof Error ? error.message : String(error));
  }
  const kept: SubagentExtras = {};
  const left: string[] = [];
  for (const kind of kinds) {
    const items = installed[kind] ?? [];
    const found = asked[kind]!.map((name) => ({ name, item: itemNamed(items, name) }));
    kept[kind] = found.filter(({ item }) => item && !item.locked).map(({ item }) => item!.name);
    const missing = found.filter(({ item }) => !item || item.locked).map(({ name }) => name);
    if (missing.length) left.push(t().extrasKind(label[kind], missing));
  }
  const checked = await checkedExtras(parent, kept, budget, agent);
  if (typeof checked === "string") return checked;
  return { picked: checked, note: left.length ? t().extrasLeft(AGENTS[agent].label, left) : undefined };
}

/**
 * Whether a sub-agent of `parentId` works for a mission: its spawn chain reaches a Fleet, a mission's Manager or a team
 * member. Such a one keeps its permission as a chat too: its kit refuses git push under it (`kitShapeOf`), and the
 * mission's end takes it back (`releaseSpawnedPermission`), as from a terminal.
 */
export function underMission(parentId: string): boolean {
  const nodes = nodesStore.getState().nodes;
  const seen = new Set<string>();
  for (let id: string | undefined = parentId; id && !seen.has(id); id = terminalOf(nodes[id])?.spawnedBy) {
    seen.add(id);
    const record = nodes[id];
    if (record?.kind === "fleet" || terminalOf(record)?.role || memberOf(id, { evenClosed: true, evenUnsent: true })) return true;
  }
  return false;
}

/**
 * The mode of a chat an agent on `agent` opens, from what that agent runs under (`permission`), never above auto. With no
 * permission, a Claude's is auto, as the person's chats start; another CLI's is its own settings', which nothing here
 * reads: the chat asks, so that it never does more unasked than the agent that opened it.
 */
export const modeUnder = (permission: Permission | undefined, agent: AgentId): ChatMode => (permission ? MODE_OF_PERMISSION[permission] : agent === "claude" ? "auto" : "asks");

/**
 * Whether a sub-agent a level sends to `agent` can run there: the CLI is installed, has dummyPlane's tools (`runsSubAgents`)
 * and, while the person's model proxy is on, is one it serves (another does not start).
 */
const canRunHere = (agent: AgentId) => isAvailable(agentsStore.getState().agents, agent) && runsSubAgents(agent, true) && servesTool(modelProxyStore.getState().proxy, agent) !== false;

/** The sub-agent's payload with the kinds picked: each replaces what it inherited of that kind, its parent's pick and Edit panel's switches. */
export function withExtras(payload: TerminalPayload, picked: SubagentExtras): TerminalPayload {
  const kinds = EXTRA_KINDS.filter((kind) => picked[kind] !== undefined);
  if (kinds.length === 0) return payload;
  const extras: SubagentExtras = { ...payload.extras };
  const choice: ExtensionChoice = { ...payload.extensions };
  for (const kind of kinds) {
    extras[kind] = picked[kind];
    delete choice[CHOICE_OF[kind]];
  }
  const next: TerminalPayload = { ...payload, extras };
  const left = readExtensionChoice(choice);
  if (left) next.extensions = left;
  else delete next.extensions;
  return next;
}

/** What the answer says the sub-agent gets of each kind picked (inherited kinds included). */
function extrasNote(extras: SubagentExtras | undefined): string | undefined {
  if (!extras) return undefined;
  const label = { skills: "skills", mcpServers: "MCP servers", plugins: "plugins" } as const;
  const kinds = EXTRA_KINDS.filter((kind) => extras[kind] !== undefined).map((kind) => t().extrasKind(label[kind], extras[kind]!));
  return kinds.length ? t().extrasPicked(kinds) : undefined;
}

/**
 * installed_extras: what a sub-agent of `parentId` could be given, as its CLI lists it in the parent's folder, one
 * line per item: whether it is on by default, why it cannot be picked, its description.
 */
export async function listExtras(parentId: string): Promise<SpawnResult> {
  const x = messages(agentMessages).extras;
  const parent = spawnerOf(nodesStore.getState().nodes[parentId], parentId);
  if (!parent) return refuse(t().gone);
  const agent = childAgentOf(parent);
  let installed;
  try {
    const listed = await inTime(subagentExtras(agent, parent.cwd, configDirOf(parent, agent)));
    if (listed === LATE) return refuse(x.slow(AGENTS[agent].label));
    installed = listed;
  } catch (error) {
    return refuse(x.unlisted(error instanceof Error ? error.message : String(error)));
  }
  // Names and descriptions come from disk: one line each, whatever they hold.
  const flat = (text: string) => text.replace(/[\u0000-\u001f\u007f-\u009f]+/g, " ").replace(/\s+/g, " ").trim();
  const line = (listedItem: ExtraItem) => {
    const item = { ...listedItem, name: flat(listedItem.name), description: listedItem.description && flat(listedItem.description), plugin: listedItem.plugin && flat(listedItem.plugin) };
    const marks = [
      !item.on && !item.locked && x.off,
      item.locked === "own" && x.own,
      item.locked === "plugin" && x.plugin(item.plugin),
      item.locked === "approval" && x.approval,
      item.locked === "name" && x.name,
    ].filter(Boolean);
    return `- ${item.name}${marks.length ? ` [${marks.join("; ")}]` : ""}${item.description ? `: ${item.description}` : ""}`;
  };
  const sections = EXTRA_KINDS.map((kind) => {
    const items = installed[kind] ?? [];
    return [`${x.kinds[kind]}:`, ...(items.length ? items.map(line) : [x.none])].join("\n");
  });
  // Levels the user sends to another agent: a pick made from this list is checked against that agent's there.
  const across = levelsAcross(parentId, agent, canRunHere);
  return { text: [x.head(AGENTS[agent].label, parent.cwd), ...sections, ...(across.length ? [x.across(across)] : [])].join("\n\n") };
}

/**
 * How a family's group is made (./spawnGroup.ts): named after the tree's root, its new agents named from `pantheon`, a
 * Fleet's mission left out, what the user drags in `workspaceId` left where it is.
 */
function familyOptions(workspaceId: string, pantheon: string): FamilyOptions {
  return {
    label: (rootId) => messages(agentsMessages).arrival.familyGroup(nodeNameOf(nodesStore.getState().nodes[rootId])),
    pantheon,
    isManager: isManagerNode,
    fullRect,
    itemAnchor: groupItemAnchors,
    missionOf: (elements, fleetId) => missionBlockOf(elements, fleetId, spawnedBy)?.ids,
    isDragged: draggedNow(workspaceId),
  };
}

/**
 * What the spawner hears about its sub-agent's model: the level that chose it, a model set aside, or a level that
 * chose nothing, why (the router off at its switch, above it or in Settings; no model for that level on the
 * sub-agent's CLI) and what it runs instead.
 */
function modelNote(parentId: string, child: AgentId, routed: SpawnModel): { why?: string; after?: string } {
  const byLevel = routed.level && (routed.defaulted ? t().byDefault : t().byLevel(outLevel(routed.level)));
  // Its level sent it to another agent than its spawner's: the brackets say whose choice that was.
  const why = byLevel && routed.agent !== child ? `${byLevel}, ${t().crossed(AGENTS[routed.agent].label)}` : byLevel;
  // Its level's rung was not taken: why, and what it runs instead.
  const fell = routed.fell && fellText(routed.fell, routed.fell.level, child, routed.model);
  if (routed.dropped) return { why, after: [t().modelDropped(routed.dropped), fell].filter(Boolean).join(" ") };
  if (fell) return { why, after: fell };
  if (!routed.unused) return { why };
  const { level, why: reason } = routed.unused;
  const runs = routed.model ? t().runsNamed : t().runsDefault(AGENTS[child].label);
  return { after: t().levelUnused(outLevel(level), unroutedText(reason, level, parentId), runs) };
}

/** How long a spawn waits for the list of models of the agent a level names (`warmRoute`): past it, the model is taken on trust. */
const MODELS_BUDGET_MS = 5_000;

/** What a sub-agent its level sent to another agent runs, for the answer: "Codex gpt-5.6-sol", or that agent's own default. */
function runsAcross(routed: SpawnModel): string {
  const cli = AGENTS[routed.agent].label;
  return routed.model ? t().onAgent(cli, modelLabel(routed.model)) : t().runsDefault(cli);
}

/**
 * What a sub-agent the router opened on a costly model (a high or extreme level) reads before its task: the model it
 * runs on is kept for planning and the hard decisions, and its routine work goes to sub-agents of its own at low or
 * medium. Nothing for one the router did not route, one at medium or below, or one that can open no sub-agent of its
 * own (the depth limit): it would be sent to delegate into a refusal. A manager's own brief already hands everything down.
 */
function costlyBrief(parentId: string, routed: SpawnModel): string {
  if (!routed.model || !routed.level || !COSTLY_LEVELS.includes(routed.level)) return "";
  if (spawnDepth(parentId) + 2 > MAX_SPAWN_DEPTH) return "";
  return t().costlyBrief(modelLabel(routed.model), outLevel(routed.level));
}

async function spawnNow(parentId: string, args: SpawnArgs, arrived = Date.now(), chosen?: PresetChoice): Promise<SpawnResult> {
  /** What is left of the time this call may take, from when it arrived: it waited its turn in the queue too. */
  const left = () => CALL_DEADLINE_MS - (Date.now() - arrived);
  if (left() <= 0) return refuse(t().queuedTooLong);
  const task = typeof args.task === "string" ? args.task.trim() : "";
  if (!task) return refuse(t().task);
  const model = typeof args.model === "string" ? args.model.trim() : "";
  // The launch's own rule (`checked_model`): a model it would refuse is refused here, before a terminal opens.
  if (model && !MODEL_ID.test(model)) return refuse(t().model(model));
  // No level, or an empty one, is none, as for the model.
  const asked = args.niveau == null || args.niveau === "" ? undefined : args.niveau;
  const rated = asked === undefined ? undefined : readLevel(asked);
  if (asked !== undefined && !rated) return refuse(t().level(String(asked)));
  // No kind, or an empty one, is none: the level as given, as before kinds.
  const kindAsked = args.kind == null || args.kind === "" ? undefined : args.kind;
  const kind = kindAsked === undefined ? undefined : readWorkKind(kindAsked);
  if (kindAsked !== undefined && !kind) return refuse(t().kind(String(kindAsked)));
  // Routine work (write, verify) rated high or extreme opens at medium: the ad-hoc gate and the router both read the
  // level it opens at, so routine work is never refused for a level it does not run at (`./spawnModel` routineLevel).
  const { level, lowered } = routineLevel(rated, kind);
  // No role, or an empty one, is none: a sub-agent that does the work, as before roles.
  const role = args.role == null || args.role === "" ? undefined : args.role;
  if (role !== undefined && role !== "manager") return refuse(t().role(String(role)));
  const manager = role === "manager";
  // A preset stands in for the three lists, never beside them (`choosePreset` refused that): a manager keeps its own setup.
  const preset = chosen?.preset;
  if (manager && preset) return refuse(t().presetManager);
  const extras = preset ? {} : askedExtras(args);
  if ("bad" in extras) return refuse(t().extrasShape(extras.bad, REQUIRED_EXTRA_KINDS.some((kind) => EXTRA_ARGS[kind] === extras.bad)));
  const record = nodesStore.getState().nodes[parentId];
  const parent = spawnerOf(record, parentId);
  if (!record || !parent) return refuse(t().gone);
  // Neither its own CLI nor the Default agent can run a sub-agent: said, naming both.
  const child = childAgentFor(parent);
  if ("refusal" in child) return refuse(child.refusal);
  // A Fleet's ad-hoc agents run beside its mission, outside its plan and its queue, and spend the user's usage there, and
  // so do the agents opened under them: the costly levels go into the mission (add_tasks), or the user decides. A
  // mission's own members, and what they open, are not affected.
  const limit = adHocLimit(parentId);
  if (limit) {
    if (level === "eleve" || level === "extreme") return refuse(t().adHocLevel(outLevel(level), limit));
    // With the router off, a model named by hand spends as the level that picks it: the gate is not read around. A
    // preset's model is read the same way: it is the model the sub-agent runs on.
    const named = preset?.model || model;
    if (costlyModel(named)) return refuse(t().adHocModel(named, limit));
  }
  // Another agent already works on this task: it is theirs to message or read, not to start again (`@/mission/duplicateTask`).
  const given = typeof args.title === "string" ? oneLine(args.title) : "";
  const holder = duplicateWork({ title: given, brief: task }, record.workspaceId, [parentId]);
  if (holder) return refuse(t().duplicate(holder));
  // The card it carries: on a board wired to its spawner, held by no agent at work.
  const card = cardToCarry(parentId, args.card);
  if (typeof card === "string") return refuse(card);
  if (spawnDepth(parentId) + 1 > MAX_SPAWN_DEPTH) return refuse(t().tooDeep(MAX_SPAWN_DEPTH));
  // A manager hands its work to sub-agents of its own: it needs a level below it, and none runs another manager.
  if (manager && parent.coordinator) return refuse(t().managerOfManager);
  if (manager && spawnDepth(parentId) + 2 > MAX_SPAWN_DEPTH) return refuse(t().managerTooDeep(MAX_SPAWN_DEPTH));
  const full = fullCap();
  // The parent may well do it itself: its card is then its to move, and a board left behind starts there.
  if (full) return refuse([t().tooMany(full, whoWaits(parentId)), card ? messages(editMessages).carry.doYourself(card.title) : ""].filter(Boolean).join(" "));
  // A model router over the spawner chooses the model from the task's level, and refuses a model with no level (`./spawnModel`);
  // the level may send it to another agent the user set in Settings (`@/mission/router` routeLevel). A preset that names a
  // model wins over the router, whatever level or model its spawner gave; one left to the router (no model) takes the level
  // as given, as before presets, on Claude: a preset's kit is Claude's. Its model is the preset's own: payload.model stays unset.
  const presetModel = preset?.model || undefined;
  // Whether the agent a level names is installed is read from the agents' list: looked for first if it never was.
  if (!presetModel && !agentsStore.getState().loaded) await inTime(loadedAgents(), Math.min(MODELS_BUDGET_MS, left()));
  if (!presetModel) await warmRoute(parentId, child.agent, level, parent.cwd, Math.min(MODELS_BUDGET_MS, left()));
  const routed: SpawnModel = presetModel ? { agent: child.agent } : spawnModel(parentId, child.agent, { model, level }, { fixed: Boolean(preset), canRun: canRunHere, listed: listedIn(parent.cwd) });
  if (routed.needsLevel) return refuse(t().levelNotModel(routed.needsLevel, ladderText("claude")));
  const across = routed.agent !== child.agent;
  // A chat in terminal view is its chat's agent: its sub-agents are held to its chat's mode, as in chat view.
  const boss = terminalOf(record)?.engine ?? terminalOf(record)?.chatAside;
  // Another CLI has no plan mode to be held to: a chat that only plans would act through it.
  const plansOnly = () => Boolean(boss) && routed.agent !== "claude" && ceilingOf(parentId) === "plan";
  if (plansOnly()) return refuse(t().chatPlanElsewhere(AGENTS[routed.agent].label));
  // Its skills, MCP servers and plugins, as picked: checked before the scene is read, nothing opens on a refusal. Picked for
  // its spawner's sub-agents' CLI: on another, what that one lacks is left out (`extrasAcross`).
  const crossed = across ? await extrasAcross(parent, routed.agent, extras, outLevel(routed.level ?? "moyen"), left()) : undefined;
  if (typeof crossed === "string") return refuse(crossed);
  const picked = crossed ? crossed.picked : await checkedExtras(parent, extras, left());
  if (typeof picked === "string") return refuse(picked);
  const inherited = await effectivePermission(parentId, parent);
  // Which account new agents start on decides whether a Claude sub-agent can be a chat: read once, before the deadline.
  if (!boss && routed.agent === "claude") await accountsKnown();
  // A chat sub-agent the router and its preset name no model for runs on the model of the person's Claude settings, as
  // a terminal did with no --model (Batman, 2026-12-21); Sonnet 5.6 when they name none.
  const ownModel = routed.agent === "claude" && !routed.model && !presetModel ? await launchModel(parent.cwd) : undefined;
  if (left() <= 0) return refuse(t().queuedTooLong);
  const workspaceId = record.workspaceId;
  const scene = sceneAccess(workspaceId);
  if (!scene) return refuse(t().noCanvas);
  const element = scene.elements().find((e) => e.id === parentId && !e.isDeleted);
  if (!element) return refuse(t().gone);
  // In its parent's group, from the group's pantheon. Read from the scene, not the store's frames: the spawns of
  // one turn follow one another faster than those are derived again, and a second sub-agent must find the first's group.
  // A Fleet is no member the frames list (terminals only): its group is the one whose frame holds it.
  const frames = framesFromScene(scene.elements());
  const group = groupOf(frames, parentId) ?? frames.find((f): f is SceneGroup => isGroup(f) && f.id === element.frameId) ?? null;
  // A parent in no group gathers its family in a group of its own (./spawnGroup.ts), whose pantheon names them: its own
  // name's set, so Thor's sub-agents are Hulk and Loki; else beside it, from the workspace's.
  const familyPantheon = !group && withFamilyGroup(scene.elements(), parentId, spawnedBy, familyOptions(workspaceId, "")) ? pantheonForNewGroup(workspaceId, undefined, [parentId]) : undefined;
  const name = await nameForNewAgent(workspaceId, group?.group.pantheon ?? familyPantheon);
  // The last moment to refuse: past it, its caller has been told it did not open.
  if (left() <= 0) return refuse(t().queuedTooLong);
  if (plansOnly()) return refuse(t().chatPlanElsewhere(AGENTS[routed.agent].label));
  // Right of the parent, NODE_GAP apart; addTerminal then moves it clear of any neighbour.
  const center = { x: element.x + element.width * 1.5 + NODE_GAP, y: element.y + element.height / 2 };
  const payload = withExtras(childPayload(parent, parentId, name, titleOf(args.title, task), undefined, task, inherited, routed.agent), picked);
  // A preset is the whole kit: what its spawner picked or switched off in its Edit panel (inherited above) is dropped, as the
  // launch would prefer it per kind to the preset's own. The launch applies the preset (`launchPresetOf`).
  if (preset) {
    delete payload.extras;
    delete payload.extensions;
    // Its permission is the preset's own when the preset sets one, a mission's night included (the user's decision): a
    // Frontend reviewer that works unasked is not held to its builder's prompts. A preset that sets none leaves the
    // parent's, stamped by `childPayload`, as before presets. `effectiveLaunch` reads the terminal's own over the preset's.
    if (preset.permission) delete payload.permission;
    payload.presetId = preset.id;
  }
  // Its marker, not a mission Manager's role: an ordinary sub-agent, whose brief alone makes it a manager.
  if (manager) payload.coordinator = true;
  const carried = carriedStep(parentId, args.step);
  if (carried) payload.forStep = carried;
  if (card) payload.forCards = [{ board: card.board, card: card.card }];
  // Named but declared by nobody: the call goes through and says the link was not made.
  const stepNote = !carried && typeof args.step === "string" && args.step.trim() ? t().stepUnknown(args.step.trim()) : "";
  if (routed.model) payload.model = routed.model;
  // Every Claude sub-agent is a chat (the user, 2026-12-21), a mission's too: a chat's, held to its mode; a terminal's, to
  // what that one runs under. One a level sent to another CLI opens that CLI's terminal; one on another account than the
  // default stays a terminal for now (`@/engine/launchChat`).
  const asChat = routed.agent === "claude" && (Boolean(boss) || launchesChat("claude", payload));
  // Under a terminal, a preset's own permission wins over its parent's, as for a terminal child (the user's decision);
  // under a chat, the child is never looser than the chat (`chatChild`).
  const chat = asChat ? chatChild(payload, boss ? ceilingOf(parentId) : modeUnder(preset?.permission ?? inherited, parent.agent), routed.model ?? presetModel ?? ownModel, preset) : undefined;
  // Working for a mission, a chat keeps the permission a terminal would have run under: its kit then refuses git push.
  const missionPermission = chat ? (inherited ?? preset?.permission) : undefined;
  if (missionPermission && underMission(parentId)) payload.permission = missionPermission;
  // A terminal opened under a chat does no more unasked than the chat may, whatever its preset or its parent's gives it;
  // nor does one on another CLI than its opener's, where the same word may stand for more. Every CLI a level can go to
  // takes a permission (`isTeamAgent`): one that takes none is set aside before, and its spawner told (`canRunHere`).
  const underChat = mostUnderChat(parent, ceilingOf(parentId));
  const most = chat ? undefined : (mostAcross(parent.agent, payload.agent, underChat ?? preset?.permission ?? inherited) ?? underChat);
  const held = most && holdUnderChat(payload, most, preset?.permission ?? inherited);
  // One write, one undo step: a Ctrl+Z takes the sub-agent, its spawn wire and the group made for its family back
  // together, its parent loose again. The family's group is made from the scene as it is once the sub-agent's node
  // exists (something may now stand in its way: the sub-agent then opens beside its parent). Nothing selected,
  // scrolled to nor named: the group arrives quietly, as its agent does.
  const place: PlaceTerminal = (elements, child) => {
    const family = familyPantheon ? withFamilyGroup(elements, parentId, spawnedBy, familyOptions(workspaceId, familyPantheon)) : null;
    const scene = family?.elements ?? elements;
    const groupId = group?.id ?? family?.frameId ?? null;
    // Wired to the board of the card it carries, in the same undo step.
    const wired = (placed: readonly ExcalidrawElement[]) => withWire(card ? withBoardLink(placed, child.id, card.board) : placed, parentId, child.id, undefined, true);
    // In its family's group, its place in the family's column at once, the frame grown by that much and no more.
    const joined = groupId ? withChildInFamily(scene, child, parentId, groupId, wired) : null;
    // Elsewhere, out from under an occupied lane: it arrives without moving the view (agents/laneCover.ts).
    return joined ?? wired(placeTerminal(scene, child, groupId, laneCovers(workspaceId)));
  };
  // It arrives on its own: the user may be typing, so it neither scrolls the view nor takes the keyboard.
  const childId = await addTerminal(workspaceId, payload, center, group?.id ?? null, quietly("spawn"), place);
  if (!childId) return refuse(t().failed);
  // What it was given, counted: the same kit or team opened again and again is a suggestion (docs/design/suggestions.md).
  void noteSpawned(projectOfWorkspace(workspaceId), {
    at: Date.now(),
    parentId,
    parentName: parent.name || parent.title || "",
    agent: payload.agent,
    kit: { skills: picked.skills ?? [], plugins: picked.plugins ?? [], mcpServers: picked.mcpServers ?? [] },
    kind: manager ? "manager" : (kind ?? null),
    level: rated ?? null,
    title: payload.title || "",
    fromPreset: Boolean(preset),
  });
  if (carried) markParentStep(parentId, carried, "en_cours");
  markLaunching(childId, true);
  // The card it carries takes its name and goes in progress; beside a running mission, outside its plan, its board shows it too.
  const cardNote = card ? takeCard(parentId, childId, name, card) : "";
  cardAdHocAgent(parentId, { nodeId: childId, name, title: payload.title, task }, card?.board);
  // Element, spawnedBy and wire all there: the tree takes its flowchart layout, the wire rerouted. Unless that layout
  // would take it under the occupied lane, where its placement kept it from: it then stays there, pinned.
  if (keptOffLane(workspaceId, childId)) reflowSpawnTree(workspaceId, childId, [childId]);
  else reflowSpawnTree(workspaceId, childId);
  // A manager's brief goes before its task, in the text typed only: its terminal keeps the task (`payload.task`).
  // So does what a sub-agent the router put on a costly model is told of it (`costlyBrief`).
  const spawner = parent.name || "your parent agent";
  const lead = manager ? t().managerBrief(spawner, Boolean(chosen?.repo)) : costlyBrief(parentId, routed);
  void (chat ? deliverChat : deliver)(parentId, childId, name, t().brief(spawner, `${lead}${task}`));
  const note = modelNote(parentId, child.agent, routed);
  const loweredNote = lowered && kind ? t().levelLowered(outLevel(lowered), outLevel(level!), kind) : undefined;
  // What its spawner gave that the preset's own model made moot: a level, a model named by hand.
  const unused = [rated ? `your level (${outLevel(rated)})` : "", model ? `the model you named (${model})` : ""].filter(Boolean).join(" and ");
  const presetNotes = preset ? [t().presetGets(preset.name, Boolean(chosen?.fromDefault)), presetModel && unused ? t().presetModelWins(unused) : ""] : [];
  const gets = [chat ? t().chatMode(chat.mode, chat.lowered) : "", extrasNote(payload.extras), chat && picked.mcpServers !== undefined ? t().chatServers : "", ...presetNotes, boss && !chat ? t().chatElsewhere(AGENTS[payload.agent].label) : "", held ? t().heldUnderChat(held.permission, held.lowered) : ""];
  const after = [loweredNote, note.after, crossed?.note, ...gets].filter(Boolean).join(" ") || undefined;
  // On another agent than its spawner's, the answer says which: "on Codex gpt-5.6-sol", or "on Codex's own default model".
  const runsOn = presetModel ? modelLabel(presetModel) : across ? runsAcross(routed) : routed.model && modelLabel(routed.model);
  const why = presetModel && preset ? t().presetModel(preset.name) : note.why;
  const told = chat ? t().chatSpawned(name, modelLabel(payload.engine!.model), { why, after }) : t().spawned(name, runsOn, { ...note, why, after }, AGENTS[payload.agent].label);
  return { text: [told, stepNote, cardNote].filter(Boolean).join(" ") };
}

/**
 * Types the task into the sub-agent once its Claude is up, as a mission's `assign` does; its parent hears of a
 * failure. A question only the user answers may hold its Claude past the minute: the parent hears what it is as soon
 * as it shows (`holdFor`: its agent waits for the user, `@/mission/events` tells the parent), or at the minute that a
 * question may be waiting; the task still goes when the session opens, once, and the parent hears it went (its
 * parent cannot message it meanwhile: it is launching).
 */
async function deliver(parentId: string, childId: string, name: string, text: string) {
  try {
    const agent = terminalOf(nodesStore.getState().nodes[childId])?.agent;
    // Its parent was told it is held, or slow: it hears when the task goes.
    let late = false;
    const ready = await whenReady({
      running: () => isRunning(childId),
      quietMs: () => quietFor(childId),
      screen: () => freshText(childId, 50),
      press: (keys) => ptyWrite(childId, keys),
      agent,
      waitLonger: () => isRunning(childId),
      slow: () => {
        // A dialog shown: its parent already heard what it is.
        if (!late) notify(parentId, t().slow(name));
        late = true;
      },
      held: holdFor(childId, (dialog) => {
        if (dialog) late = true;
      }),
    });
    if (!isRunning(childId)) {
      notify(parentId, t().notStarted(name));
      return;
    }
    // Its shell outlives a Claude that quit: the task would be typed as a command.
    if (!ready) {
      notify(parentId, t().notReady(name));
      return;
    }
    await ptySendLine(childId, text);
    signalWire(childId, "toAgent", parentId);
    if (late) notify(parentId, t().sentLate(name));
  } catch (error) {
    notify(parentId, t().notSent(name, error instanceof Error ? error.message : String(error)));
  } finally {
    markLaunching(childId, false);
  }
}
