import { talk } from "@/agents/talkWires";
import { AGENTS } from "@/agents/catalog";
import { sceneAccess } from "@/agents/sceneAccess";
import { lineage, onMissionTeam } from "@/agents/missionTeam";
import { fleetLinks, fleetsOf } from "@/agents/wires";
import { framesFromScene } from "@/canvas/groups";
import { messages } from "@/i18n";
import { missionBoard } from "@/kanban/fleetBoards";
import { notify } from "@/mission/events";
import { fleetNameOf } from "@/mission/manager";
import { nightMin, oneLine, sameName, type HandOffRecord, type Mission, type QueuedTask } from "@/mission/mission";
import { pumpQueue } from "@/mission/queue";
import { handOffChain, laneOf, laneOfTitle, laneNames, MAX_HANDOFFS, memberLane, plannedTask, sameLane } from "@/mission/lanes";
import { isLane, laneTarget, retargeted, type LaneTarget } from "@/mission/laneTarget";
import { handedPhases, roleOutOfPhase } from "@/mission/phases";
import { missionMerge, missionProbe } from "@/ipc/mission";
import { oneMergeAtATime } from "@/mission/launch";
import { memberOf, missionRunner, setMission, updateMember } from "@/mission/store";
import { moveCardWithGithub } from "@/kanban/github";
import { todoColumnOf } from "@/kanban/missionLink";
import { missionFolder } from "@/mission/folder";
import { isManagerNode } from "@/store/nodes";
import { fellText, routerLevels, unroutedText, type Unrouted } from "@/agents/spawnModel";
import { levelsRequired, teamAgent, teamRoute } from "@/mission/teamModel";
import { modelLabel, readLevel, type Level } from "@/mission/router";
import { missionRouterOn } from "@/mission/routerState";
import { agentState, isFleetClosed, missionOf } from "@/mission/store";
import { nodesStore, sessionOf, terminalOf } from "@/store/nodes";
import { isRunning } from "@/store/terminalStatus";
import { refused, said, type ToolResult } from "./agentTools";
import { enqueueTasks } from "./fleetTools";
import { agentMessages } from "./messages";
import { outAgentState, outLevel } from "./protocol";

/**
 * An agent the user wired to a Fleet hands it a task: `hand_off`. While the Fleet's mission runs, the task joins the
 * mission's queue as `add_tasks` does (a card in the board's to-do column, a new agent when a seat frees up);
 * otherwise it is typed to the Fleet, which plans it. The Fleet is told once. A mission's team never reaches its
 * Fleet this way: the Fleet hears nothing of it but the mission's end.
 */

const t = () => messages(agentMessages);

const MAX_TITLE = 60;
/** The minutes of a handed-off task whose agent gave none. */
const DEFAULT_BUDGET_MIN = 30;

const nameOf = (nodeId: string) => {
  const payload = terminalOf(nodesStore.getState().nodes[nodeId]);
  return payload ? payload.name || AGENTS[payload.agent].label : "An agent";
};

/**
 * The Fleets the user wired `nodeId` to, directly or through a group: read from its workspace's scene, on screen or
 * stored. Empty for a mission's team, and for a Fleet's own sub-agent (it reports to the Fleet); null when that scene was never read.
 */
export function commandingFleets(nodeId: string): string[] | null {
  const nodes = nodesStore.getState().nodes;
  const record = nodes[nodeId];
  const scene = record?.kind === "terminal" ? sceneAccess(record.workspaceId) : null;
  if (!scene) return null;
  if (onMissionTeam(nodeId)) return [];
  const line = lineage(nodeId);
  const elements = scene.elements();
  return fleetsOf(nodeId, fleetLinks(elements), framesFromScene(elements)).filter((id) => nodes[id]?.kind === "fleet" && !line.includes(id));
}

/**
 * hand_off's spec: listed to every ordinary agent, wired to a Fleet or not. The client reads tools/list once per
 * session and dummyPlane's MCP server cannot tell it the list changed, so a tool listed only once a wire exists
 * stayed missing for an agent the user linked afterwards. Unlinked, the call is refused and says how to link
 * (`fleetOf`). Never listed to a Fleet, nor to a Manager or a mission's team: they cannot hand off.
 */
export function handOffTools(nodeId: string) {
  // Listed to a mission's team too (docs/design/fleets.md, "Hand-off inside the team"): its tool list is read once,
  // maybe before dummyPlane recorded it as a member, so the call decides. Never to a Manager, which hands nothing on.
  if (nodesStore.getState().nodes[nodeId]?.kind !== "terminal" || isManagerNode(nodeId)) return [];
  const d = t().tools;
  return [
    {
      name: "hand_off",
      description: d.handOff,
      inputSchema: {
        type: "object",
        properties: {
          title: { type: "string", maxLength: MAX_TITLE },
          brief: { type: "string", description: d.handOffBrief },
          budget_min: { type: "integer", minimum: 1, description: d.handOffBudget },
          level: { type: "string", enum: ["low", "medium", "high", "extreme"], description: d.handOffLevel(routerLevels()) },
          fleet: { type: "string", description: d.handOffFleet },
          to: { type: "string", description: d.handOffTo },
          why: { type: "string", description: d.handOffWhy },
          own: { type: "boolean", description: d.handOffOwn },
        },
      },
    },
  ];
}

/** The Fleets that command `nodeId`, as `linked_agents` lists them: relation "fleet". */
export function fleetPeers(nodeId: string): { name: string; id: string; state: string; relation: "fleet" }[] {
  return (commandingFleets(nodeId) ?? []).map((id) => ({ name: fleetNameOf(id), id, state: outAgentState(agentState(id)), relation: "fleet" }));
}

/** The Fleet that commands `nodeId` and that `raw` names, by id or by name; undefined when none. */
export function fleetNamed(nodeId: string, raw: unknown): string | undefined {
  const name = typeof raw === "string" ? raw.trim() : "";
  if (!name) return undefined;
  const fleets = commandingFleets(nodeId) ?? [];
  return fleets.find((id) => id === name) ?? fleets.find((id) => sameName(fleetNameOf(id), name));
}

/** `message_agent` to the Fleet that commands the caller: typed into the Fleet's terminal, with no answer to wait for. */
export function messageFleet(nodeId: string, fleetId: string, raw: unknown): ToolResult {
  const h = t().handOff;
  const text = typeof raw === "string" ? oneLine(raw) : "";
  if (!text) return refused(h.nothingToSend);
  const fleet = fleetNameOf(fleetId);
  if (!sessionOf(nodesStore.getState().nodes[fleetId]) || !isRunning(fleetId)) return refused(h.stopped(fleet));
  notify(fleetId, h.messageLine(nameOf(nodeId), text));
  talk(nodeId, fleetId);
  return said(h.messageSent(fleet));
}

/** The Fleet `hand_off` goes to: the only one, or the one `raw` names; else why none. */
function fleetOf(nodeId: string, raw: unknown): string | ToolResult {
  const h = t().handOff;
  const fleets = commandingFleets(nodeId);
  if (fleets === null) return refused(h.noCanvas);
  if (onMissionTeam(nodeId)) return refused(h.team);
  if (fleets.length === 0) return refused(h.notLinked);
  const names = fleets.map(fleetNameOf).join(", ");
  const named = typeof raw === "string" ? raw.trim() : "";
  if (!named) return fleets.length === 1 ? fleets[0] : refused(h.whichFleet(names));
  return fleetNamed(nodeId, named) ?? refused(h.noSuchFleet(named, names));
}

/** The note a handed-off task's card gets besides its brief: who handed it over. */
function noteCard(fleetId: string, cardId: string, from: string) {
  const found = missionBoard(fleetId);
  const card = found?.board.cards[cardId];
  if (!found || !card) return;
  const notes = [card.notes, t().handOff.cardNote(from)].filter(Boolean).join("\n\n");
  nodesStore.getState().update(found.nodeId, { cards: { ...found.board.cards, [cardId]: { ...card, notes } } });
}

/** The task as `add_tasks` reads it: a budget and, where the model router picks the team's model, a level, both by default. */
function queuedItem(fleetId: string, mission: Mission, args: Record<string, unknown>) {
  const night = nightMin(mission);
  const budget = args.budget_min ?? Math.max(1, Math.min(DEFAULT_BUDGET_MIN, night ?? DEFAULT_BUDGET_MIN));
  const level = args.niveau ?? (levelsRequired(fleetId, mission) ? "moyen" : undefined);
  return { titre: args.titre, consigne: args.consigne, budget_min: budget, ...(level === undefined ? {} : { niveau: level }) };
}

/**
 * What the caller hears of the model its queued task's new agent starts on (`@/mission/launch` teamModel): the one
 * its level picks on the team's CLI, medium when it gave none; or why its level picks none (the Fleet's switch,
 * Settings, no model for it on that CLI). Nothing when the task has no level.
 */
function queuedModelNote(nodeId: string, fleetId: string, mission: Mission, level: Level | undefined, given: boolean): string {
  if (!level) return "";
  const h = t().handOff;
  const cli = teamAgent(fleetId);
  const on = missionRouterOn(mission);
  const routed = on ? teamRoute(cli, level) : undefined;
  const model = routed?.model;
  // A rung that sends the level to another agent: the team keeps its CLI, and the caller hears it.
  const fell = routed?.fell ? ` ${fellText(routed.fell, level, cli, model, true)}` : "";
  if (model) return h.queuedModel(modelLabel(model), given ? t().spawn.byLevel(outLevel(level)) : t().spawn.byDefault) + fell;
  if (fell) return fell;
  // The mission's router is its Fleet's switch when set, else Settings'.
  const reason: Unrouted = on ? { cli } : { off: true, at: mission.router === false ? fleetId : undefined };
  return h.queuedUnrouted(outLevel(level), unroutedText(reason, level, nodeId), AGENTS[cli].label);
}

/**
 * `hand_off`: a task for the Fleet the caller is wired to. The caller learns where it went, or why it was not taken.
 * Its arguments are as `./protocol.ts` hands them: titre, consigne, budget_min, niveau, fleet.
 */
export function handOffTool(nodeId: string, args: Record<string, unknown>): ToolResult | Promise<ToolResult> {
  const h = t().handOff;
  // An agent of a running mission's team hands work to a lane or a teammate of its own mission.
  const team = memberOf(nodeId, { evenUnsent: true });
  if (team && !team.member.handedTo) return teamHandOff(nodeId, team.fleetId, args);
  const target = fleetOf(nodeId, args.fleet);
  if (typeof target !== "string") return target;
  const fleetId = target;
  const mission = missionOf(nodesStore.getState().nodes[fleetId]);
  if (!mission || isFleetClosed(fleetId)) return refused(h.gone(fleetNameOf(fleetId)));
  const title = typeof args.titre === "string" ? oneLine(args.titre) : "";
  if (!title || title.length > MAX_TITLE) return refused(h.titleMissing(MAX_TITLE));
  const brief = typeof args.consigne === "string" ? args.consigne.trim() : "";
  if (!brief) return refused(h.briefMissing);
  const fleet = fleetNameOf(fleetId);
  const from = nameOf(nodeId);
  if (mission.state === "terminee") return refused(h.finished(fleet));
  if (mission.state === "en_cours" || mission.state === "lancement") {
    // Its own queue, as the Fleet's add_tasks: the title, the brief, a budget and a level; it becomes a card, and a seat frees up for it.
    const added = enqueueTasks(fleetId, mission, { tasks: [queuedItem(fleetId, mission, { ...args, titre: title, consigne: brief })] }, from);
    if (typeof added === "string") return refused(added);
    const task = added.tasks[0];
    if (task.card) noteCard(fleetId, task.card, from);
    talk(nodeId, fleetId);
    notify(fleetId, h.queuedLine(from, task.title, task.card, added.queue.length));
    const { latest } = added;
    // Told as the Fleet's own add_tasks tells it: the board runs under its Manager.
    if (latest.state === "en_cours" && latest.manager && latest.board) {
      talk(fleetId, latest.board);
      talk(latest.board, latest.manager);
      notify(latest.manager, h.cardLine(from, fleet, task.title));
    }
    void pumpQueue(fleetId);
    const model = queuedModelNote(nodeId, fleetId, latest, task.level, readLevel(args.niveau) !== undefined);
    return said(h.queued(task.title, task.card, added.queue.length) + model + (isRunning(fleetId) ? "" : h.queuedStopped(fleet)));
  }
  // No mission yet: the Fleet plans it.
  if (!sessionOf(nodesStore.getState().nodes[fleetId]) || !isRunning(fleetId)) return refused(h.stopped(fleet));
  const level = readLevel(args.niveau);
  const extra = [typeof args.budget_min === "number" ? ` Budget: ${args.budget_min} min.` : "", level ? ` Level: ${outLevel(level)}.` : ""].join("");
  notify(fleetId, h.planLine(from, title, oneLine(brief), extra));
  talk(nodeId, fleetId);
  return said(h.sent(fleet));
}

// --- Inside a mission's team: hand work to a lane or a teammate (docs/design/fleets.md, "Hand-off inside the team") ---

/** The teammates of `self` as a refusal lists them: "Thor (lane api), Loki". */
function teammatesText(mission: Mission, self: string): string {
  return mission.members
    .filter((m) => m.nodeId !== self && !m.handedTo && !m.cleanedUp && (!m.abandoned || m.handedOff))
    .map((m) => {
      const lane = memberLane(mission, m);
      return lane ? `${m.name} (lane ${lane})` : m.name;
    })
    .join(", ");
}

/**
 * Where `to` sends the task: a teammate's lane (one without a lane gets a lane of its own name: that teammate then
 * serves it), else a lane by name. The teammate named, if one was.
 */
async function resolveTo(fleetId: string, mission: Mission, self: string, to: string): Promise<{ target: LaneTarget; teammate?: string; adopt?: string } | ToolResult> {
  const h = t().handOff;
  const mate = mission.members.find((m) => m.nodeId !== self && !m.handedTo && !m.cleanedUp && sameName(m.name, to));
  if (mate) {
    const lane = memberLane(mission, mate);
    // A solo teammate: the lane is its own from now on, once the hand-off is made (`adopt`).
    if (!lane) return { target: { name: mate.name }, teammate: mate.name, adopt: mate.nodeId };
    const found = await laneTarget(fleetId, mission, lane);
    return { target: isLane(found) ? found : { name: lane }, teammate: mate.name };
  }
  const found = await laneTarget(fleetId, mission, to);
  if (isLane(found)) return { target: found };
  if (found.why === "unread") return refused(h.rosterUnread);
  return refused(h.noLane(to, found.lanes.join(", "), teammatesText(mission, self)));
}

/** The card of a task handed on: its lane as its tag, the hand-off in its notes; back at the top of To do when `toTop`. */
function noteHandOff(fleetId: string, task: QueuedTask, handoff: HandOffRecord, toTop: boolean) {
  const found = missionBoard(fleetId);
  const card = task.card ? found?.board.cards[task.card] : undefined;
  if (!found || !card || !task.card) return;
  const lane = laneOf(task)?.name;
  const notes = [card.notes, t().handOff.teamCardNote(handoff.from, handoff.to, handoff.why)].filter(Boolean).join("\n\n");
  const { agent: _agent, agentStatus: _status, ...rest } = card;
  const next = toTop ? { ...rest, notes, ...(lane ? { role: lane } : {}) } : { ...card, notes, ...(lane ? { role: lane } : {}) };
  nodesStore.getState().update(found.nodeId, { cards: { ...found.board.cards, [task.card]: next } });
  const todo = toTop ? todoColumnOf(found.board, fleetId) : undefined;
  if (todo) void moveCardWithGithub(found.nodeId, task.card, todo.id, 0, missionFolder(fleetId)).catch(() => undefined);
}

/** The text a hand-off takes from its arguments: `to`, `why`, `own`. */
const argText = (raw: unknown) => (typeof raw === "string" ? oneLine(raw) : "");

/**
 * `hand_off` by an agent of a running mission's team: a new task, or its own (`own`), to a lane or a teammate's lane.
 * The task joins the queue in that lane with the hand-off on it, its card in To do tagged with its lane; the receiving
 * lane's agent takes it when free (`@/mission/queue`); the Manager is told, not asked. Its own task goes once its
 * committed part is in the mission's branch, never past 3 hand-offs (ping-pong, the Manager's to decide).
 */
async function teamHandOff(nodeId: string, fleetId: string, args: Record<string, unknown>): Promise<ToolResult> {
  const h = t().handOff;
  const mission = missionOf(nodesStore.getState().nodes[fleetId]);
  const member = mission?.members.find((m) => m.nodeId === nodeId && !m.handedTo);
  if (!mission || mission.state !== "en_cours" || !member || isFleetClosed(fleetId)) return refused(h.teamFinished);
  const to = argText(args.to);
  if (!to) return refused(h.teamTo(laneNames(mission).join(", "), teammatesText(mission, nodeId)));
  const why = argText(args.why);
  if (!why) return refused(h.teamWhy);
  const resolved = await resolveTo(fleetId, mission, nodeId, to);
  if ("content" in resolved) return resolved;
  const { target, teammate, adopt } = resolved;
  const handoff: HandOffRecord = { from: member.name, to: target.name, why, at: Date.now(), ...(teammate ? { teammate } : {}) };
  return args.own === true ? ownHandOff(nodeId, fleetId, args, target, handoff, adopt) : newHandOff(nodeId, fleetId, args, target, handoff, adopt);
}

/** A new task handed to a lane: queued as add_tasks queues one, in that lane, with its hand-off. */
async function newHandOff(nodeId: string, fleetId: string, args: Record<string, unknown>, target: LaneTarget, handoff: HandOffRecord, adopt?: string): Promise<ToolResult> {
  const h = t().handOff;
  const title = argText(args.titre);
  if (!title || title.length > MAX_TITLE) return refused(h.titleMissing(MAX_TITLE));
  const brief = typeof args.consigne === "string" ? args.consigne.trim() : "";
  if (!brief) return refused(h.briefMissing);
  const mission = missionOf(nodesStore.getState().nodes[fleetId]);
  if (!mission || mission.state !== "en_cours") return refused(h.teamFinished);
  // Its phase (the mission's current one): the role it goes to must work in it.
  const [phased] = handedPhases(mission, [retargeted({ title, brief, budgetMin: 1 } as QueuedTask, target)]);
  const outside = roleOutOfPhase(mission, phased);
  if (outside && target.role) return refused(h.roleNotInPhase(target.role.name, outside.phase, outside.roles));
  const item = { ...queuedItem(fleetId, mission, { ...args, titre: title, consigne: brief, ...(args.niveau === undefined && target.level ? { niveau: target.level } : {}) }) };
  const added = enqueueTasks(fleetId, mission, { tasks: [item] }, handoff.from, undefined, undefined, undefined, nodeId);
  if (typeof added === "string") return refused(added);
  // The task as queued, moved into its lane with its hand-off: the queue reads it from now on.
  const queued = added.tasks[0];
  // A level the caller gave stays; else the role's, as add_tasks gives it.
  const moved: QueuedTask = { ...retargeted(queued, target), ...(args.niveau !== undefined && queued.level ? { level: queued.level } : {}), handoffs: [handoff] };
  const latest = missionOf(nodesStore.getState().nodes[fleetId]) ?? added.latest;
  setMission(fleetId, { queue: (latest.queue ?? []).map((task) => (task.title === queued.title ? moved : task)) });
  noteHandOff(fleetId, moved, handoff, false);
  tellManager(fleetId, nodeId, handoff, queued.title, false);
  // A solo teammate named serves the task's lane from now on: before the queue moves, so it is the one that takes it.
  if (adopt) updateMember(fleetId, adopt, { lane: target.name });
  void pumpQueue(fleetId);
  return said(h.teamQueued(queued.title, target.name, (missionOf(nodesStore.getState().nodes[fleetId])?.queue ?? []).length));
}

/** The Manager hears of a hand-off: told, never asked. */
function tellManager(fleetId: string, nodeId: string, handoff: HandOffRecord, title: string, own: boolean) {
  const runner = missionRunner(fleetId);
  notify(runner, t().lines.handedLine(handoff.from, title, handoff.to, handoff.why, own));
  talk(nodeId, runner);
}

/**
 * Its own task handed to a lane: refused with uncommitted changes, past 3 hand-offs (the Manager is told: ping-pong), or
 * to its own lane of one agent. Its committed part is squashed into the mission's branch first (in the merge queue,
 * never as a merge of the task: the task is not done), so that whoever takes it starts from it; a shared worktree's
 * agent merges nothing. Then the task waits first in its new lane, and the agent is free for its own lane's next task.
 */
async function ownHandOff(nodeId: string, fleetId: string, args: Record<string, unknown>, target: LaneTarget, handoff: HandOffRecord, adopt?: string): Promise<ToolResult> {
  const h = t().handOff;
  const mission = missionOf(nodesStore.getState().nodes[fleetId]);
  const member = mission?.members.find((m) => m.nodeId === nodeId && !m.handedTo);
  if (!mission || mission.state !== "en_cours" || !member) return refused(h.teamFinished);
  if (member.report || member.abandoned || member.sentAt === undefined) return refused(h.noTask);
  const planned = plannedTask(mission, member.task);
  if (!planned) return refused(h.noTask);
  const lane = laneOfTitle(mission, member.task);
  // Its own lane of one agent: nobody else would take it.
  if (lane && sameLane(lane.name, target.name) && lane.width === 1) return refused(h.ownLaneOnly(lane.name));
  const before = planned.handoffs ?? [];
  if (before.length >= MAX_HANDOFFS) {
    notify(missionRunner(fleetId), t().lines.pingPong(member.task, handOffChain(before), member.name, target.name));
    return refused(h.pingPong(member.task));
  }
  const { brief: _brief, agent: _agent, ...task } = planned;
  const what = typeof args.consigne === "string" ? args.consigne.trim() : "";
  const moved: QueuedTask = { ...retargeted({ ...task, brief: what ? `${planned.brief} ${what}` : planned.brief }, target), handoffs: [...before, { ...handoff, own: true }] };
  const outside = roleOutOfPhase(mission, moved);
  if (outside && target.role) return refused(h.roleNotInPhase(target.role.name, outside.phase, outside.roles));
  // Its committed part goes into the mission's branch, so that the next holder starts from it.
  let merged = false;
  let squashed: string | undefined;
  if (!member.shared && mission.worktree) {
    const worktree = mission.worktree;
    const result = await oneMergeAtATime(worktree, async (): Promise<ToolResult | { merged: boolean; head?: string }> => {
      try {
        const [probe] = await missionProbe(worktree, [{ path: member.worktree, branch: member.branch }]);
        if (probe?.uncommitted) return refused(h.uncommitted);
        const report = await missionMerge(worktree, member.worktree, member.branch, h.partMessage(member.task, target.name, member.name, handoff.why), member.squashed);
        if (report.uncommitted) return refused(h.uncommitted);
        if (report.merge.kind === "conflict") return refused(h.conflict(mission.branch ?? "", report.merge.files.slice(0, 8).join(", ")));
        return { merged: report.merge.kind === "merged", head: report.head };
      } catch (error) {
        return refused(h.mergeFailed(error instanceof Error ? error.message : String(error)));
      }
    });
    if ("content" in result) return result;
    merged = result.merged;
    squashed = result.head || undefined;
  }
  // All is read again after the merge.
  const now = missionOf(nodesStore.getState().nodes[fleetId]);
  const still = now?.members.find((m) => m.nodeId === nodeId && !m.handedTo);
  if (!now || now.state !== "en_cours" || !still || still.report || still.abandoned || still.task !== member.task) return refused(h.noTask);
  const queue = [moved, ...(now.queue ?? []).filter((waiting) => waiting.title !== moved.title)];
  setMission(fleetId, {
    queue,
    members: now.members.map((m) =>
      m.nodeId === nodeId ? { ...m, abandoned: true, handedOff: { to: target.name, why: handoff.why, at: handoff.at }, ...(squashed ? { squashed } : {}), conflictAt: undefined } : m,
    ),
  });
  noteHandOff(fleetId, moved, { ...handoff, own: true }, true);
  tellManager(fleetId, nodeId, handoff, member.task, true);
  if (adopt) updateMember(fleetId, adopt, { lane: target.name });
  void pumpQueue(fleetId);
  return said(h.ownHanded(member.task, target.name, merged, Boolean(still.lane)));
}
