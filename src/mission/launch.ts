import { can } from "@/agents/capabilities";
import { signalEntrance } from "@/canvas/entranceSignal";
import { groupOf } from "@/canvas/groups";
import { userIsTyping } from "@/canvas/typing";
import { talk } from "@/agents/talkWires";
import { IN_VIEW, quietly, type Arrival } from "@/agents/arrivals";
import { pauseAgents } from "@/agents/broadcast";
import { holdFor } from "@/agents/dialogs";
import { signalFinish } from "@/agents/finishes";
import { GROUP_GAP, groupGrid } from "@/agents/groupLayout";
import { closeGroup, closeStoredGroup, launchGroup, showGroups } from "@/agents/groups";
import { defaultLaunchOptions } from "@/agents/launchAgent";
import { nextName } from "@/agents/names";
import { namesInWorkspace, pantheonForNewGroup } from "@/agents/naming";
import { linkFleet } from "@/fleet/fleets";
import { sceneAccess } from "@/agents/sceneAccess";
import { addTerminal, removeFromStoredScene, removeNodes } from "@/agents/terminals";
import { messages } from "@/i18n";
import { cutWhole } from "@/lib/cut";
import { missionAddAgent, missionCleanup, missionDiscard, missionMerge, missionPrepare, missionProbe, missionRemoveAgent, type Cleanup, type Probe, type Worktree } from "@/ipc/mission";
import { readExtensionChoice, type ExtensionChoice } from "@/ipc/claudeExtensions";
import { ptyWrite, type AgentId, type Permission } from "@/ipc/pty";
import { ptySendLine } from "@/agents/appLine";
import { openChat, stopChat } from "@/engine/chatSession";
import { resumeQueue } from "@/engine/chatCommands";
import { chatLine, lineIds } from "@/engine/together/lines";
import type { ChatMode, TerminalPayload } from "@/nodes/types";
import { newConversation, newTerminalPayload } from "@/nodes/terminal/launch";
import { freshText, quietFor, relaunchTerminal } from "@/nodes/terminal/registry";
import { addTaskCards, finishMissionCard, linkedBoards, parkMissionCards, reassignMissionCard, releaseBoards, startMissionCards } from "@/kanban/fleetBoards";
import { agentMessages } from "@/mcp/messages";
import { missionMessages } from "./messages";
import { isClosedNode } from "@/agents/closedNode";
import { keptOpen, type OpenReason } from "./keptOpen";
import { outReport, outStep } from "@/mcp/protocol";
import { nodeNameOf, nodesStore, sessionOf, terminalOf } from "@/store/nodes";
import { isRestarting, isRunning } from "@/store/terminalStatus";
import { agentActivityStore } from "@/store/agentActivity";
import { ceilingOf } from "@/engine/chatMode";
import { asMissionChat, chatModel, endAgents, isChat, missionMode, opensChat, stopAgent } from "./chats";
import { hasSpawnedAtWork, markLaunching } from "@/agents/spawnFamily";
import { atWork, takenOver, wakeable, wakeFinished, wakingUp } from "@/agents/finishedStop";
import { subagentSettingsStore } from "@/app/subagentSettings";
import { activeCount, activeMembers, freeSeat, handingOver, hasSeat, holdSeat, moving, oneAtATime, seatsOf } from "./active";
import { notify } from "./events";
import { missionFolder } from "./folder";
import { addTeamMember, fleetNameOf, reflowTeam, removeManager, setUpBoard, undoSetup, type MissionSetup } from "./manager";
import { nightSession } from "./overnight";
import { newWorktreeLine } from "./setup";
import { conflictPending, NEW_AGENT, NEW_MISSION, oneLine, pastTask, queuedTask, reassignable, sameName, squashMessage, worktreeOwners, type Member, type Mission, type SubTask } from "./mission";
import { whenReady } from "./ready";
import { unreported } from "./unreported";
import { modelLabel } from "./router";
import { levelsRequired, routesLinked, teamAgent, teamModel, teamRoute } from "./teamModel";
import { copyArgs, presetGone, teamPreset, type TeamPreset } from "./presets";
import { startsAtGoAhead } from "./caps";
import { goAheadFlow, heldAtGoAhead, phaseHold, phaseStateList } from "./phases";
import { laneNames, laneOf, sameLane } from "./lanes";
import { fleetTypeOf, GENERIC_READ, missionFolders, missionScratch, scratchRefusal, sharesWorktree, typedBriefNote, typedFleet } from "./fleetType";
import { countsMerged, groupClosed, groupKeyOf, groupOfMember, openGroupFor, sameKey, uncommittedGroups, type GroupKey } from "./sharedGroups";
import { agentState, canvasKnown, linkedTeamAgents, linkedGroups, missionOf, missionRunner, fleetShown, releaseSpawnedPermission, setMission, spawnedUnder, updateMember, workspaceCanvas } from "./store";

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));
const t = () => messages(agentMessages);

/**
 * What an agent is told of its worktree's dependencies: `fresh`, a new worktree's line (`./setup`), or, for an agent that
 * joined a shared worktree (`worktreeOf` names its maker), that only its maker installs them: two installs at once in
 * one worktree can break it. An agent that took a stopped one's worktree over in place is told neither (its caller).
 */
export const setupLine = (member: Pick<Member, "shared" | "worktreeOf">, fresh: string) => (member.shared && member.worktreeOf ? t().lines.joinedWorktree(member.worktreeOf) : fresh);

/**
 * What an agent of the mission reads first. `setup`: what the agent of a new worktree is told of its dependencies
 * (`./setup`); none for one that took over a stopped agent's worktree. `typed`: what an agent of a typed mission is
 * told more (`./fleetType` typedBriefNote): its role, its folders and its commit rule; "" on Generic.
 */
export function subTaskText(mission: string, task: SubTask, branch: string, handover?: string, setup?: string, typed = ""): string {
  const brief = oneLine(task.brief);
  const text = t().lines.subTask(mission, task.title, `${brief}${/[.!?]$/.test(brief) ? "" : "."}`, task.budgetMin, branch, setup, sharesWorktree(task.role));
  const told = typed ? `${text} ${typed}` : text;
  return handover ? `${told} ${handover}` : told;
}

/**
 * What an agent is told of a task that may come from a ticket or from a Kanban
 * card, which GitHub may have filled: the fleet's note stops at the
 * fleet. A linked board counts whether the
 * task names its card or not: `card` is optional, the card's text was still read.
 */
export function withTicketNote(fleetId: string, mission: Mission, text: string, task?: { card?: string }): string {
  // A board the go-ahead made holds only the plan's own cards: nobody else wrote them.
  const handed = !mission.boardMade && (task?.card !== undefined || linkedBoards(fleetId).length > 0);
  return mission.tickets || handed ? `${text} ${t().lines.ticketData}` : text;
}

/**
 * What an agent of a mission its Manager runs is told beyond its sub-task: who runs it, and that it reaches
 * the Manager and its teammates with message_agent, no wire drawn by hand.
 */
export function withTeamNote(mission: Mission, text: string, member?: Pick<Member, "nodeId" | "lane">): string {
  const name = mission.manager ? nodeNameOf(nodesStore.getState().nodes[mission.manager]) : "";
  if (!name) return text;
  return [text, t().lines.teamNote(name), member ? laneNote(mission, member) : ""].filter(Boolean).join(" ");
}

/**
 * What an agent of the team is told of the lanes (docs/design/fleets.md, "What each agent is told"): the one it owns,
 * its teammates with theirs, the lanes no agent serves yet, and how to hand work on.
 */
function laneNote(mission: Mission, member: Pick<Member, "nodeId" | "lane">): string {
  const l = t().lines;
  const mates = mission.members.filter((m) => m.nodeId !== member.nodeId && !m.handedTo && !m.cleanedUp && (!m.abandoned || m.handedOff));
  const served = [member.lane, ...mates.map((m) => m.lane)];
  const empty = laneNames(mission).filter((lane) => !served.some((other) => sameLane(other, lane)));
  return [member.lane ? l.laneOwn(member.lane) : "", l.teamLanes(mates.map((m) => ({ name: m.name, ...(m.lane ? { lane: m.lane } : {}) })), empty), l.handOffHow].filter(Boolean).join(" ");
}

/**
 * What the next agent learns of the previous one: its report and the steps it declared, and its branch, to merge in,
 * or the one it works on itself when it took over the previous one's worktree (`inPlace`, a shared one's too). A shared
 * role's agent in another shared worktree merges no branch (`shared`): the previous one's work goes in with its group.
 */
export function handoverText(from: Member, inPlace = false, shared = false): string {
  const l = t().lines;
  const report = from.report ? l.handoverReport(outReport(from.report.status), oneLine(from.report.summary)) : l.handoverNoReport;
  const text = inPlace ? l.handoverInPlace(from.name, report, from.branch) : shared ? l.handoverShared(from.name, report) : l.handover(from.name, report, from.branch);
  const steps = (terminalOf(nodesStore.getState().nodes[from.nodeId])?.steps ?? []).map((s) => `${oneLine(s.title)}: ${outStep(s.state)}`);
  return steps.length > 0 ? `${text} ${l.handoverSteps(steps)}` : text;
}

/**
 * A linked agent moves to `cwd` in a new conversation: a Claude session does
 * not resume from another folder. It takes `model`, the router's or
 * the one it kept, or none to go back to its CLI's own; likewise for what its
 * mission lets it do unasked.
 */
export function restartIn(nodeId: string, cwd: string, model?: string, permission?: Permission, addDirs?: string[], mode?: ChatMode): Promise<void> {
  const payload = terminalOf(nodesStore.getState().nodes[nodeId]);
  if (!payload) return Promise.resolve();
  if (payload.engine) return moveChat(nodeId, payload, cwd, model, permission, addDirs, mode);
  // `addDirs`: a typed mission's scratch folder for its linked agent; none takes it away (the mission's end).
  const patch = { cwd, model, permission, addDirs, ...newConversation(payload.agent) };
  nodesStore.getState().update(nodeId, patch);
  return relaunchTerminal(nodeId, { ...payload, ...patch }, "new");
}

/**
 * `restartIn` for a chat, never a second process: its thread lives in its folder, so in another it goes on in a new
 * conversation, as a terminal does, its agent ended first (`closeChat`). Its model is `model`, else the one it has; its
 * mode `mode`, else the mission's permission as a mode, else the one it has. Its permission stays on it: its kit refuses
 * git push under it (`kitShapeOf`), as a terminal's environment did.
 */
async function moveChat(nodeId: string, payload: TerminalPayload, cwd: string, model?: string, permission?: Permission, addDirs?: string[], mode?: ChatMode): Promise<void> {
  const own = payload.engine!;
  // Its thread's, read before it is let go: the card's copy lags behind a mode picked in the Chat view.
  const engine = { threadId: crypto.randomUUID(), model: model || own.model, mode: mode ?? (permission ? missionMode(permission) : ceilingOf(nodeId)), ...(own.effort ? { effort: own.effort } : {}) };
  stopAgent(nodeId);
  nodesStore.getState().update(nodeId, { cwd, permission, addDirs, engine });
  const moved = terminalOf(nodesStore.getState().nodes[nodeId]);
  if (moved) openChat(nodeId, moved);
}

/**
 * Right of the fleet, GROUP_GAP from it, tops aligned: the wire between
 * them keeps a run of GROUP_GAP minus its two ends off the nodes. `launchGroup`
 * moves the group down past what it would cover.
 */
function besideFleet(fleetId: string, workspaceId: string, count: number) {
  const element = sceneAccess(workspaceId)?.elements().find((e) => e.id === fleetId && !e.isDeleted);
  if (!element) return undefined;
  const grid = groupGrid(count);
  return { x: element.x + element.width + GROUP_GAP + grid.width / 2, y: element.y + grid.height / 2 };
}

const frameCenter = (frame: { x: number; y: number; width: number; height: number }) => ({ x: frame.x + frame.width / 2, y: frame.y + frame.height / 2 });

/** What the Fleet's own Edit panel turned off (skills, plugins, MCP servers, subagents): its new agents start without them too. */
const fleetExtensions = (fleetId: string): ExtensionChoice | undefined => readExtensionChoice(sessionOf(nodesStore.getState().nodes[fleetId])?.extensions);

/**
 * What a team agent starts with: everything installed but what the Fleet turned off, or its sub-task's preset; and a
 * typed mission's scratch folder, which its Claude may read and write (`--add-dir`).
 */
interface TeamKit {
  extensions?: ExtensionChoice;
  presetId?: string;
  addDirs?: string[];
}

/** A typed mission's scratch folder, as a terminal of its team is granted it (`TerminalPayload.addDirs`); none on Generic. */
const scratchGrant = (fleetId: string): string[] | undefined => {
  const scratch = missionScratch(fleetId);
  return scratch ? [scratch] : undefined;
};

/**
 * The kit of a new agent of the team: its sub-task's preset (`./presets` teamPreset), which is the whole kit, as for
 * spawn_agent(preset): the Fleet's Edit-panel offs give way to it, as the launch would prefer them per kind to the
 * preset's own. Without one (none planned, or deleted since), the Fleet's offs, as before presets.
 */
const teamKit = (fleetId: string, preset: TeamPreset): TeamKit => {
  const addDirs = scratchGrant(fleetId);
  return { ...(preset.presetId ? { presetId: preset.presetId } : { extensions: fleetExtensions(fleetId) }), ...(addDirs ? { addDirs } : {}) };
};

/**
 * The model its terminal names: none under a preset that sets one, whose own model its launch reads then
 * (`effectiveLaunch`) and which wins over the level's, as for spawn_agent(preset); else the router's, as before presets.
 */
const payloadModel = (preset: TeamPreset, model: string | undefined) => (preset.model ? undefined : model);

/**
 * The terminal of an agent created for the mission, in its worktree, on its team's CLI. The mission's permission (a
 * night's) is its own field, so it binds over a preset's, which its launch reads only where the terminal sets none.
 */
const agentPayload = (agent: AgentId, name: string, cwd: string, model?: string, permission?: Permission, kit: TeamKit = {}) => ({
  ...newTerminalPayload({ ...defaultLaunchOptions(), cwd, agent }, name),
  ...(model ? { model } : {}),
  ...(permission ? { permission } : {}),
  ...(kit.extensions && agent === "claude" ? { extensions: kit.extensions } : {}),
  ...(kit.presetId && agent === "claude" ? { presetId: kit.presetId } : {}),
  // The scratch folder goes to every CLI that takes extra folders (`addDirs`): Claude, Codex and Gemini today.
  ...(kit.addDirs?.length && can(agent, "addDirs") ? { addDirs: [...kit.addDirs] } : {}),
});

/**
 * A new agent of the team as `agentPayload` makes it, a chat when it is Claude (every agent is a chat): on `model`, the
 * one chosen for it (its preset's, the router's), else the person's own; in the mission's permission as a mode, its
 * permission kept for the kit. Another CLI's stays its terminal.
 */
async function teamPayload(agent: AgentId, name: string, cwd: string, preset: TeamPreset, model: string | undefined, permission?: Permission, kit: TeamKit = {}): Promise<TerminalPayload> {
  const payload = agentPayload(agent, name, cwd, payloadModel(preset, model), permission, kit);
  if (!opensChat(payload)) return payload;
  return asMissionChat(payload, await chatModel(model, cwd), missionMode(permission));
}

/** Like a linked agent, a group chosen in the plan may be gone at the go-ahead. */
function checkGroups(fleetId: string, plan: readonly SubTask[]) {
  const linked = linkedGroups(fleetId);
  const lost = plan.find((task) => task.group && !linked.some((g) => g.id === task.group?.id));
  if (lost?.group) throw new Error(t().launch.groupLost(lost.group.name));
}

/**
 * How the team of the go-ahead arrives: framed on the canvas, since the user just asked for it, unless they are
 * typing by now (forming it takes a while): then it joins quietly, and a notice says so.
 */
const teamArrival = (): Arrival => (userIsTyping() ? quietly("mission") : IN_VIEW);

type Team = Required<Pick<Mission, "project" | "slug" | "branch" | "worktree" | "manager" | "board">> & Pick<Mission, "members" | "base">;

/** The relaunch of each linked agent: it is judged ready only once it is done. */
type Restarts = Map<string, Promise<void>>;

/**
 * dummyPlane — not the AI — forms the team: every worktree first, then the board and its Manager
 * (`./manager`), then the agents, the new ones as the Manager's sub-agents in a tree under it. A failure takes back what this launch made.
 * `gone`: what the Manager is to hear of the agents whose sub-task's preset was deleted since the plan (`presetGone`).
 */
async function formTeam(fleetId: string, workspaceId: string, project: string, mission: Mission, restarts: Restarts, gone: string[] = []): Promise<Team> {
  const plan = mission.plan ?? [];
  const linked = linkedTeamAgents(fleetId);
  const agents = plan.map((task) => (task.agent === NEW_AGENT ? null : (linked.find((a) => sameName(a.name, task.agent)) ?? null)));
  const lost = plan.find((task, i) => task.agent !== NEW_AGENT && !agents[i]);
  if (lost) throw new Error(t().launch.unlinked(lost.agent));
  checkGroups(fleetId, plan);
  const pantheon = pantheonForNewGroup(workspaceId);
  const taken = namesInWorkspace(workspaceId);
  const pantheonOf = (task: SubTask) => workspaceCanvas(workspaceId).frames.find((f) => f.id === task.group?.id)?.group?.pantheon ?? pantheon;
  const made: Worktree[] = [];
  const joined: string[] = [];
  let setup: MissionSetup | null = null;
  try {
    const root = await missionPrepare(project, mission.name ?? "mission");
    made.push(root);
    const members: Member[] = [];
    // Each new agent's preset, read before its worktree is made, which takes only the skills the preset turns on: a linked agent keeps its own setup (`proposedPlan`).
    const presets: TeamPreset[] = [];
    // A shared role's tasks of one phase start in one worktree (`./sharedGroups`): the first makes it, with its skills
    // copied once, the others join it.
    const shared: { key: GroupKey; tree: Worktree; owner: string }[] = [];
    for (const [i, task] of plan.entries()) {
      const agent = agents[i];
      const name = agent?.name ?? nextName(pantheonOf(task), taken);
      taken.push(name);
      const preset = agent === null && task.preset ? await teamPreset(fleetId, task) : {};
      const key = agent === null ? groupKeyOf(task) : undefined;
      const group = key ? shared.find((other) => sameKey(other.key, key)) : undefined;
      const tree = group?.tree ?? (await missionAddAgent(project, root.slug, name, ...copyArgs(preset)));
      if (!group) made.push(tree);
      if (key && !group) shared.push({ key, tree, owner: name });
      const linkedPayload = terminalOf(nodesStore.getState().nodes[agent?.nodeId ?? ""]);
      presets.push(preset);
      if (preset.gone) gone.push(presetGone(name, task.title, preset.gone));
      const model = preset.model ?? teamModel(fleetId, mission, task, linkedPayload);
      members.push({
        nodeId: agent?.nodeId ?? "",
        name,
        task: task.title,
        budgetMin: task.budgetMin,
        linked: agent !== null,
        branch: tree.branch,
        worktree: tree.path,
        ...(model ? { model } : {}),
        ...(linkedPayload && !routesLinked(mission, linkedPayload) ? { keptModel: true as const } : {}),
        // A linked chat goes back to its own model and mode at the mission's end.
        ...(linkedPayload?.engine ? { ownChat: { model: linkedPayload.engine.model, mode: ceilingOf(agent!.nodeId) } } : {}),
        ...(task.group ? { group: task.group.id } : {}),
        ...(key ? { shared: true as const } : {}),
        // git named the group's worktree after its first agent.
        ...(group ? { worktreeOf: group.owner } : {}),
        ...laneFields(task),
      });
    }
    // Shown or not, its scene must be known to take the team.
    if (!canvasKnown(fleetId)) throw new Error(t().launch.leftWorkspace);
    checkGroups(fleetId, plan);
    // A typed mission's folders, its scratch folder made, before its Manager and new agents exist: they are started
    // with it (`./fleetType`). Generic waits for nothing here.
    const folders = typedFleet(fleetId) ? await missionFolders(fleetId, project, root.slug) : undefined;
    if (folders) setMission(fleetId, { folders });
    // The board beside the Fleet, its Manager under it in the team's group: the user just asked for them, they come into view.
    setup = await setUpBoard(fleetId, workspaceId, mission, teamAgent(fleetId), teamArrival(), pantheon);
    for (const [i, member] of members.entries()) {
      if (member.linked || member.group) continue;
      const payload = await teamPayload(teamAgent(fleetId), member.name, member.worktree, presets[i], member.model, mission.permission, teamKit(fleetId, presets[i]));
      const nodeId = await addTeamMember(workspaceId, setup.managerId, payload, plan[i].title, quietly("mission"));
      if (!nodeId) throw new Error(t().launch.groupFailed);
      member.nodeId = nodeId;
      joined.push(nodeId);
      signalEntrance(nodeId);
    }
    reflowTeam(workspaceId, setup.managerId);
    for (const [i, member] of members.entries()) {
      const group = plan[i].group;
      if (!group) continue;
      const frame = workspaceCanvas(workspaceId).frames.find((f) => f.id === group.id);
      if (!frame) throw new Error(t().launch.groupLost(group.name));
      const payload = await teamPayload(teamAgent(fleetId), member.name, member.worktree, presets[i], member.model, mission.permission, teamKit(fleetId, presets[i]));
      const nodeId = await addTerminal(workspaceId, payload, frameCenter(frame), frame.id, teamArrival());
      if (!nodeId) throw new Error(t().launch.groupFailed);
      member.nodeId = nodeId;
      joined.push(nodeId);
    }
    // Agents who joined a linked group are shown there. Not while the user types: the notice says so.
    const groups = [...new Set(members.flatMap((m) => m.group ?? []))];
    if (groups.length > 0 && fleetShown(fleetId) && !userIsTyping()) showGroups(groups);
    // Linked agents move only once the whole team exists (final review H2).
    for (const member of members) if (member.linked) restarts.set(member.nodeId, restartIn(member.nodeId, member.worktree, member.model, mission.permission, scratchGrant(fleetId)));
    return { project, slug: root.slug, branch: root.branch, worktree: root.path, ...(root.base ? { base: root.base } : {}), members, manager: setup.managerId, board: setup.boardId };
  } catch (error) {
    // Its terminals first: no agent may sit in a folder that goes.
    removeTeam(fleetId, workspaceId, undefined, joined);
    if (setup) undoSetup(fleetId, workspaceId, setup);
    // What this launch made goes, so the plan can be launched again; never forced (final review H2).
    if (made.length > 0) await missionDiscard(project, made).catch(() => undefined);
    throw error;
  }
}

/** The mission's group and the agents that joined other groups leave the canvas, on screen or not. */
function removeTeam(fleetId: string, workspaceId: string, frameId: string | undefined, joined: readonly string[]) {
  if (fleetShown(fleetId)) {
    if (joined.length > 0) removeNodes(joined);
    if (frameId) closeGroup(frameId);
    return;
  }
  if (joined.length > 0) removeFromStoredScene(workspaceId, new Set(joined));
  if (frameId) closeStoredGroup(workspaceId, frameId);
}

/** The members whose sub-task dummyPlane still waits to type: a line their Manager writes meanwhile would cross it. */
const delivering = new Set<string>();

/** Whether dummyPlane still waits for a member's Claude to open, to type its sub-task itself (`write` refuses meanwhile). */
export function deliveryPending(nodeId: string): boolean {
  return delivering.has(nodeId);
}

/**
 * Types `text`, its sub-task, in a member's terminal once it is ready. A question only the user answers (a
 * project's new MCP server) may hold its Claude long past the minute: its runner hears once what it is as soon as it
 * shows (`holdFor`: the member waits for the user), or at the minute that a question may be waiting; the sub-task
 * still goes when the session opens, never twice, and the runner hears it went. Its `sentAt` is what makes its report the mission's (`memberOf`).
 * The text waits on the member (`brief`) until it is typed: dummyPlane restarted, or its terminal stopped and
 * started again, `./redeliver.ts` types it then. A member already waiting for its sub-task is not given a second one.
 */
export async function assign(fleetId: string, member: Member, text: string, restarted: Promise<void> = Promise.resolve()) {
  const id = member.nodeId;
  // Outside the try: this call's `finally` must not end the delivery under way.
  if (delivering.has(id)) return;
  delivering.add(id);
  // Before anything is awaited: the watcher of restarts never sees this member without its text, nor acts meanwhile.
  updateMember(fleetId, id, { brief: text });
  try {
    // Before its relaunch ends, its screen and silence are the previous session's (final review H2).
    await restarted.catch(() => undefined);
    const agent = terminalOf(nodesStore.getState().nodes[id])?.agent;
    // Still its to receive: the mission runs, it holds this sub-task, nobody typed it in meanwhile.
    const awaited = () => {
      const mission = missionOf(nodesStore.getState().nodes[fleetId]);
      const now = mission?.members.find((m) => m.nodeId === id);
      return mission?.state === "en_cours" && now?.task === member.task && !now.handedTo && now.sentAt === undefined;
    };
    // A chat waits for no prompt on a screen: its sub-task is its first message, which launches its thread, or one more line.
    if (isChat(id)) return await assignChat(fleetId, member, text, awaited);
    let late = false;
    const ready = await whenReady({
      running: () => isRunning(id),
      quietMs: () => quietFor(id),
      screen: () => freshText(id, 50),
      press: (keys) => ptyWrite(id, keys),
      agent,
      waitLonger: () => isRunning(id) && awaited(),
      slow: () => {
        // A dialog shown: its runner already heard what it is (`holdFor`, then `./events`).
        if (!late) notify(missionRunner(fleetId), t().lines.slow(member.name));
        late = true;
      },
      held: holdFor(id, (dialog) => {
        if (dialog) late = true;
      }),
    });
    if (missionOf(nodesStore.getState().nodes[fleetId])?.state !== "en_cours") return;
    // Its Manager hears it, or the Fleet of a mission run the old way: never a Fleet whose board a Manager runs.
    const runner = missionRunner(fleetId);
    if (!isRunning(id)) {
      notify(runner, t().lines.notStarted(member.name));
      return;
    }
    // Handed over meanwhile: its sub-task is another's.
    if (!awaited()) return;
    // Its shell outlives a Claude that quit: the sub-task would be typed as a command (README mission).
    if (!ready) {
      notify(runner, t().lines.notReady(member.name));
      return;
    }
    await ptySendLine(id, text);
    talk(runner, id);
    updateMember(fleetId, id, { sentAt: Date.now(), brief: undefined });
    if (late) notify(runner, t().lines.sentLate(member.name));
  } finally {
    delivering.delete(id);
    // Its sub-task typed or given up: teammates may message it now.
    markLaunching(id, false);
  }
}

/**
 * `assign` for a chat: its sub-task goes as a line (`chatLine`, in turn with its other lines), never typed into a PTY.
 * One that did not reach the engine keeps its text on the member (`brief`): `./redeliver.ts` sends it once the chat can
 * talk again, and its runner hears why meanwhile.
 */
async function assignChat(fleetId: string, member: Member, text: string, awaited: () => boolean): Promise<void> {
  const id = member.nodeId;
  const runner = missionRunner(fleetId);
  if (missionOf(nodesStore.getState().nodes[fleetId])?.state !== "en_cours" || !awaited()) return;
  try {
    await chatLine(id, text, lineIds());
  } catch (error) {
    notify(runner, t().spawn.notSent(member.name, errorText(error)));
    return;
  }
  talk(runner, id);
  updateMember(fleetId, id, { sentAt: Date.now(), brief: undefined });
}

/** "Start the mission": the plan's go-ahead. A second click while it launches does nothing. */
export async function launchMission(fleetId: string): Promise<void> {
  const record = nodesStore.getState().nodes[fleetId];
  const mission = missionOf(record);
  const session = sessionOf(record);
  if (!record || !mission || !session || mission.state !== "plan" || !mission.plan?.length) return;
  // Max agents lowered since the plan (the panel, a night's dialog): a linked agent's sub-task past it would go to the
  // queue, and to a new agent, unsaid. The plan's own rule, read again (`proposedPlan`).
  const late = mission.plan.findIndex((task, i) => task.agent !== NEW_AGENT && i >= mission.maxAgents);
  if (late !== -1) {
    const error = t().plan.waitsForNew(late + 1, mission.maxAgents);
    setMission(fleetId, { error });
    notify(fleetId, t().lines.couldNotStart(error));
    return;
  }
  // The router was turned on after the plan (its switch, or Settings): without levels, every agent would get its CLI's default model.
  const required = levelsRequired(fleetId, mission);
  const unrated = required ? mission.plan.filter((task) => !task.level) : [];
  if (unrated.length > 0) {
    const error = t().lines.levelsMissing(unrated.map((task) => task.title));
    setMission(fleetId, { error });
    notify(fleetId, t().lines.proposeLevels(error));
    return;
  }
  // A task queued with no level, before the router was on, takes medium as add_tasks gives it now: proposing the plan
  // again would not rate it, so refusing would loop.
  const levelless = required ? (mission.queue ?? []).filter((task) => !task.level) : [];
  setMission(fleetId, { state: "lancement", error: undefined, ...(levelless.length > 0 ? { queue: (mission.queue ?? []).map((task) => (task.level ? task : { ...task, level: "moyen" as const })) } : {}) });
  if (levelless.length > 0) {
    const medium = teamRoute(teamAgent(fleetId), "moyen").model;
    notify(fleetId, t().lines.queuedMedium(levelless.map((task) => task.title), medium && modelLabel(medium)));
  }
  // A typed fleet's scratch folder that Rust will not make (not absolute, inside the repo) refuses the go-ahead before
  // any worktree is made.
  const refusal = typedFleet(fleetId) ? await scratchRefusal(fleetId, missionFolder(fleetId) || session.cwd) : null;
  if (refusal) {
    setMission(fleetId, { state: "plan", error: refusal });
    notify(fleetId, t().lines.couldNotStart(refusal));
    return;
  }
  // Max agents start at once, each role of a typed fleet up to its cap (`./caps`); the plan's other sub-tasks wait at
  // the head of the queue for a seat, those that wait for other tasks (`waitsFor`) whatever their place: they are handed
  // out as those are done. So do a typed mission's sub-tasks of a phase after the first, which the go-ahead opens alone (`./phases`).
  const plan = startsAtGoAhead(
    mission.plan.filter((task) => !heldAtGoAhead(mission, task)),
    mission.maxAgents,
  );
  const waiting = mission.plan.filter((task) => !plan.includes(task)).map(queuedTask);
  const restarts: Restarts = new Map();
  // Every agent of the team starts in a new worktree: what it is told of its dependencies is read while the team forms.
  const lookingUp = newWorktreeLine(fleetId, record.workspaceId);
  const presetsGone: string[] = [];
  let team: Team;
  try {
    team = await formTeam(fleetId, record.workspaceId, missionFolder(fleetId) || session.cwd, { ...mission, plan }, restarts, presetsGone);
  } catch (error) {
    // The folders it resolved go with it: a plan launched again resolves them again.
    setMission(fleetId, { state: "plan", error: errorText(error), folders: undefined });
    notify(fleetId, t().lines.couldNotStart(errorText(error)));
    return;
  }
  // Already read, or nearly: no wait to speak of between the team formed and the team set.
  const setup = await lookingUp;
  // A typed mission's agents are told their role, folders and commit rule (`./fleetType`); Generic's briefs are as they were.
  const typed = typedFleet(fleetId) ? await fleetTypeOf(fleetId) : GENERIC_READ;
  // `add_tasks` may have queued more while the team formed. Every task, the plan's and the queue's, is a card of the board.
  const queue = [...waiting, ...(missionOf(nodesStore.getState().nodes[fleetId])?.queue ?? mission.queue ?? [])];
  const carded = addTaskCards(fleetId, plan);
  const cardedQueue = addTaskCards(fleetId, queue);
  // A typed mission's first phase opens with the go-ahead, which answered its gate (`./phases`).
  setMission(fleetId, { state: "en_cours", startedAt: Date.now(), ...team, plan: carded, frameId: undefined, ...(cardedQueue.length > 0 ? { queue: cardedQueue } : {}), ...goAheadFlow(mission) });
  const started = missionOf(nodesStore.getState().nodes[fleetId]) ?? mission;
  // The Manager gets its orders; the Fleet hears nothing of the team from now on (`missionRunner`).
  const names = team.members.map((m) => `${m.name} (${m.task}${m.lane ? `, lane ${m.lane}` : ""})`).join(", ");
  notify(team.manager, t().lines.managerOrders(mission.name ?? "", fleetNameOf(fleetId), oneLine(mission.task ?? ""), team.board, names, team.branch, mission.maxAgents));
  // After its orders: a preset deleted since the plan is said, never left for the Manager to find.
  for (const line of presetsGone) notify(team.manager, line);
  talk(fleetId, team.board);
  talk(team.board, team.manager);
  void startMissionCards(fleetId, team.members, carded).catch(() => undefined);
  team.members.forEach((member, i) => {
    const note = typedBriefNote(typed, started, carded[i], teamAgent(fleetId));
    void assign(fleetId, member, withTicketNote(fleetId, started, withTeamNote(started, subTaskText(mission.name ?? "", carded[i], member.branch, undefined, setupLine(member, setup), note), member), carded[i]), restarts.get(member.nodeId));
  });
  // Fewer sub-tasks than Max agents, and tasks queued: new agents take them now. Imported late: the queue imports this module.
  if (plan.length < mission.maxAgents && queue?.length) void import("./queue").then(({ pumpQueue }) => pumpQueue(fleetId)).catch(() => undefined);
}

/** `finish`: created agents close, linked ones go back to the project. */
/** `ui`: the summary as the fleet wrote it in OpenUI Lang, when it did; `summary` is then its text. */
export function endMission(fleetId: string, summary: string, ui?: string) {
  const record = nodesStore.getState().nodes[fleetId];
  const mission = missionOf(record);
  if (!record || mission?.state !== "en_cours") return;
  // Ended first: the agents stopping now are no events.
  // An amendment the user did not answer goes with it: the waiting tasks it changes are no more.
  setMission(fleetId, { state: "terminee", summary, ...(ui ? { summaryUi: ui } : {}), endedAt: Date.now(), amendment: undefined });
  // Its agents close below: a card of a task that started has nobody on it, so it goes to Blocked, saying why; the ones never started stay in To do.
  void parkMissionCards(fleetId, mission).catch(() => undefined);
  // The boards handed to the Fleet are no more its own, read by `parkMissionCards` above before its first await: a board the user
  // wires next is the default, and the mission's cards are found on `Mission.board` (`boardWithCard`). Not at Clean up: a new plan cleans up first.
  releaseBoards(fleetId);
  // What it kept in memory goes with it: no merge starts in a mission no longer running (`fusionner`, the queue), and
  // what its runner was told is of no next mission. Imported late: the queue imports this module.
  if (mission.worktree) merging.delete(mission.worktree);
  void import("./queue").then(({ forgetTold }) => forgetTold(fleetId)).catch(() => undefined);
  // The user hears it, if away (`@/shell/finishAlert`).
  signalFinish({ nodeId: fleetId, state: "done", summary });
  // A linked agent the router routed goes back on its CLI's own model; one it did not route keeps its own, as through its sub-task.
  for (const member of mission.members) {
    if (!member.linked || !mission.project) continue;
    const own = terminalOf(nodesStore.getState().nodes[member.nodeId]);
    // A linked chat goes back to the model and mode it had before the mission (`Member.ownChat`).
    if (own?.engine) void restartIn(member.nodeId, mission.project, member.ownChat?.model, undefined, undefined, member.ownChat?.mode);
    else void restartIn(member.nodeId, mission.project, member.keptModel ? own?.model : undefined);
  }
  // Its own sub-agents (spawn_agent) stay open, without the night's permission: a later restart asks. So do its Manager's.
  releaseSpawnedPermission(fleetId, mission.permission);
  // Those who joined a group go alone: it stays, with its own agents. Under a
  // Manager, every agent made for the mission goes one by one (no mission group); the Manager stays until the
  // user cleans the mission up, its terminal showing how it ended.
  const joined = mission.members.filter((m) => !m.linked && (mission.manager !== undefined || m.group)).map((m) => m.nodeId);
  if (canvasKnown(fleetId)) {
    removeTeam(fleetId, record.workspaceId, mission.frameId, joined);
    return;
  }
  // Its scene was never read: the created agents stop, freeing their worktrees (final review H2).
  for (const member of mission.members) if (!member.linked) stopAgent(member.nodeId);
}

/** The merges under way, by mission worktree: git merges one branch at a time there. */
const merging = new Map<string, Promise<unknown>>();

/** Whether a mission worktree still has its line of merges kept. */
export const mergeLineKept = (worktree: string) => merging.has(worktree);

/** A git job in a mission worktree, in turn with its merges: a land's merge of the user's branch (`./land.ts`) too. */
export function oneMergeAtATime<T>(worktree: string, merge: () => Promise<T>): Promise<T> {
  const turn = (merging.get(worktree) ?? Promise.resolve()).then(merge, merge);
  merging.set(worktree, turn.catch(() => undefined));
  return turn;
}

/**
 * Squashes one member's branch into the mission's, one commit named after its sub-task (`squashMessage`): what to say
 * of it, and whether its branch is in. Only what came after its last merge is taken (`squashed`, read when its turn
 * comes: a merge queued before it may have taken some in).
 */
export function mergeMember(fleetId: string, worktree: string, member: Member, probe?: Probe): Promise<{ line: string; merged: boolean; uncommitted: boolean; quiet: boolean }> {
  const m = t().merge;
  const current = () => missionOf(nodesStore.getState().nodes[fleetId])?.members.find((other) => other.nodeId === member.nodeId);
  return oneMergeAtATime(worktree, async () => {
    try {
      const before = current();
      const since = before?.branch === member.branch ? before.squashed : undefined;
      // Its branch is where its last merge left it (`probe`, read with the other agents' at once): what the merge would
      // say without a git call of its own, as `merge_agent` does once it has read the head (`since == head`).
      const { merge, uncommitted, unsigned, head } =
        probe && since !== undefined && probe.head === since
          ? { merge: { kind: "empty" } as const, uncommitted: probe.uncommitted, unsigned: false, head: probe.head }
          : await missionMerge(worktree, member.worktree, member.branch, squashMessage(member), since);
      const note = (uncommitted ? m.uncommitted : "") + (unsigned ? m.unsigned : "");
      if (merge.kind === "conflict") {
        // Its branch waits for its fix: no merge retries it by itself until it reports again (`conflictPending`).
        const now = current();
        if (now?.branch === member.branch && now.report) updateMember(fleetId, member.nodeId, { conflictAt: now.report.at });
        return { line: m.conflict(member.name, conflictFiles(merge.files), note), merged: false, uncommitted, quiet: false };
      }
      const said = merge.kind === "merged" ? m.merged : member.merged ? m.already : m.empty;
      // What its branch holds up to `head` is in, whatever task it is on now; it may have taken another meanwhile,
      // and that one is not merged.
      const now = current();
      let closes = false;
      let again = false;
      if (now?.branch === member.branch) {
        const same = now.task === member.task && now.report?.at === member.report?.at;
        updateMember(fleetId, member.nodeId, { ...(head ? { squashed: head } : {}), ...(same ? { merged: true } : {}), conflictAt: undefined });
        // Its work is in the mission's branch: its card, "Reported, not merged" since its report, goes to Done.
        if (same) void finishMissionCard(fleetId, missionOf(nodesStore.getState().nodes[fleetId])?.plan, now.task).catch(() => undefined);
        // Its work all in, nothing left uncommitted: an agent made for the mission cleans up after itself.
        closes = same && !uncommitted && head !== "" && closesAfterMerge(now, missionOf(nodesStore.getState().nodes[fleetId]));
        // A merge of this head left it open, and its runner heard why (`leftOpen`), or its cleanup is under way: no news.
        again = closes && (now.leftOpen?.head === head || closing.get(member.nodeId) === head);
      }
      // Outside the merge queue: its wait for the agent's exit holds no other merge. One under way is not started twice.
      if (closes && closing.get(member.nodeId) !== head) void cleanUpAfterMerge(fleetId, member.nodeId, head);
      // Merged before and nothing came since, nothing to say of it: `merge` counts such agents, it does not name them.
      const quiet = said === m.already && note === "" && (!closes || again);
      return { line: m.line(member.name, said, `${note}${closes && !again ? m.closes : ""}`), merged: true, uncommitted, quiet };
    } catch (error) {
      return { line: m.failed(member.name, shortError(errorText(error))), merged: false, uncommitted: false, quiet: false };
    }
  });
}

/** The conflicting files a merge names, and how many more: a squash of a big branch may conflict in hundreds. */
const MAX_CONFLICT_FILES = 8;
const conflictFiles = (files: readonly string[]) => files.slice(0, MAX_CONFLICT_FILES).join(", ") + (files.length > MAX_CONFLICT_FILES ? t().merge.moreFiles(files.length - MAX_CONFLICT_FILES) : "");
/** What git said of a merge that failed, cut where it starts to be a log: `merge` answers a line per agent. */
const MAX_ERROR_CHARS = 400;
const shortError = (text: string) => (text.length > MAX_ERROR_CHARS ? `${cutWhole(text, MAX_ERROR_CHARS)}…` : text);

/**
 * A merged agent closes, with its worktree and branch, when it is one made for the mission whose report is done:
 * a linked agent goes back to the user's project at the mission's end, a blocked or failed one waits to be looked at.
 * With "Stop finished agents" off in Settings, nothing closes mid-mission: the mission's cleanup does it all.
 */
function closesAfterMerge(member: Member, mission?: Mission): boolean {
  return subagentSettingsStore.getState().stopFinished && !member.linked && member.report?.status === "termine" && !member.cleanedUp && !(mission && laneNeeded(mission, member));
}

/**
 * A lane's agent stays open while the mission may still need it (docs/design/fleets.md, "Role lanes and hand-off"): a
 * task waits in the queue (its lane's, or one whose agent may hand it work), another member is at work (it may hand it
 * a task), or a phase still to settle names its role. A solo agent, or one of a lane nothing needs any more, closes
 * after its merge as before.
 */
export function laneNeeded(mission: Mission, member: Member): boolean {
  const lane = member.lane;
  if (!lane || mission.state !== "en_cours") return false;
  if ((mission.queue?.length ?? 0) > 0) return true;
  if (activeMembers(mission).some((m) => m.nodeId !== member.nodeId)) return true;
  return (phaseStateList(mission) ?? []).some(({ phase, state }) => state !== "settled" && (phase.roles.length === 0 || phase.roles.some((role) => sameName(role, lane))));
}

/** The agents whose cleanup after a merge is under way: no lane gives them a task meanwhile (`./queue`). */
export const closingNow = (nodeId: string) => closing.has(nodeId);

/**
 * The lane agents a merge left open, free and merged, that the mission no longer needs (`laneNeeded`): each closes as
 * after its merge (`cleanUpAfterMerge`), never losing work. After each report and each `merge`, once the queue moved.
 */
export function closeIdleLanes(fleetId: string): void {
  const mission = missionOf(nodesStore.getState().nodes[fleetId]);
  if (mission?.state !== "en_cours") return;
  for (const member of mission.members) {
    if (!member.lane || !member.merged || member.handedTo || member.squashed === undefined || moving.has(member.nodeId) || handingOver.has(member.nodeId) || closing.has(member.nodeId)) continue;
    if (!closesAfterMerge(member, mission)) continue;
    void cleanUpAfterMerge(fleetId, member.nodeId, member.squashed);
  }
}

/**
 * How long the cleanup waits for the merge queue to let an agent go (`moving`), and for the turn it reported in to end
 * (`atWork`), past which it stays open: a later merge tries again, else its worktree goes with the mission's cleanup.
 */
const MOVING_WAIT_MS = 60_000;
const MOVING_POLL_MS = 250;

/** The agents whose cleanup after a merge is under way, by node, with the head it took in: a merge meanwhile starts no second one. */
const closing = new Map<string, string>();

async function cleanUpAfterMerge(fleetId: string, nodeId: string, head: string) {
  closing.set(nodeId, head);
  try {
    await closeAfterMerge(fleetId, nodeId, head);
  } finally {
    if (closing.get(nodeId) === head) closing.delete(nodeId);
  }
}

/**
 * Once its work is squashed in (`head`), an agent made for the mission cleans up after itself: it stops with its own
 * sub-agents, which share its folder, and once they exited (their process trees hold the worktree), its worktree and
 * branch go (`missionRemoveAgent`, never forced). Only then do their nodes leave the canvas; its report stays on its
 * card and in the panel. Not while the merge queue moves it on, a sub-task is handed to it, one of its sub-agents is
 * at work, the user took its terminal over or it is at work itself a minute on: it stays open, and its runner hears
 * why, once for this head and reason (`leftOpen`); every merge takes the merged agents again, and tries again without
 * a word. What git refuses stays, and its Manager is told which and why. One at a time per agent (`cleanUpAfterMerge`).
 */
async function closeAfterMerge(fleetId: string, nodeId: string, head: string) {
  // Its Manager merges it at its report, while it still ends the turn it reported in: that turn is no new work.
  for (let waited = 0; (moving.has(nodeId) || atWork(nodeId)) && waited < MOVING_WAIT_MS; waited += MOVING_POLL_MS) {
    await new Promise((resolve) => setTimeout(resolve, MOVING_POLL_MS));
  }
  const record = nodesStore.getState().nodes[fleetId];
  const mission = missionOf(record);
  const member = mission?.members.find((m) => m.nodeId === nodeId);
  // Read again: anything may have changed while the queue held it.
  if (!record || mission?.state !== "en_cours" || !mission.project || !mission.slug || !member) return;
  // Its task handed to another meanwhile: its branch is the successor's to take in. Its lane may have work again since
  // (a hand-off, a task added during the wait): it stays, and the queue gives it that work.
  if (!member.merged || member.handedTo || member.squashed !== head || !closesAfterMerge(member)) return;
  if (laneNeeded(mission, member)) {
    void import("./queue").then(({ pumpQueue }) => pumpQueue(fleetId)).catch(() => undefined);
    return;
  }
  const m = t().merge;
  const runner = missionRunner(fleetId);
  const handed = moving.has(nodeId) || handingOver.has(nodeId) || member.brief !== undefined;
  // Nor while it is at work again (a message reached it since its report) or waiting for an answer: closed, it would lose what it is doing.
  const why = handed ? "handed" : hasSpawnedAtWork(nodeId) ? "subAgents" : takenOver(nodeId) ? "user" : atWork(nodeId) ? "atWork" : null;
  if (why) {
    // Each merge takes it again: its runner hears it once per head and reason, never at every merge.
    if (member.leftOpen?.head !== head || member.leftOpen.why !== why) {
      updateMember(fleetId, nodeId, { leftOpen: { head, why } });
      notify(runner, m.staysOpen(member.name, why));
    }
    return;
  }
  // From now on it takes no other sub-task (`reassign`).
  updateMember(fleetId, nodeId, { cleanedUp: true, leftOpen: undefined });
  const family = [nodeId, ...spawnedUnder(nodeId)];
  // Its stop is no crash to tell its Manager of (`./events`), and its card reads its report.
  nodesStore.getState().update(nodeId, { stoppedFinished: true });
  // Terminals and chats alike: a chat's agent is ended in the engine, its folder free as a terminal's once it exited.
  await endAgents(family);
  // Read again: the wait may have been long. A mission ended, cleaned up or another since (its slug and project, which
  // name the worktree and branch) leaves them to its own cleanup: this one's names may be another mission's by now.
  const now = missionOf(nodesStore.getState().nodes[fleetId]);
  if (now?.state !== "en_cours" || now.slug !== mission.slug || now.project !== mission.project) return;
  try {
    // git named a worktree taken over after the agent that made it (`worktreeOf`).
    const { kept, saved = [], moved = [] } = await missionRemoveAgent(mission.project, mission.slug, { name: member.worktreeOf ?? member.name, squashed: head });
    // A branch's name starts with `dummyplane/`: anything else kept is its worktree, which its nodes stand for.
    if (!kept.some((what) => !what.startsWith("dummyplane/"))) removeTeam(fleetId, record.workspaceId, undefined, family);
    // What it left uncommitted was committed on its branch, and what nothing makes again of its ignored files moved aside: said once, with where.
    const aside = saved.length > 0 || moved.length > 0 ? m.setAside(member.name, saved, moved) : "";
    if (kept.length > 0 || aside) notify(runner, `${kept.length > 0 ? m.kept(member.name, kept) : ""}${kept.length > 0 && aside ? " " : ""}${aside}`);
  } catch (error) {
    notify(runner, m.kept(member.name, [errorText(error)]));
  }
}

/**
 * What each agent merged before holds now (`missionProbe`), read all at once: `merge` takes every agent that reported
 * done, and most were in already, each costing the status of its worktree (a second, with its dependencies) when they
 * were merged one after another: 2 to 5.7 s a call in the log of 10 to 17 November, growing with the roster. An agent
 * whose branch is where its last merge left it needs no merge: `mergeMember` answers for it from this. A probe that
 * failed says nothing: every agent then goes through its own merge, as before.
 */
async function probeMerged(worktree: string, members: readonly Member[]): Promise<Map<string, Probe>> {
  const merged = members.filter((member) => member.squashed !== undefined);
  // One agent alone is no quicker for it: its merge reads the same.
  if (merged.length < 2) return new Map();
  try {
    const probes = await missionProbe(worktree, merged.map((member) => ({ path: member.worktree, branch: member.branch })));
    return new Map(merged.flatMap((member, i) => (probes[i] ? [[member.nodeId, probes[i]] as [string, Probe]] : [])));
  } catch {
    return new Map();
  }
}

/**
 * `merge`: the branches of the agents done since the last merge, and every agent it leaves out, with why: never a
 * silent skip. One fixing its own conflict is merged only once it reports again, or when `named` (the node of the
 * agent `merge` names): a retry while it resolves would undo its work mid-way.
 */
export async function mergeMission(fleetId: string, named?: string): Promise<string> {
  const m = t().merge;
  const mission = missionOf(nodesStore.getState().nodes[fleetId]);
  if (!mission?.worktree) return m.noBranch;
  // Merged ones too: a merge with nothing new is harmless, and new commits after a merge get in (final review H2).
  // A handed-over agent's branch goes in through its successor's (final review H3). One its merge closed is in, its
  // branch gone with it (`cleanUpAfterMerge`).
  // A shared worktree's agents are merged with their group, never one alone (`./groupCommit`).
  const done = mission.members.filter((m) => m.report?.status === "termine" && !m.handedTo && !m.cleanedUp && !m.shared);
  const fixing = done.filter((member) => member.nodeId !== named && conflictPending(member));
  const ready = done.filter((member) => !fixing.includes(member));
  // The groups nothing holds are committed and merged; the shared agents still left out are named, with why. Imported
  // late: it imports this module.
  const groups = mission.members.some((member) => member.shared) ? await import("./groupCommit").then(({ mergeGroups }) => mergeGroups(fleetId, named)) : { lines: [], left: [] };
  const left = [...unreported(mission), ...fixing.map(({ name }) => ({ name, how: m.fixing })), ...groups.left];
  // The shared agents whose group was merged before this call: counted with the agents already in.
  const sharedIn = mission.members.filter((member) => member.shared && member.report?.status === "termine" && !member.handedTo && countsMerged(mission, member)).length;
  if (ready.length === 0 && groups.lines.length === 0 && sharedIn === 0) return fixing.length === 0 && groups.left.length === 0 ? m.nothing(left) : m.notMerged(left);
  const probes = await probeMerged(mission.worktree, ready);
  const results = [];
  for (const member of ready) results.push(await mergeMember(fleetId, mission.worktree, member, probes.get(member.nodeId)));
  // What changed, line by line; the agents already in and unchanged, once, as a count: the answer does not grow with the roster.
  const lines = results.filter((result) => !result.quiet).map((result) => result.line);
  const quiet = results.length - lines.length + sharedIn;
  if (quiet > 0) lines.push(m.quiet(quiet));
  lines.push(...groups.lines);
  // Never a silent skip: every agent left out, with why.
  if (left.length > 0) lines.push(m.notMerged(left));
  return `${m.header(mission.branch ?? "")}\n${lines.join("\n")}`;
}

/** The cleanups under way, by fleet: a second caller joins the first instead of resetting the mission again behind it. */
const cleaning = new Map<string, Promise<MissionCleanup | string>>();

/** Whether the fleet's mission is being cleaned up now (`./cleanup.ts` answers "already under way"). */
export const cleaningNow = (fleetId: string) => cleaning.has(fleetId);

/** A team terminal the cleanup left open, and why (`./keptOpen`). */
export interface LeftOpen {
  name: string;
  why: OpenReason;
}

/** What a mission's cleanup did: git's answer (`missionCleanup`), and the team terminals it left open. */
export type MissionCleanup = Cleanup & { open: LeftOpen[] };

/**
 * The terminals of the mission's team: the agents made for it, and every sub-agent (spawn_agent) under its Manager or
 * one of its agents, which work in their folders, still on the canvas. Never
 * a linked agent, which went back to the user's project, nor the Manager, which goes with the cleanup.
 */
function teamTerminals(mission: Mission): string[] {
  const linked = new Set(mission.members.filter((m) => m.linked).map((m) => m.nodeId));
  const roots = [...(mission.manager ? [mission.manager] : []), ...mission.members.map((m) => m.nodeId).filter(Boolean)];
  const made = mission.members.filter((m) => !m.linked && m.nodeId).map((m) => m.nodeId);
  const nodes = nodesStore.getState().nodes;
  const ids = [...new Set([...made, ...roots.flatMap((root) => spawnedUnder(root))])];
  // One the user (or the mission's end) took off the canvas is closed already: its record only waits for an undo.
  return ids.filter((id) => id !== mission.manager && !linked.has(id) && terminalOf(nodes[id]) !== undefined && !isClosedNode(id));
}

/**
 * Closes the terminals `ids`, as the merge's own cleanup does (`cleanUpAfterMerge`): stopped, waited for (a process
 * tree holds its folder, and git keeps a worktree it is in), then off the canvas. Their stop is no crash to tell of.
 */
export async function closeTerminals(fleetId: string, ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return;
  for (const id of ids) nodesStore.getState().update(id, { stoppedFinished: true });
  // A chat's agent is ended in the engine; its node's removal lets its thread go (`closeChat`).
  await endAgents(ids);
  const workspaceId = nodesStore.getState().nodes[fleetId]?.workspaceId;
  if (workspaceId) removeTeam(fleetId, workspaceId, undefined, ids);
}

/**
 * The team's terminals that finished, stopped or were abandoned close; one that works, waits, is held by a dialog or
 * is still launching stays open (`keptOpen`), and so does the worktree its folder is in: what it is doing is not cut.
 */
async function closeTeam(fleetId: string, mission: Mission): Promise<{ open: (LeftOpen & { cwd?: string })[] }> {
  const nodes = nodesStore.getState().nodes;
  const open: (LeftOpen & { cwd?: string })[] = [];
  const closing: string[] = [];
  for (const id of teamTerminals(mission)) {
    const why = keptOpen(id);
    if (!why) closing.push(id);
    else open.push({ name: nodeNameOf(nodes[id]) || id, why, cwd: terminalOf(nodes[id])?.cwd });
  }
  await closeTerminals(fleetId, closing);
  return { open };
}

/**
 * "Clean up the mission", the panel's button and the Fleet's own cleanup (`./cleanup.ts`) alike, which never loses
 * work: the team's terminals that are done close (`closeTeam`), its Manager with them; then each worktree goes, its
 * uncommitted work committed first on its own branch, and each branch whose work is all on the user's branch is
 * deleted, the others kept, with why (`missionCleanup`); the fleet is free again. The mission stays finished while git
 * works: a call made in that time (a click meanwhile, the Fleet's two calls in one turn) is the one under way, never a
 * second reset that would blank a plan drafted since the first.
 */
export function cleanMission(fleetId: string): Promise<MissionCleanup | string> {
  const under = cleaning.get(fleetId);
  if (under) return under;
  const run = cleanMissionNow(fleetId).finally(() => cleaning.delete(fleetId));
  cleaning.set(fleetId, run);
  return run;
}

async function cleanMissionNow(fleetId: string): Promise<MissionCleanup | string> {
  const mission = missionOf(nodesStore.getState().nodes[fleetId]);
  if (mission?.state !== "terminee") return t().launch.notFinished;
  // A night's length is that night's absence, no setting for the next mission; the fleet's session goes back to its day.
  const next: Mission = { ...NEW_MISSION, maxAgents: mission.maxAgents };
  if (mission.overnight) void nightSession(fleetId, { linear: false }).catch((error: unknown) => console.warn("fleet session not restored after the night", error));
  // The router's switch is a setting like Max agents: the next mission keeps it as set, on or off, or following Settings.
  if (mission.router !== undefined) next.router = mission.router;
  try {
    const { open } = await closeTeam(fleetId, mission);
    // Its Manager goes with it; its board stays, still the Fleet's: the next mission runs on it.
    removeManager(fleetId);
    const why = messages(missionMessages).openWhy;
    const held = [
      ...open.flatMap(({ name, why: reason, cwd }) => (cwd ? [{ path: cwd, why: `${name} left open: ${why[reason]}` }] : [])),
      // A shared worktree dummyPlane never committed keeps its agents' work as it is, uncommitted: it stays, named.
      ...uncommittedGroups(mission, messages(missionMessages).sharedUncommitted),
    ];
    const left = open.map(({ name, why: reason }) => ({ name, why: reason }));
    const done = mission.project && mission.slug ? await missionCleanup(mission.project, mission.slug, worktreeOwners(mission), mission.base, held) : { removed: [], kept: [] };
    return { ...done, open: left };
  } catch (error) {
    return errorText(error);
  } finally {
    // Freed even when git fails (project moved, worktrees removed by hand): never stuck "finished" (final review H2).
    nodesStore.getState().update(fleetId, { mission: next });
  }
}

/**
 * A new agent made for `mission` (a reassign's, the queue's) that ended while it was created: stopped and off the
 * canvas, as the end took the agents made for it, never a member, its sub-task never typed, so no longer launching
 * (it would count as at work). Its worktree goes with the mission's cleanup, as a member's; a mission cleaned up
 * meanwhile, or whose cleanup is under way (its list made), takes it back itself, never forced: once its terminal
 * exited (`waitForExit`, bounded), as its process tree holds the worktree as its folder until then and git would keep
 * it. What the discard leaves in place, or why it failed, goes to the log.
 */
export function leftBehind(fleetId: string, mission: Mission, made: Member) {
  // A chat's agent ends before its node goes (`endAgents`), a terminal's process is killed: its worktree waits for either.
  const stopped = endAgents([made.nodeId]);
  markLaunching(made.nodeId, false);
  const workspaceId = nodesStore.getState().nodes[fleetId]?.workspaceId;
  if (workspaceId) removeTeam(fleetId, workspaceId, undefined, [made.nodeId]);
  const ended = missionOf(nodesStore.getState().nodes[fleetId]);
  if (ended?.state === "terminee" && ended.slug === mission.slug && !cleaning.has(fleetId)) {
    setMission(fleetId, { strays: [...(ended.strays ?? []), made.name] });
    return;
  }
  const project = mission.project;
  // A worktree it took over holds the previous agent's work: it goes with the mission's cleanup, under that agent's name.
  if (!project || made.worktreeOf) return;
  void stopped
    .then(() => missionDiscard(project, [{ slug: made.name, branch: made.branch, path: made.worktree }]))
    .then(({ kept }) => {
      if (kept.length > 0) console.warn(`worktree of ${made.name}, left behind by the mission's end, not discarded`, kept);
    })
    .catch((error: unknown) => console.warn(`worktree of ${made.name}, left behind by the mission's end, not discarded`, error));
}

/**
 * A new agent for a sub-task (handed over, or from the queue): its worktree,
 * cut from the mission's branch, its terminal in the sub-task's group or the
 * mission's, started now. A member of the mission from then on, so that
 * `endMission` closes it and `cleanMission` removes its worktree. Taking over
 * from a member (`takeOver`), it opens in that member's worktree, on its branch,
 * where its work is, committed or not, instead of a new one.
 */
export async function newMember(fleetId: string, workspaceId: string, mission: Mission, task: SubTask, takeOver?: Member): Promise<Member | string> {
  if (!mission.project || !mission.slug) return t().launch.noFolder;
  // A task of a phase not open starts in no new terminal, whichever path asks (the queue, reassign, a new group's).
  const held = phaseHold(mission, task);
  if (held) return t().phases.heldStart(task.title, held);
  const { frames } = workspaceCanvas(workspaceId);
  // The sub-task's group if it still exists, else the mission's.
  const chosen = frames.find((f) => f.id === task.group?.id);
  const frame = chosen ?? frames.find((f) => f.id === mission.frameId);
  // Under a Manager, named as its team is: from the group they stand in.
  const team = mission.manager && !chosen ? groupOf(frames, mission.manager) : null;
  const pantheon = (team ?? frame)?.group?.pantheon ?? pantheonForNewGroup(workspaceId);
  // A closed member's name is free on the canvas, not in git: its branch is still there.
  const name = nextName(pantheon, [...namesInWorkspace(workspaceId), ...mission.members.map((m) => m.name)]);
  // A shared role's task starts in its role and phase's open group (`./sharedGroups`): nothing is made, nor copied.
  const group = takeOver ? undefined : openGroupFor(mission, task);
  // git named the worktree and branch after the agent that made them: its name goes along to whoever takes them over, or joins them.
  const worktreeOf = takeOver ? (takeOver.worktreeOf ?? takeOver.name) : group?.owner;
  // Its sub-task's preset, read now, before its worktree: that takes only the skills the preset turns on. One deleted since the plan is said once the agent is made.
  const preset: TeamPreset = task.preset ? await teamPreset(fleetId, task) : {};
  let tree: Worktree;
  // A worktree it takes over exists: nothing is copied into it.
  if (takeOver && worktreeOf) tree = { slug: worktreeOf, branch: takeOver.branch, path: takeOver.worktree };
  else if (group) tree = { slug: group.owner, branch: group.branch, path: group.worktree };
  else {
    try {
      tree = await missionAddAgent(mission.project, mission.slug, name, ...copyArgs(preset));
    } catch (error) {
      return errorText(error);
    }
  }
  const model = preset.model ?? teamModel(fleetId, mission, task);
  const kit = teamKit(fleetId, preset);
  let nodeId: string | null = null;
  if (mission.manager && !chosen) {
    // Under its Manager: one more of its sub-agents, in its tree. It arrives on its own, never taking the view nor the keyboard.
    const payload = await teamPayload(teamAgent(fleetId), name, tree.path, preset, model, mission.permission, kit);
    nodeId = await addTeamMember(workspaceId, mission.manager, payload, task.title, quietly("mission"));
    if (nodeId) reflowTeam(workspaceId, mission.manager);
  } else if (frame) {
    // A queue's or a handover's agent arrives on its own, whenever a seat frees up: it never takes the view nor the keyboard.
    nodeId = await addTerminal(workspaceId, await teamPayload(teamAgent(fleetId), name, tree.path, preset, model, mission.permission, kit), frameCenter(frame), frame.id, quietly("mission"));
  } else {
    // A mission run the old way, with no Manager (saved before Managers): its group's staffing opens terminals, as it did.
    const group = await launchGroup(
      { name: `Mission ${mission.name}`, role: "general", agents: [teamAgent(fleetId)] },
      defaultLaunchOptions(),
      besideFleet(fleetId, workspaceId, 1),
      {
        pantheon,
        names: [name],
        cwds: [tree.path],
        models: [payloadModel(preset, model)],
        permission: mission.permission,
        ...(kit.extensions ? { extensions: kit.extensions } : {}),
        ...(kit.presetId ? { presetIds: [kit.presetId] } : {}),
        ...(kit.addDirs ? { addDirs: kit.addDirs } : {}),
        workspaceId,
      },
      quietly("mission"),
    );
    if (group) {
      nodeId = group.nodeIds[0];
      linkFleet(fleetId, group.frameId);
      setMission(fleetId, { frameId: group.frameId });
    }
  }
  if (!nodeId) {
    // One taken over holds the previous agent's work: it stays.
    if (!worktreeOf) await missionDiscard(mission.project, [tree]).catch(() => undefined);
    return t().reassign.createFailed;
  }
  if (preset.gone) notify(missionRunner(fleetId), presetGone(name, task.title, preset.gone));
  return {
    nodeId,
    name,
    task: task.title,
    budgetMin: task.budgetMin,
    linked: false,
    branch: tree.branch,
    worktree: tree.path,
    ...(worktreeOf ? { worktreeOf } : {}),
    // What a merge of that branch took in already: the next one takes only what came after (`mergeMember`).
    ...(takeOver?.squashed ? { squashed: takeOver.squashed } : {}),
    ...(model ? { model } : {}),
    ...(chosen ? { group: chosen.id } : {}),
    ...(groupKeyOf(task) ? { shared: true as const } : {}),
    // Taking a stopped agent's place, it serves that agent's lane; else its task's.
    ...(takeOver?.lane ? { lane: takeOver.lane, ...(takeOver.level ? { level: takeOver.level } : {}) } : laneFields(task)),
  };
}

/** What a new member of `task`'s lane keeps (`./lanes`): the lane it serves, and the level it starts on. */
export function laneFields(task: SubTask): Pick<Member, "lane" | "level"> {
  const lane = laneOf(task);
  return lane ? { lane: lane.name, ...(task.level ? { level: task.level } : {}) } : {};
}

/**
 * A member that reported (or handed its own task on, `Member.handedOff`) takes `task` in its own terminal: its record
 * rewritten for it, its last task kept (`done` once finished and merged, `past` once reported). Shared by `reassign` to
 * a member and by a lane's next task (`./queue`). Whether its session sleeps and must wake first
 * (`@/agents/finishedStop`); null when its terminal is stopped otherwise: it would only "not start" a minute later.
 */
export function takeUp(found: Member, task: SubTask): { to: Member; asleep: boolean } | null {
  // A chat never sleeps on dummyPlane's side: the engine resumes its agent at its next line. Only a closed one cannot take it.
  const chat = isChat(found.nodeId);
  const asleep = !chat && (wakingUp(found.nodeId) !== undefined || wakeable(found.nodeId));
  if (chat ? isClosedNode(found.nodeId) : !isRunning(found.nodeId) && !asleep) return null;
  const finished = found.report?.status === "termine";
  return {
    asleep,
    to: {
      ...found,
      task: task.title,
      budgetMin: task.budgetMin,
      extraMin: undefined,
      overdue: undefined,
      nearTold: undefined,
      pausedMs: undefined,
      report: undefined,
      sentAt: undefined,
      // Its new sub-task's text is `assign`'s to record: none of an older one may be typed while it is handed over.
      brief: undefined,
      merged: undefined,
      leftOpen: undefined,
      conflictAt: undefined,
      // Given a task again, it is no longer the one that left its own.
      abandoned: undefined,
      handedOff: undefined,
      done: finished ? [...(found.done ?? []), found.task] : found.done,
      past: found.report ? [...(found.past ?? []), pastTask(found, found.report)] : found.past,
    },
  };
}

/** A member `takeUp` found asleep starts again on its conversation: once it holds its task, so its start finds it waiting to be typed. */
export const wakeFor = (nodeId: string): Promise<void> => (isChat(nodeId) ? Promise.resolve() : (wakingUp(nodeId) ?? wakeFinished(nodeId)).then(() => undefined));

/**
 * `reassign`: to a member who reported, or to a new agent; it gets the previous one's report and branch. A member keeps
 * its own kit: `keptKit` names the sub-task's preset it does not run, which only a new agent starts from.
 */
export async function reassignTask(fleetId: string, fromNodeId: string, target: string): Promise<{ name: string; keptKit?: string } | string> {
  const r = t().reassign;
  const record = nodesStore.getState().nodes[fleetId];
  const mission = missionOf(record);
  if (!record || mission?.state !== "en_cours") return r.noMission;
  const open = reassignable(mission);
  const from = open.find((m) => m.nodeId === fromNodeId);
  const task = mission.plan?.find((s) => s.title === from?.task);
  if (!from || !task) {
    // The titles it takes, as `reassign` names them, so that the call can be made again right.
    const titles = open.map((m) => m.task);
    const holder = mission.members.find((m) => m.nodeId === fromNodeId);
    // A task `next_task` abandoned stays with its agent's report: nobody takes it over.
    return holder?.abandoned ? r.abandoned(holder.task, titles) : t().fleet.noSubtask(holder?.task ?? "", titles);
  }
  // Its phase not open (`./phases`): nobody takes it up before it opens.
  const held = phaseHold(mission, task);
  if (held) return t().phases.heldStart(task.title, held);
  let to: Member;
  let keptKit: string | undefined;
  // A finished member dummyPlane stopped to free its memory starts again on its conversation for the sub-task (`@/agents/finishedStop`).
  let asleep = false;
  // A new agent in the holder's worktree, on its branch: its work, committed or not, is there to go on with.
  let inPlace = false;
  // What its agent is told of the dependencies: only one in a worktree made new for it has none installed.
  let setup = "";
  if (sameName(target, NEW_AGENT)) {
    if (!canvasKnown(fleetId)) return r.hidden;
    // A shared worktree its group committed takes no more work: the new agent starts in an open group, or a new one.
    const closed = from.shared === true && groupClosedOf(mission, from);
    inPlace = takesOver(from) && !closed;
    const lookingUp = inPlace ? undefined : newWorktreeLine(fleetId, record.workspaceId);
    // Max agents caps the agents at work, not the team: those who reported or handed over count no more. From an
    // agent at work, the new one takes its seat: only from one holding none would it be one more.
    const seated = hasSeat(mission, from.nodeId);
    if (!seated && activeCount(fleetId, mission) >= mission.maxAgents) return r.newTeamFull(task.title, seatsOf(fleetId, mission));
    // Its seat is held while it is created, in turn with the queue's new agents: no name nor seat twice. The one it
    // replaces gives it its own: counted once, not twice, so a report meanwhile frees a seat the queue can fill.
    holdSeat(fleetId, `reassign:${task.title}`);
    if (seated) handingOver.add(from.nodeId);
    let made: Member | string;
    try {
      made = await oneAtATime(fleetId, () => newMember(fleetId, record.workspaceId, missionOf(nodesStore.getState().nodes[fleetId]) ?? mission, task, inPlace ? from : undefined));
      // Still holding its seat: between the seat freed and the member counted nothing may wait (the queue would start one agent too many).
      // Joined in a shared worktree, it installs nothing: only that worktree's maker does.
      if (typeof made !== "string") setup = inPlace ? "" : setupLine(made, (await lookingUp) ?? "");
    } finally {
      freeSeat(fleetId, `reassign:${task.title}`);
      handingOver.delete(from.nodeId);
    }
    if (typeof made === "string") return made;
    // Stopped or ended meanwhile, as in the queue: its team is gone, this one would sit idle in its worktree, and a
    // mission no longer running takes no member, nor pauses its linked agent gone back to the project.
    if (missionOf(nodesStore.getState().nodes[fleetId])?.state !== "en_cours") {
      leftBehind(fleetId, mission, made);
      return r.noMission;
    }
    to = made;
  } else {
    const found = mission.members.find((m) => sameName(m.name, target) && m.nodeId !== from.nodeId && !m.handedTo);
    // The agents it could name, so that the call can be made again right (an agent that has reported is the only one to take it).
    if (!found) return r.notOther(target, mission.members.filter((m) => m.nodeId !== from.nodeId && !m.handedTo && m.report).map((m) => m.name));
    // A shared role's task, or an agent of a shared worktree: the work is a group's, in a worktree another agent's is not.
    if (task.role?.shared || found.shared) return r.sharedToNew(found.name, task.title);
    // One that handed its own task on (`hand_off` own) is free too, with no report.
    if (!found.report && !found.handedOff) return r.notDone(found.name);
    // Its merge closed it, its worktree gone (`cleanUpAfterMerge`).
    if (found.cleanedUp) return r.cleanedUp(found.name);
    const taken = takeUp(found, task);
    // Any other stopped session would only say "did not start" a minute later.
    if (!taken) return r.targetStopped(found.name);
    asleep = taken.asleep;
    // Its entry takes the new sub-task: its finished work must be in the mission's branch first (final review H3).
    const finished = found.report?.status === "termine";
    // An agent its merge will close takes no other sub-task: its next one goes to a new agent.
    if (finished && !found.merged) return closesAfterMerge(found) ? r.notMergedCloses(found.name, found.task) : r.notMerged(found.name, found.task);
    // Back to work, it takes a seat: one more, unless it or the agent it takes over from holds one now, which it frees.
    const addsSeat = !hasSeat(mission, found.nodeId) && !hasSeat(mission, from.nodeId);
    if (addsSeat && activeCount(fleetId, mission) >= mission.maxAgents) return r.targetTeamFull(found.name, task.title, seatsOf(fleetId, mission));
    // Its terminal runs the kit it was made with: the sub-task's preset is a new agent's, and its runner hears so.
    if (task.preset && terminalOf(nodesStore.getState().nodes[found.nodeId])?.presetId !== task.preset.id) keptKit = task.preset.name;
    to = taken.to;
  }
  // Its new holder of a typed mission is told the task's role, folders and commit rule (`./fleetType`).
  const typed = typedFleet(fleetId) ? await fleetTypeOf(fleetId) : GENERIC_READ;
  const latest = missionOf(nodesStore.getState().nodes[fleetId]) ?? mission;
  const members = latest.members.map((m) => (m.nodeId === from.nodeId ? { ...m, handedTo: to.name } : m.nodeId === to.nodeId ? to : m));
  setMission(fleetId, { members: members.some((m) => m.nodeId === to.nodeId) ? members : [...members, to] });
  void reassignMissionCard(fleetId, latest.plan, task.title, to.name).catch(() => undefined);
  if (inPlace) {
    // Its folder is its successor's now: its shell goes, and "Resume all" leaves it stopped (`@/agents/resumable`).
    nodesStore.getState().update(from.nodeId, { stoppedFinished: true });
    stopAgent(from.nodeId);
  }
  if (isChat(from.nodeId)) {
    // A chat is stopped in the engine, then told: its line goes in turn with its others, and its queue goes on after it.
    if (!inPlace) void handAwayChat(fleetId, from, to.name);
  } else {
    // The previous agent stops: its sub-task is another's now (final review H3).
    await pauseAgents([from.nodeId], "app").catch(() => 0);
  }
  // One taken over is at its shell at most, being stopped: a line would run there as a command.
  if (!isChat(from.nodeId) && !inPlace && isRunning(from.nodeId)) {
    const runner = missionRunner(fleetId);
    void ptySendLine(from.nodeId, t().lines.handedAway(from.task, to.name)).then(
      () => talk(runner, from.nodeId),
      () => undefined,
    );
  }
  // Started again once it holds the sub-task: its relaunch's start finds it waiting to be typed, not a stopped member to tell of.
  const restarted = asleep ? wakeFor(to.nodeId) : undefined;
  const note = typedBriefNote(typed, latest, task, teamAgent(fleetId));
  // Joined in its group's worktree, it goes on from the work there, as in place.
  const handover = handoverText(from, inPlace || (to.shared === true && to.branch === from.branch), sharesWorktree(task.role));
  void assign(fleetId, to, withTicketNote(fleetId, mission, withTeamNote(latest, subTaskText(mission.name ?? "", task, to.branch, handover, setup, note), to), task), restarted);
  return { name: to.name, ...(keptKit ? { keptKit } : {}) };
}

/**
 * A chat whose sub-task went to `to` stops its run (`stopChat`, which holds its queue) and hears it, then its queue goes
 * on with that line first: the terminal's interrupt and typed line, through the chat's line path.
 */
async function handAwayChat(fleetId: string, from: Member, to: string): Promise<void> {
  // Only a run under way is stopped: a queue held with nothing to resume would read as an error in the chat.
  const working = agentActivityStore.getState().activities[from.nodeId]?.activity === "working";
  try {
    if (working) await stopChat(from.nodeId, "app");
    await chatLine(from.nodeId, t().lines.handedAway(from.task, to), lineIds());
    talk(missionRunner(fleetId), from.nodeId);
    if (working) await resumeQueue(from.nodeId);
  } catch (error) {
    console.warn(`${from.name} not told its sub-task went to ${to}`, error);
  }
}

/** Whether the shared member `member`'s group takes no more work: committed, or its commit under way (`./sharedGroups`). */
function groupClosedOf(mission: Mission, member: Member): boolean {
  const group = groupOfMember(mission, member);
  return group !== undefined && groupClosed(group);
}

/**
 * Whether a new agent takes over `from`'s worktree and branch: its agent stopped (dummyPlane restarted, its terminal
 * died or was stopped) before it finished, its work still in its worktree. One at work keeps its own, and its
 * successor starts from the mission's branch; one finished or merged has nothing left there to go on with.
 */
function takesOver(from: Member): boolean {
  return agentState(from.nodeId) === "arrêté" && !isRestarting(from.nodeId) && from.report?.status !== "termine" && !from.merged && !from.cleanedUp;
}
