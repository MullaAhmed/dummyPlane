import { messages } from "@/i18n";
import { agentMessages } from "@/mcp/messages";
import { nodeNameOf, nodesStore } from "@/store/nodes";
import { notify } from "./events";
import { flowOf, type FlowPhase, type MissionFlow } from "./flow";
import { fleetTypeOf, typedFleet } from "./fleetType";
import { managerNameOf } from "./manager";
import { NEW_AGENT, oneLine, sameName, type Amendment, type Mission, type QueuedTask, type SubTask } from "./mission";
import { isFleetClosed, missionOf, missionRunner, setMission } from "./store";
import { taskIn, waitState } from "./waits";

/**
 * A typed mission's phases (docs/design/fleets.md, "The switches, as built", card 7a), read from its flow (`./flow`):
 * which phase each task belongs to (`withPhases`, and the rules of `propose_plan`, `add_tasks` and amendments), which
 * phases are open and settled, the hold of a task whose phase is not open (`phaseHold`, read on every start path, as a
 * role's cap is: `./caps`), what the Fleet and the Manager hear as phases settle (`advancePhases`), the gates of a whole
 * plan (`askGate`, `passGate`), and what keeps the mission from ending while a phase is left (`phasesLeft`). A mission
 * with no flow, or a flow without phases (Generic, a type without phases), is untouched by all of it.
 */

const t = () => messages(agentMessages).phases;
const missionNow = (fleetId: string) => missionOf(nodesStore.getState().nodes[fleetId]);
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const record = (value: unknown) => (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
const isIn = (titles: readonly string[] | undefined, title: string) => (titles ?? []).some((other) => sameName(other, title));

/** The mission's flow when it has phases: none else, and nothing here applies. */
const phasedFlow = (mission: Pick<Mission, "flow"> | undefined): MissionFlow | undefined => (mission?.flow && mission.flow.phases.length > 0 ? mission.flow : undefined);

/** The phase of the flow a title names, whatever its case. */
const phaseNamed = (flow: MissionFlow, title: string) => flow.phases.find((phase) => sameName(phase.title, title));

/** The tasks of a phase: those an agent holds or held (the plan, once the mission runs) and those waiting in the queue. */
function tasksOf(mission: Mission, title: string): { started: SubTask[]; waiting: QueuedTask[] } {
  const of = (task: Pick<QueuedTask, "phase">) => task.phase !== undefined && sameName(task.phase, title);
  return { started: (mission.plan ?? []).filter(of), waiting: (mission.queue ?? []).filter(of) };
}

const countOf = (mission: Mission, title: string) => {
  const { started, waiting } = tasksOf(mission, title);
  return started.length + waiting.length;
};

/**
 * Whether a task's work is in the mission's branch: done and merged. The one place a phase reads "merged" (card 7b makes
 * a shared role's task count as merged only at its group's merge, here).
 */
export const mergedTask = (mission: Mission, title: string) => taskIn(mission, title);

/**
 * A task its phase is through with: merged, or left by `next_task` or `drop_task` (abandoned: nobody takes it up again).
 * Not one re-queued (`requeue_task`): a new agent holds it again, or the queue does (`phaseSettled` reads the queue).
 */
const settledTask = (mission: Mission, title: string) =>
  mergedTask(mission, title) ||
  (mission.members.some((m) => !m.handedTo && m.abandoned === true && sameName(m.task, title)) && !mission.members.some((m) => !m.handedTo && !m.abandoned && sameName(m.task, title)));

/**
 * A phase is settled once it is open and planned, every task of it that started is through (`settledTask`) and the queue
 * holds none of it. A phase planned with no task (a whole plan that leaves it out, an amendment that dropped them all)
 * settles at once.
 */
export function phaseSettled(mission: Mission, flow: MissionFlow, title: string): boolean {
  if (!isIn(flow.opened, title) || !isIn(flow.planned, title)) return false;
  const { started, waiting } = tasksOf(mission, title);
  return waiting.length === 0 && started.every((task) => settledTask(mission, task.title));
}

/** The index of the last phase opened; -1 before the go-ahead. Phases open in order. */
const currentIndex = (flow: MissionFlow) => flow.phases.reduce((at, phase, i) => (isIn(flow.opened, phase.title) ? i : at), -1);

/**
 * What a running mission still waits for before its last phase is under way, if anything: the current phase to plan
 * (opened under approval by phase, no task yet), or the next one, which opens once the current one settled ("before"),
 * then at its gate ("gate"), or at once ("open": dummyPlane opens it at its next look). Null when the last phase is open
 * and planned: the mission ends as today's.
 */
export type PhaseLeft = { phase: string; why: "plan" | "gate" | "before" | "open"; after?: string; gate?: string };

export function phasesLeft(mission: Mission | undefined): PhaseLeft | null {
  const flow = phasedFlow(mission);
  if (!mission || !flow || mission.state !== "en_cours") return null;
  const at = currentIndex(flow);
  if (at < 0) return null;
  const current = flow.phases[at];
  if (!isIn(flow.planned, current.title)) return { phase: current.title, why: "plan" };
  const next = flow.phases[at + 1];
  if (!next) return null;
  if (!phaseSettled(mission, flow, current.title)) return { phase: next.title, why: "before", after: current.title };
  // A whole plan's phase without a task has nothing to hold: its gate guards nothing.
  const gated = next.gate !== "" && (flow.approval === "phase" || countOf(mission, next.title) > 0);
  return gated ? { phase: next.title, why: "gate", after: current.title, gate: next.gate } : { phase: next.title, why: "open", after: current.title };
}

/** The mission waits at a gate: only the user's answer moves it (the clock and the stall watch treat it so). */
export const waitsAtGate = (mission: Mission | undefined) => phasesLeft(mission)?.why === "gate";

/** What holds a task of a phase that is not open: the phase before it, not settled yet, or its gate. */
export type PhaseHold = { phase: string; why: "before" | "gate"; after?: string; gate?: string };

/**
 * What holds `task` back, if its phase is not open: it waits in the queue, and no start path takes it (the go-ahead,
 * the queue and `newMember`, `next_task`, reassign and relaunch). Null for a task with no phase, or a phase the flow
 * does not have (it is held by nothing), or one open.
 */
export function phaseHold(mission: Mission, task: Pick<QueuedTask, "phase">): PhaseHold | null {
  const flow = phasedFlow(mission);
  const phase = flow && task.phase ? phaseNamed(flow, task.phase) : undefined;
  if (!flow || !phase || isIn(flow.opened, phase.title)) return null;
  const before = flow.phases[flow.phases.indexOf(phase) - 1];
  if (before && phase.gate && phaseSettled(mission, flow, before.title)) return { phase: phase.title, why: "gate", after: before.title, gate: phase.gate };
  return { phase: phase.title, why: "before", ...(before ? { after: before.title } : {}) };
}

/** Held at the go-ahead: of a phase after the first, which the go-ahead opens alone. */
export function heldAtGoAhead(mission: Mission, task: Pick<QueuedTask, "phase">): boolean {
  const flow = phasedFlow(mission);
  return flow !== undefined && task.phase !== undefined && !sameName(task.phase, flow.phases[0].title);
}

/**
 * The go-ahead's flow: the first phase open, its gate answered by the go-ahead itself (never asked again). A whole plan
 * has every phase planned; under approval by phase only the first is.
 */
export function goAheadFlow(mission: Mission): Pick<Mission, "flow"> | Record<string, never> {
  const flow = phasedFlow(mission);
  if (!flow) return {};
  const first = flow.phases[0].title;
  return { flow: { ...flow, opened: [first], planned: flow.approval === "whole" ? flow.phases.map((phase) => phase.title) : [first], asked: undefined, told: undefined, passed: undefined } };
}

/** What `queue` says holds a waiting task of a phase not open; nothing otherwise. */
export function heldByPhase(mission: Mission, task: QueuedTask): { held?: string } {
  const hold = mission.state === "en_cours" ? phaseHold(mission, task) : null;
  return hold ? { held: t().holdText(hold) } : {};
}

/** Where a phase stands: settled, open, open and waiting for its tasks, waiting at its gate, or not open yet. */
export type PhaseState = "settled" | "open" | "toPlan" | "gate" | "later";

/**
 * Each phase of a running (or finished) mission with where it stands, the one reading `mission` and the mission panel
 * share; undefined on a mission without phases, and before the go-ahead.
 */
export function phaseStateList(mission: Mission): { phase: FlowPhase; state: PhaseState }[] | undefined {
  const flow = phasedFlow(mission);
  if (!flow || mission.state === "redaction" || mission.state === "plan") return undefined;
  const left = phasesLeft(mission);
  return flow.phases.map((phase) => {
    const state: PhaseState = !isIn(flow.opened, phase.title)
      ? left?.phase === phase.title && left.why === "gate"
        ? "gate"
        : "later"
      : !isIn(flow.planned, phase.title)
        ? "toPlan"
        : phaseSettled(mission, flow, phase.title)
          ? "settled"
          : "open";
    return { phase, state };
  });
}

/**
 * The phase the strip shows as the current one: the last opened (before the go-ahead and while the team forms, the first,
 * which the go-ahead opens). A task of that phase says no phase on its row: the strip said it. Nothing on a mission without phases.
 */
export function currentPhaseOf(mission: Mission): string | undefined {
  const flow = phasedFlow(mission);
  if (!flow) return undefined;
  const list = mission.state === "lancement" ? undefined : phaseStateList(mission);
  if (!list) return flow.phases[0]?.title;
  const open = list.filter((row) => row.state !== "later" && row.state !== "gate");
  return open[open.length - 1]?.phase.title;
}

/** Each phase of a running mission and where it stands, for `mission`; nothing on a mission without phases. */
export function phaseStates(mission: Mission): { phases?: { phase: string; state: string }[] } {
  const list = phaseStateList(mission);
  if (!list) return {};
  const s = t().state;
  return { phases: list.map(({ phase, state }) => ({ phase: phase.title, state: s[state] })) };
}

// --- The phase of a task, as propose_plan, add_tasks and an amendment take it ---

/**
 * The phases a call's tasks are read against: the type's, or the running mission's flow (a type edited since never
 * changes it); none, with why, on Generic, a type deleted or unread, or one without phases. `flow`: what a plan proposed
 * now stores, read from the type.
 */
export interface PhaseLookup {
  phases: readonly FlowPhase[];
  approval: MissionFlow["approval"];
  none?: "generic" | "deleted" | "unread" | "none";
  flow?: MissionFlow;
}

export const GENERIC_PHASES: PhaseLookup = { phases: [], approval: "whole", none: "generic" };

const lookupOf = (flow: MissionFlow | undefined): PhaseLookup => (flow && flow.phases.length > 0 ? { phases: flow.phases, approval: flow.approval } : { phases: [], approval: "whole", none: "none" });

/** A running mission's phases, as its flow holds them, read at once: Generic's none. */
export const runningPhases = (fleetId: string, mission: Mission): PhaseLookup => (typedFleet(fleetId) ? lookupOf(mission.flow) : GENERIC_PHASES);

/**
 * The phases of the fleet's type, for a call on `mission`: once it runs, or once its plan stored them, its flow's; else
 * the type's, read now (its flow then stored with the plan). `fresh` (`propose_plan`, a finished mission's next plan
 * included) reads the type unless the mission runs. Callers skip it on Generic (`typedFleet`), which waits for nothing.
 */
export async function planPhases(fleetId: string, mission: Mission, fresh = false): Promise<PhaseLookup> {
  if (!typedFleet(fleetId)) return GENERIC_PHASES;
  // A plan proposed stored its flow: until the go-ahead, the queue's tasks are read against it, as they will start. A
  // plan proposed again (`fresh`) reads the type as it stands.
  if (mission.state === "en_cours" || (!fresh && (mission.state === "terminee" || (mission.state === "plan" && mission.flow)))) return lookupOf(mission.flow);
  const read = await fleetTypeOf(fleetId);
  if (read.kind !== "type") return { phases: [], approval: "whole", none: read.kind };
  const flow = flowOf(read.type);
  return { ...lookupOf(flow), ...(flow ? { flow } : {}) };
}

/** A phase argument given: left out, null and an empty text are none, as for `role`. */
const phaseGiven = (r: Record<string, unknown>) => r.phase !== undefined && r.phase !== null && r.phase !== "";

/**
 * `tasks` (read from `items`, a call's raw tasks, by title) with their phase, the type's spelling, or why one is
 * refused: a phase given where there are none, one missing where there are, a title that is no phase (listing them), a
 * role that does not work in it. An edit of a waiting task (`waiting`) that leaves phase out keeps its phase, as it keeps
 * its role.
 */
export function withPhases<T extends QueuedTask>(items: unknown, tasks: readonly T[], lookup: PhaseLookup, waiting: readonly QueuedTask[] = []): T[] | string {
  const e = t().plan;
  const raw = Array.isArray(items) ? items.map(record) : [];
  const names = lookup.phases.map((phase) => phase.title);
  const phased: T[] = [];
  for (const task of tasks) {
    const i = raw.findIndex((item) => sameName(text(item.titre), task.title));
    const r = raw[i] ?? {};
    const n = i + 1;
    if (lookup.phases.length === 0) {
      if (phaseGiven(r)) return e.phaseNone(n, lookup.none ?? "none");
      phased.push(task);
      continue;
    }
    let phase: FlowPhase | undefined;
    if (phaseGiven(r)) {
      if (typeof r.phase !== "string" || !r.phase.trim()) return e.phaseShape(n);
      phase = lookup.phases.find((p) => sameName(p.title, r.phase as string));
      if (!phase) return e.phaseUnknown(n, r.phase.trim(), names);
    } else {
      const kept = waiting.find((other) => sameName(other.title, task.title))?.phase;
      phase = kept ? lookup.phases.find((p) => sameName(p.title, kept)) : undefined;
      if (!phase) return e.phaseMissing(n, names);
    }
    const role = task.role?.name;
    if (role && phase.roles.length > 0 && !phase.roles.some((name) => sameName(name, role))) return e.phaseRole(n, role, phase.title, phase.roles);
    phased.push({ ...task, phase: phase.title });
  }
  return phased;
}

/**
 * `propose_plan` before the go-ahead: under approval by phase, its sub-tasks are all of the first phase; a linked
 * agent's starts at the go-ahead, so it is of the first phase too; and the first phase has a sub-task that waits for
 * nothing, or the go-ahead would open it with nobody at work. Null when it stands.
 */
export function planRule(plan: readonly SubTask[], lookup: PhaseLookup): string | null {
  if (lookup.phases.length === 0) return null;
  const e = t().plan;
  const first = lookup.phases[0].title;
  for (const [i, task] of plan.entries()) {
    if (task.phase === first) continue;
    if (lookup.approval === "phase") return e.phaseLaterPlan(i + 1, task.phase ?? "", first);
    if (task.agent !== NEW_AGENT) return e.phaseLinked(i + 1, first);
  }
  return plan.some((task) => task.phase === first && !task.waitsFor?.length) ? null : e.phaseFirstStarts(first);
}

/**
 * `add_tasks` under approval by phase: only an open phase takes tasks without the user (before the go-ahead, the first
 * one). A later phase's tasks are approved at its gate (an amendment), or added once it opened without one. Null when they
 * stand, and always under a whole plan, whose later tasks wait in the queue for their phase.
 */
export function queueRule(mission: Mission, tasks: readonly QueuedTask[], lookup: PhaseLookup): string | null {
  if (lookup.approval !== "phase" || lookup.phases.length === 0) return null;
  const open = mission.state === "en_cours" ? (mission.flow?.opened ?? []) : [lookup.phases[0].title];
  const left = phasesLeft(mission);
  for (const [i, task] of tasks.entries()) {
    if (!task.phase || isIn(open, task.phase)) continue;
    const gate = lookup.phases.find((phase) => phase.title === task.phase)?.gate ?? "";
    const before = lookup.phases[lookup.phases.findIndex((phase) => phase.title === task.phase) - 1]?.title ?? "";
    return t().plan.phaseNotOpen(i + 1, task.phase, before, gate, left?.phase === task.phase && left.why === "gate");
  }
  return null;
}

/** What an amendment is under approval by phase: applied at once (open phases only), or the approval at a gate that opens `opens`. */
export type AmendmentKind = { kind: "atOnce" } | { kind: "opens"; phase: FlowPhase };

/**
 * An amendment's tasks under approval by phase (`tasks`: added and edited, with their phases; `dropped`: the waiting tasks
 * it drops): changes within open phases apply at once, without the user; the next phase's tasks, once the one before
 * settled, make it the approval at that phase's gate. Anything else is refused: two phases at once, a phase not next,
 * a phase that would open without a task. Null under a whole plan: every amendment waits for the user, as today.
 */
export function amendmentKind(mission: Mission, tasks: readonly QueuedTask[], dropped: readonly QueuedTask[], lookup: PhaseLookup): AmendmentKind | string | null {
  const flow = phasedFlow(mission);
  if (lookup.approval !== "phase" || !flow) return null;
  const e = t().plan;
  const closed = [...tasks, ...dropped].flatMap((task) => (task.phase && !isIn(flow.opened, task.phase) ? [task.phase] : []));
  const phases = closed.filter((title, i) => closed.indexOf(title) === i);
  if (phases.length === 0) return { kind: "atOnce" };
  if (phases.length > 1) return e.onePhaseAtATime(phases);
  const left = phasesLeft(mission);
  const phase = phaseNamed(flow, phases[0]);
  if (!phase || left?.phase !== phase.title || left.why !== "gate") return e.phaseNotNext(phases[0], left);
  if (!tasks.some((task) => task.phase === phase.title)) return e.opensWithTasks(phase.title);
  return { kind: "opens", phase };
}

/** The amendment as the user reads it in the panel: the phase it opens and its gate, then what the Fleet asked. */
export const gateAmendment = (amendment: Amendment, phase: FlowPhase): Amendment => ({ ...amendment, task: t().amendmentTask(phase.title, phase.gate, amendment.task), opens: phase.title });

/**
 * The flow once an approved amendment opened its phase (`opens`), checked again: that phase must still be the one at its
 * gate. Why not, else.
 */
export function openedByApproval(mission: Mission, opens: string): Pick<Mission, "flow"> | string {
  const flow = phasedFlow(mission);
  const left = phasesLeft(mission);
  if (!flow || left?.phase !== opens || left.why !== "gate") return t().plan.phaseNotNext(opens, left);
  return { flow: { ...flow, opened: [...flow.opened, opens], planned: isIn(flow.planned, opens) ? flow.planned : [...flow.planned, opens] } };
}

/**
 * The flow once tasks joined open phases under approval by phase (`add_tasks`, an amendment applied at once): their
 * phases are planned. Nothing to change otherwise.
 */
export function plannedWith(mission: Mission, tasks: readonly QueuedTask[]): Pick<Mission, "flow"> | Record<string, never> {
  const flow = phasedFlow(mission);
  if (!flow || flow.approval !== "phase") return {};
  const added = tasks.flatMap((task) => (task.phase && isIn(flow.opened, task.phase) && !isIn(flow.planned, task.phase) ? [task.phase] : []));
  if (added.length === 0) return {};
  return { flow: { ...flow, planned: [...flow.planned, ...added.filter((title, i) => added.indexOf(title) === i)] } };
}

/**
 * The tasks a linked agent hands over (`hand_off`, which takes no phase) on a mission with phases: of its current phase,
 * so that the phase settles only once they are through too; before the go-ahead, of the first.
 */
export function handedPhases<T extends QueuedTask>(mission: Mission, tasks: readonly T[]): T[] {
  const flow = phasedFlow(mission);
  if (!flow) return [...tasks];
  const phase = flow.phases[Math.max(0, currentIndex(flow))].title;
  return tasks.map((task) => (task.phase ? task : { ...task, phase }));
}

/**
 * The phase whose roles leave out `task`'s role, if they do (a task handed on to another role, `@/mcp/handOff`): its
 * title and roles. Null for a task with no role or no phase, a phase open to any role, or one that has it.
 */
export function roleOutOfPhase(mission: Mission, task: Pick<QueuedTask, "role" | "phase">): { phase: string; roles: string[] } | null {
  const flow = phasedFlow(mission);
  const phase = flow && task.phase ? phaseNamed(flow, task.phase) : undefined;
  const role = task.role?.name;
  if (!phase || !role || phase.roles.length === 0 || phase.roles.some((name) => sameName(name, role))) return null;
  return { phase: phase.title, roles: phase.roles };
}

// --- The phases moving on, and the gates of a whole plan ---

/** The lines told while their typing waits: never queued twice (the clock looks every 15 s). */
const telling = new Set<string>();

/** Tells `line` to `to` once per mission and `key`, recorded as told once typed (`MissionFlow.told`), as the clock does. */
function tellOnce(fleetId: string, mission: Mission, key: string, to: string, line: string) {
  if (mission.flow?.told?.includes(key)) return;
  const pending = `${fleetId}:${mission.startedAt}:${key}`;
  if (telling.has(pending)) return;
  telling.add(pending);
  notify(to, line, () => {
    telling.delete(pending);
    const now = missionNow(fleetId);
    if (!now?.flow || now.startedAt !== mission.startedAt || now.flow.told?.includes(key)) return;
    setMission(fleetId, { flow: { ...now.flow, told: [...(now.flow.told ?? []), key] } });
  });
}

/** For tests: forget the lines on their way. */
export function forgetPhaseNews() {
  telling.clear();
}

/** The queue moves on once a phase opened. Imported late: the queue imports this module. */
const pump = (fleetId: string) => void import("./queue").then(({ pumpQueue }) => pumpQueue(fleetId)).catch(() => undefined);

/**
 * The phases move on, idempotent, called wherever a phase may have settled (a report, a merge, an amendment approved,
 * the queue moving, the clock's look): once the current phase settled, the next one opens at once when nothing holds it
 * (a whole plan's phase without a gate or a task, a phase without a gate under approval by phase), or waits at its gate.
 * Who has to act hears it once: the Manager asks a whole plan's gate (need_user, then pass_gate); under approval by phase
 * the Fleet plans the next phase with the user, and the Manager hears that nothing is to finish meanwhile. Whether a
 * phase opened: the queue's caller then fills its seats at once, before it says anything of an idle team.
 */
export function advancePhases(fleetId: string): boolean {
  const mission = missionNow(fleetId);
  const flow = phasedFlow(mission);
  if (!mission || !flow || mission.state !== "en_cours") return false;
  let at = currentIndex(flow);
  if (at < 0) return false;
  const opened = [...flow.opened];
  const news: (() => void)[] = [];
  const l = t().lines;
  const runner = missionRunner(fleetId);
  let told = flow.told;
  for (;;) {
    const current = flow.phases[at];
    if (!phaseSettled(mission, { ...flow, opened }, current.title)) {
      // Settled once, then a task joined it again: what was told of the next phase is told again once it settles.
      const after = flow.phases[at + 1]?.title;
      const stale = after && !isIn(opened, after) ? (told ?? []).filter((key) => key.startsWith(`${after}:`)) : [];
      if (stale.length > 0) told = (told ?? []).filter((key) => !stale.includes(key));
      break;
    }
    const next = flow.phases[at + 1];
    if (!next) break;
    const count = countOf(mission, next.title);
    if (flow.approval === "whole") {
      if (next.gate && count > 0) {
        news.push(() => tellOnce(fleetId, mission, `${next.title}:gate`, runner, l.gateWhole(current.title, next.title, next.gate, count)));
        break;
      }
      opened.push(next.title);
      at++;
      news.push(() => tellOnce(fleetId, mission, `${next.title}:open`, runner, l.opens(current.title, next.title, count)));
      continue;
    }
    if (next.gate) {
      news.push(() => tellOnce(fleetId, mission, `${next.title}:gate`, fleetId, l.gateFleet(current.title, next.title, next.gate)));
    } else {
      opened.push(next.title);
      news.push(() => tellOnce(fleetId, mission, `${next.title}:plan`, fleetId, l.planFleet(current.title, next.title)));
    }
    if (runner !== fleetId) news.push(() => tellOnce(fleetId, mission, `${next.title}:wait`, runner, l.waitFleet(current.title, next.title)));
    break;
  }
  const moved = opened.length !== flow.opened.length;
  if (moved || told !== flow.told) setMission(fleetId, { flow: { ...flow, opened, ...(told !== flow.told ? { told } : {}) } });
  if (moved) pump(fleetId);
  for (const tell of news) tell();
  return moved;
}

/** Every running mission's phases move on, at the clock's look: what no report or merge said is caught there. */
export function checkPhases(): void {
  for (const [fleetId, node] of Object.entries(nodesStore.getState().nodes)) {
    const mission = missionOf(node);
    if (mission?.state === "en_cours" && phasedFlow(mission) && !isFleetClosed(fleetId)) advancePhases(fleetId);
  }
}

/** The phase a gate tool names, checked: a whole plan's, at its gate now. Why not, else. */
function gateOf(mission: Mission | undefined, given: string): FlowPhase | string {
  const g = t().gate;
  const flow = phasedFlow(mission);
  if (!mission || !flow) return g.none;
  if (flow.approval === "phase") return g.byApproval;
  const phase = phaseNamed(flow, given);
  if (!phase) return g.unknown(given, flow.phases.map((p) => p.title));
  if (isIn(flow.opened, phase.title)) return g.open(phase.title);
  const left = phasesLeft(mission);
  return left?.phase === phase.title && left.why === "gate" ? phase : g.notNow(phase.title, left);
}

/**
 * `need_user` with `gate` (the Manager, a whole plan): the question of a phase at its gate, recorded as asked, so that
 * `pass_gate` may open it once the user answered. The phase, or why not.
 */
export function askGate(fleetId: string, given: string): FlowPhase | string {
  const mission = missionNow(fleetId);
  const phase = gateOf(mission, given);
  if (typeof phase === "string" || !mission?.flow) return phase;
  setMission(fleetId, { flow: { ...mission.flow, asked: phase.title } });
  return phase;
}

/**
 * The phase a whole plan holds at its gate for the user, as the mission panel asks it (its `GatePrompt`, and the Fleet's
 * decision that counts it as a wait): the next phase, at its gate, on a running mission without an error. None under
 * approval by phase, where the user's approval of the phase's tasks (an amendment) passes it.
 */
export function gateForUser(mission: Mission | undefined): FlowPhase | null {
  const flow = phasedFlow(mission);
  if (!mission || !flow || mission.error || flow.approval !== "whole") return null;
  const left = phasesLeft(mission);
  return left?.why === "gate" ? (phaseNamed(flow, left.phase) ?? null) : null;
}

/** Who passes a gate: the Manager with pass_gate, on the user's answer it asked for, or the user's own click in the panel. */
type GatePasser = { by: "manager"; managerId: string } | { by: "user" };

/**
 * A whole plan's phase at its gate opens: recorded with who passed it and the answer, its tasks start as seats free up,
 * and who did not pass it hears it. The one path for `pass_gate` and the panel's button: the Manager only for a gate it
 * asked, with an answer; the user's click is their own answer, so it needs neither.
 */
function openAtGate(fleetId: string, given: string, answer: string, passer: GatePasser): { said: string } | { refused: string } {
  const g = t().gate;
  const mission = missionNow(fleetId);
  // A mission not running has no phase at its gate (`phasesLeft`): `gateOf` refuses it, as it refused pass_gate.
  const phase = gateOf(mission, given);
  if (typeof phase === "string") return { refused: phase };
  if (!mission?.flow) return { refused: g.none };
  const said = oneLine(answer);
  if (passer.by === "manager" && mission.flow.asked !== phase.title) return { refused: g.askFirst(phase.title, phase.gate) };
  if (passer.by === "manager" && !said) return { refused: g.answerMissing };
  const passed = [...(mission.flow.passed ?? []), { phase: phase.title, by: passer.by, answer: said }];
  setMission(fleetId, { flow: { ...mission.flow, opened: [...mission.flow.opened, phase.title], asked: undefined, passed } });
  const count = countOf(mission, phase.title);
  const lines = t().lines;
  if (passer.by === "manager") {
    notify(fleetId, lines.gatePassed(nodeNameOf(nodesStore.getState().nodes[passer.managerId]) || managerNameOf(fleetId), phase.title, said));
  } else {
    notify(fleetId, lines.gateOpenedByUser(phase.title, said, count));
    const runner = missionRunner(fleetId);
    if (runner !== fleetId) notify(runner, lines.gateOpenedByUserManager(phase.title, said, count));
  }
  pump(fleetId);
  return { said: g.passed(phase.title, count) };
}

/**
 * `pass_gate` (the Manager, a whole plan): the user answered a phase's gate, asked with need_user: the phase opens, its
 * tasks start, and the Fleet hears the answer. An agent's word, not the user's click: what dummyPlane records is only
 * that it was asked, then answered.
 */
export function passGate(fleetId: string, managerId: string, given: string, answer: string): { said: string } | { refused: string } {
  return openAtGate(fleetId, given, answer, { by: "manager", managerId });
}

/**
 * The user opens a whole plan's phase at its gate from the mission panel (its `GatePrompt`): their own click, recorded as
 * theirs, with what they typed as their answer (none: the click says go). The Fleet and the Manager hear it; a
 * need_user the Manager asked is answered by it, and its pass_gate then finds the phase open.
 */
export function passGateByUser(fleetId: string, phase: string, answer: string): { said: string } | { refused: string } {
  return openAtGate(fleetId, phase, answer, { by: "user" });
}

/**
 * What an idle team is told on a mission with a phase left, in place of the queue's "empty" or "stuck": nothing once
 * the current phase settled (`advancePhases` told what comes next), else which of its tasks keep it from settling.
 * Undefined on a mission without a phase left: the queue's own lines stand.
 */
export function phaseIdleLine(mission: Mission): string | null | undefined {
  const left = phasesLeft(mission);
  const flow = phasedFlow(mission);
  if (!left || !flow) return undefined;
  if (left.why !== "before" || !left.after) return null;
  const { started, waiting } = tasksOf(mission, left.after);
  const words = messages(agentMessages).plan.state;
  const open = [
    ...started.filter((task) => !settledTask(mission, task.title)).map((task) => ({ title: task.title, state: words[waitState(mission, task.title)] })),
    ...waiting.map((task) => ({ title: task.title, state: words.queued })),
  ];
  return t().lines.unsettled(left.after, left.phase, open);
}

/** What keeps the mission from ending, for `finish` and `land`: a phase still to plan or to open. */
export const notOverText = (left: PhaseLeft) => t().leftText(left);
