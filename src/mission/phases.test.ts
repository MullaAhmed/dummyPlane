// @vitest-environment happy-dom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { messages } from "@/i18n";
import { agentMessages } from "@/mcp/messages";
import { nodesStore } from "@/store/nodes";
import { notify } from "./events";
import type { FlowPhase, MissionFlow } from "./flow";
import { NEW_MISSION, type Amendment, type Member, type Mission, type PlanRole, type QueuedTask, type SubTask } from "./mission";
import {
  GENERIC_PHASES,
  advancePhases,
  amendmentKind,
  askGate,
  checkPhases,
  forgetPhaseNews,
  gateAmendment,
  gateForUser,
  goAheadFlow,
  handedPhases,
  heldAtGoAhead,
  heldByPhase,
  openedByApproval,
  passGate,
  passGateByUser,
  phaseHold,
  phaseIdleLine,
  phaseSettled,
  phaseStateList,
  phaseStates,
  phasesLeft,
  plannedWith,
  planRule,
  queueRule,
  waitsAtGate,
  withPhases,
  type PhaseLookup,
} from "./phases";
import { managerNameOf } from "./manager";
import { pumpQueue } from "./queue";
import { missionOf } from "./store";

/**
 * A typed mission's phases (docs/design/fleets.md, "The switches, as built", card 7a): which are open and settled, what
 * holds a task of a phase not open, the phase a task is given, how a plan and an amendment are ruled under approval by
 * phase, and the phases moving on and the gates of a whole plan, which Fleet and Manager are told once.
 */

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("./events", () => ({ notify: vi.fn() }));
// The queue moves on once a phase opened: what it does is `queue.test.ts`'s.
vi.mock("./queue", () => ({ pumpQueue: vi.fn() }));

const SCOUT: PlanRole = { name: "Scout" };
const DEV: PlanRole = { name: "Dev" };

/** Explore, then Build behind a gate, then Review with none, then Ship behind another. */
const PHASES: FlowPhase[] = [
  { title: "Explore", gate: "", roles: ["Scout"] },
  { title: "Build", gate: "Build it?", roles: ["Dev", "Auditor"] },
  { title: "Review", gate: "", roles: [] },
  { title: "Ship", gate: "Ship it?", roles: [] },
];
const ALL = PHASES.map((phase) => phase.title);

const flow = (extra: Partial<MissionFlow> = {}): MissionFlow => ({ phases: PHASES, approval: "whole", opened: [], planned: [], ...extra });
const byPhase = (extra: Partial<MissionFlow> = {}) => flow({ approval: "phase", ...extra });
const mission = (extra: Partial<Mission> = {}): Mission => ({ ...NEW_MISSION, state: "en_cours", maxAgents: 4, flow: flow(), ...extra });

const sub = (title: string, phase: string | undefined, extra: Partial<SubTask> = {}): SubTask => ({ title, brief: `Do ${title}`, budgetMin: 10, agent: "nouveau", ...(phase ? { phase } : {}), ...extra });
const queued = (title: string, phase?: string, extra: Partial<QueuedTask> = {}): QueuedTask => ({ title, brief: `Do ${title}`, budgetMin: 10, ...(phase ? { phase } : {}), ...extra });
const member = (name: string, task: string, extra: Partial<Member> = {}): Member => ({ nodeId: `n-${name}`, name, task, budgetMin: 10, linked: false, branch: `dummyplane/x-${name}`, worktree: `C:/w/${name}`, sentAt: 0, ...extra });
const merged = (name: string, task: string) => member(name, task, { report: { summary: "ok", status: "termine", at: 1 }, merged: true });
const t = () => messages(agentMessages).phases;
const state = () => messages(agentMessages).plan.state;

describe("a phase settled", () => {
  const running = (extra: Partial<Mission> = {}) => mission({ flow: flow({ opened: ["Explore"], planned: ALL }), ...extra });

  it("is not while it is not open, nor while it is not planned", () => {
    expect(phaseSettled(mission({ flow: flow({ planned: ALL }) }), flow({ planned: ALL }), "Explore")).toBe(false);
    const unplanned = flow({ opened: ["Explore"], planned: [] });
    expect(phaseSettled(mission({ flow: unplanned }), unplanned, "Explore")).toBe(false);
  });

  it("is once open and planned with no task at all: a phase planned with none settles at once", () => {
    const m = running();
    expect(phaseSettled(m, m.flow!, "Explore")).toBe(true);
  });

  it("is not while a task of it started and is not merged, and is once it is merged, whatever the case of its phase", () => {
    const working = running({ plan: [sub("Scout it", "explore")], members: [member("Thor", "Scout it")] });
    expect(phaseSettled(working, working.flow!, "Explore")).toBe(false);
    const reported = running({ plan: [sub("Scout it", "Explore")], members: [member("Thor", "Scout it", { report: { summary: "ok", status: "termine", at: 1 } })] });
    expect(phaseSettled(reported, reported.flow!, "Explore")).toBe(false);
    const through = running({ plan: [sub("Scout it", "Explore")], members: [merged("Thor", "Scout it")] });
    expect(phaseSettled(through, through.flow!, "explore")).toBe(true);
  });

  it("counts a task merged by an agent before it took another: it is in the team's done list", () => {
    const m = running({ plan: [sub("Scout it", "Explore")], members: [member("Thor", "Other", { done: ["scout it"] })] });
    expect(phaseSettled(m, m.flow!, "Explore")).toBe(true);
  });

  it("is when the task was abandoned (next_task), not when its holder was handed another's", () => {
    const left = running({ plan: [sub("Scout it", "Explore")], members: [member("Thor", "Scout it", { abandoned: true, report: { summary: "?", status: "bloque", at: 1 } })] });
    expect(phaseSettled(left, left.flow!, "Explore")).toBe(true);
    const handed = running({ plan: [sub("Scout it", "Explore")], members: [member("Thor", "Scout it", { abandoned: true, handedTo: "Loki" })] });
    expect(phaseSettled(handed, handed.flow!, "Explore")).toBe(false);
  });

  it("is not while a task its agent left is held again: re-queued (requeue_task), a new agent took it", () => {
    const again = running({ plan: [sub("Scout it", "Explore"), sub("Scout it", "Explore")], members: [member("Thor", "Scout it", { abandoned: true }), member("Loki", "Scout it")] });
    expect(phaseSettled(again, again.flow!, "Explore")).toBe(false);
    const through = running({ plan: [sub("Scout it", "Explore"), sub("Scout it", "Explore")], members: [member("Thor", "Scout it", { abandoned: true }), merged("Loki", "Scout it")] });
    expect(phaseSettled(through, through.flow!, "Explore")).toBe(true);
  });

  it("is not while the queue holds a task of it, though every started one is merged", () => {
    const m = running({ plan: [sub("Scout it", "Explore")], members: [merged("Thor", "Scout it")], queue: [queued("More scouting", "Explore")] });
    expect(phaseSettled(m, m.flow!, "Explore")).toBe(false);
    // A task of another phase waiting is no business of it.
    const other = running({ plan: [sub("Scout it", "Explore")], members: [merged("Thor", "Scout it")], queue: [queued("Make", "Build")] });
    expect(phaseSettled(other, other.flow!, "Explore")).toBe(true);
  });

  it("ignores the tasks of the plan that belong to another phase, and those with no phase", () => {
    const m = running({ plan: [sub("Make", "Build"), sub("Loose", undefined)], members: [member("Thor", "Make"), member("Loki", "Loose")] });
    expect(phaseSettled(m, m.flow!, "Explore")).toBe(true);
    expect(phaseSettled(m, m.flow!, "Build")).toBe(false);
  });
});

describe("what a mission waits for before its last phase is under way", () => {
  const settled = (flowExtra: Partial<MissionFlow> = {}, extra: Partial<Mission> = {}) =>
    mission({ flow: flow({ opened: ["Explore"], planned: ALL, ...flowExtra }), plan: [sub("Scout it", "Explore")], members: [merged("Thor", "Scout it")], ...extra });

  it("is nothing for a mission with no flow (Generic), a flow with no phase, or a mission that does not run", () => {
    expect(phasesLeft(undefined)).toBeNull();
    expect(phasesLeft({ ...NEW_MISSION, state: "en_cours" })).toBeNull();
    expect(phasesLeft(mission({ flow: { phases: [], approval: "whole", targets: true, opened: [], planned: [] } }))).toBeNull();
    for (const state of ["redaction", "plan", "lancement", "terminee"] as const) expect(phasesLeft(settled({}, { state, queue: [queued("Make", "Build")] }))).toBeNull();
  });

  it("is nothing before the go-ahead: no phase is open", () => {
    expect(phasesLeft(mission())).toBeNull();
    expect(phasesLeft(mission({ flow: flow({ planned: ALL }) }))).toBeNull();
  });

  it("is the phase to plan when the one open has no task yet (approval by phase)", () => {
    expect(phasesLeft(mission({ flow: byPhase({ opened: ["Explore"], planned: [] }) }))).toEqual({ phase: "Explore", why: "plan" });
    expect(phasesLeft(mission({ flow: byPhase({ opened: ["Explore", "Build"], planned: ["Explore"] }) }))).toEqual({ phase: "Build", why: "plan" });
  });

  it("is the next phase 'before' while the current one has not settled", () => {
    const m = settled({}, { members: [member("Thor", "Scout it")] });
    expect(phasesLeft(m)).toEqual({ phase: "Build", why: "before", after: "Explore" });
  });

  it("is the next phase at its gate once the current one settled and it has a gate and tasks (whole)", () => {
    expect(phasesLeft(settled({}, { queue: [queued("Make", "Build")] }))).toEqual({ phase: "Build", why: "gate", after: "Explore", gate: "Build it?" });
    // A started task of it counts too, as when the plan's own task was held.
    expect(phasesLeft(settled({}, { plan: [sub("Scout it", "Explore"), sub("Make", "Build")] }))).toEqual({ phase: "Build", why: "gate", after: "Explore", gate: "Build it?" });
  });

  it("is the next phase 'open' when a whole plan's phase has a gate and no task: its gate guards nothing", () => {
    expect(phasesLeft(settled())).toEqual({ phase: "Build", why: "open", after: "Explore" });
  });

  it("is the gate under approval by phase even with no task: the Fleet plans it behind its gate", () => {
    expect(phasesLeft(settled({ approval: "phase", planned: ["Explore"] }))).toEqual({ phase: "Build", why: "gate", after: "Explore", gate: "Build it?" });
  });

  it("is 'open' for a next phase with no gate, once the current one settled", () => {
    const m = mission({ flow: flow({ opened: ["Explore", "Build"], planned: ALL }), plan: [sub("Scout it", "Explore"), sub("Make", "Build")], members: [merged("Thor", "Scout it"), merged("Loki", "Make")], queue: [queued("Look", "Review")] });
    expect(phasesLeft(m)).toEqual({ phase: "Review", why: "open", after: "Build" });
  });

  it("is nothing once the last phase is open and planned, whatever it holds", () => {
    const m = mission({ flow: flow({ opened: ALL, planned: ALL }), plan: [sub("Ship it", "Ship")], members: [member("Thor", "Ship it")], queue: [queued("More", "Ship")] });
    expect(phasesLeft(m)).toBeNull();
    // Opened out of order, by title: the current phase is the last of the flow opened.
    expect(phasesLeft(mission({ flow: flow({ opened: ["Ship", "Explore"], planned: ALL }) }))).toBeNull();
  });

  it("is a wait at a gate only for 'gate'", () => {
    expect(waitsAtGate(settled({}, { queue: [queued("Make", "Build")] }))).toBe(true);
    expect(waitsAtGate(settled())).toBe(false);
    expect(waitsAtGate(settled({}, { members: [member("Thor", "Scout it")] }))).toBe(false);
    expect(waitsAtGate(mission({ flow: byPhase({ opened: ["Explore"], planned: [] }) }))).toBe(false);
    expect(waitsAtGate(undefined)).toBe(false);
    expect(waitsAtGate({ ...NEW_MISSION, state: "en_cours" })).toBe(false);
  });
});

describe("what holds a task whose phase is not open", () => {
  const settledExplore = (extra: Partial<Mission> = {}) => mission({ flow: flow({ opened: ["Explore"], planned: ALL }), plan: [sub("Scout it", "Explore")], members: [merged("Thor", "Scout it")], ...extra });
  const working = (extra: Partial<Mission> = {}) => mission({ flow: flow({ opened: ["Explore"], planned: ALL }), plan: [sub("Scout it", "Explore")], members: [member("Thor", "Scout it")], ...extra });

  it("is nothing for a task with no phase, a mission with no flow, or a flow with no phase", () => {
    expect(phaseHold(working(), queued("Loose"))).toBeNull();
    expect(phaseHold({ ...NEW_MISSION, state: "en_cours" }, queued("Make", "Build"))).toBeNull();
    expect(phaseHold(mission({ flow: { phases: [], approval: "whole", targets: true, opened: [], planned: [] } }), queued("Make", "Build"))).toBeNull();
  });

  it("is nothing for a phase the flow does not have, nor for one that is open", () => {
    expect(phaseHold(working(), queued("Ghost", "Nowhere"))).toBeNull();
    expect(phaseHold(working(), queued("Scout", "Explore"))).toBeNull();
    expect(phaseHold(working(), queued("Scout", "explore"))).toBeNull();
  });

  it("is 'before' for the first phase before the go-ahead, with no phase before it", () => {
    const hold = phaseHold(mission(), queued("Scout", "Explore"));
    expect(hold).toEqual({ phase: "Explore", why: "before" });
    expect(hold).not.toHaveProperty("after");
  });

  it("is 'before' while the phase before is not settled", () => {
    expect(phaseHold(working(), queued("Make", "Build"))).toEqual({ phase: "Build", why: "before", after: "Explore" });
    // A phase two ahead waits for the one just before it, not the current one.
    expect(phaseHold(working(), queued("Look", "Review"))).toEqual({ phase: "Review", why: "before", after: "Build" });
  });

  it("is 'gate' once the phase before settled and the phase has a gate; the phase named whatever its case", () => {
    expect(phaseHold(settledExplore(), queued("Make", "build"))).toEqual({ phase: "Build", why: "gate", after: "Explore", gate: "Build it?" });
  });

  it("is 'before' for a phase with no gate, though the one before settled: dummyPlane opens it at its next look", () => {
    const m = mission({ flow: flow({ opened: ["Explore", "Build"], planned: ALL }), plan: [sub("Make", "Build")], members: [merged("Loki", "Make")] });
    expect(phaseHold(m, queued("Look", "Review"))).toEqual({ phase: "Review", why: "before", after: "Build" });
  });

  it("is nothing once the phase opened", () => {
    const m = mission({ flow: flow({ opened: ["Explore", "Build"], planned: ALL }) });
    expect(phaseHold(m, queued("Make", "Build"))).toBeNull();
  });

  it("is what queue shows as held, only while the mission runs", () => {
    expect(heldByPhase(working(), queued("Make", "Build"))).toEqual({ held: t().holdText({ phase: "Build", why: "before", after: "Explore" }) });
    expect(heldByPhase(working(), queued("Scout", "Explore"))).toEqual({});
    expect(heldByPhase(working({ state: "plan" }), queued("Make", "Build"))).toEqual({});
    expect(heldByPhase(working(), queued("Loose"))).toEqual({});
  });
});

describe("the go-ahead", () => {
  it("holds the tasks of every phase after the first, and only those", () => {
    expect(heldAtGoAhead(mission(), queued("Make", "Build"))).toBe(true);
    expect(heldAtGoAhead(mission(), queued("Ship it", "ship"))).toBe(true);
    expect(heldAtGoAhead(mission(), queued("Scout", "Explore"))).toBe(false);
    expect(heldAtGoAhead(mission(), queued("Scout", "explore"))).toBe(false);
    expect(heldAtGoAhead(mission(), queued("Loose"))).toBe(false);
  });

  it("holds nothing on a mission with no flow, or a flow with no phase", () => {
    expect(heldAtGoAhead({ ...NEW_MISSION }, queued("Make", "Build"))).toBe(false);
    expect(heldAtGoAhead(mission({ flow: { phases: [], approval: "whole", targets: true, opened: [], planned: [] } }), queued("Make", "Build"))).toBe(false);
  });

  it("opens the first phase and plans every one of a whole plan", () => {
    expect(goAheadFlow(mission())).toEqual({ flow: flow({ opened: ["Explore"], planned: ALL }) });
  });

  it("opens and plans the first phase only under approval by phase", () => {
    expect(goAheadFlow(mission({ flow: byPhase() }))).toEqual({ flow: byPhase({ opened: ["Explore"], planned: ["Explore"] }) });
  });

  it("starts the gates afresh: nothing asked, nothing told", () => {
    const go = goAheadFlow(mission({ flow: flow({ asked: "Build", told: ["Build:gate"], opened: ["Explore", "Build"], planned: ["Build"] }) }));
    expect(go).toEqual({ flow: flow({ opened: ["Explore"], planned: ALL }) });
    expect((go as { flow: MissionFlow }).flow.asked).toBeUndefined();
    expect((go as { flow: MissionFlow }).flow.told).toBeUndefined();
  });

  it("forgets the gates passed before: a mission started again passes them again", () => {
    const passed = [{ phase: "Build", by: "user" as const, answer: "Go" }];
    const go = goAheadFlow(mission({ flow: flow({ passed, opened: ["Explore", "Build"], planned: ["Build"] }) }));
    expect(go).toEqual({ flow: flow({ opened: ["Explore"], planned: ALL }) });
    expect((go as { flow: MissionFlow }).flow.passed).toBeUndefined();
  });

  it("keeps the other switches, and leaves the mission's own flow as it was", () => {
    const m = mission({ flow: flow({ targets: true }) });
    expect(goAheadFlow(m)).toMatchObject({ flow: { targets: true, approval: "whole", phases: PHASES } });
    expect(m.flow!.opened).toEqual([]);
  });

  it("is nothing for a mission with no flow, or no phase", () => {
    expect(goAheadFlow({ ...NEW_MISSION })).toEqual({});
    expect(goAheadFlow(mission({ flow: { phases: [], approval: "whole", targets: true, opened: [], planned: [] } }))).toEqual({});
  });
});

describe("a phase given to a task", () => {
  const lookup = (approval: PhaseLookup["approval"] = "whole"): PhaseLookup => ({ phases: PHASES, approval });
  const names = ALL;

  it("is matched whatever the case, and stored as the type spelled it", () => {
    const result = withPhases([{ titre: "A", phase: "build" }, { titre: "B", phase: " EXPLORE " }], [queued("A", undefined, { role: DEV }), queued("B", undefined, { role: SCOUT })], lookup());
    expect(result).toEqual([queued("A", "Build", { role: DEV }), queued("B", "Explore", { role: SCOUT })]);
  });

  it("is required where the type has phases: the refusal lists them", () => {
    for (const given of [undefined, null, ""]) {
      const result = withPhases([{ titre: "A", phase: given }], [queued("A")], lookup());
      expect(result).toBe(t().plan.phaseMissing(1, names));
      expect(result).toContain('"Explore", "Build", "Review", "Ship"');
    }
    expect(withPhases([{ titre: "A" }], [queued("A")], lookup())).toBe(t().plan.phaseMissing(1, names));
  });

  it("is refused when it names no phase of the type, listing the phases in order", () => {
    const result = withPhases([{ titre: "A", phase: "Deploy" }], [queued("A")], lookup());
    expect(result).toBe(t().plan.phaseUnknown(1, "Deploy", names));
    expect(result).toContain('"Deploy" is no phase');
    expect(result).toContain('"Explore", "Build", "Review", "Ship"');
  });

  it("is refused when it is not a text", () => {
    for (const given of [3, true, ["Build"], { title: "Build" }]) expect(withPhases([{ titre: "A", phase: given }], [queued("A")], lookup())).toBe(t().plan.phaseShape(1));
    expect(withPhases([{ titre: "A", phase: "   " }], [queued("A")], lookup())).toBe(t().plan.phaseShape(1));
  });

  it("is refused when the task's role does not work in its phase, whatever the case of the role", () => {
    expect(withPhases([{ titre: "A", phase: "Explore" }], [queued("A", undefined, { role: DEV })], lookup())).toBe(t().plan.phaseRole(1, "Dev", "Explore", ["Scout"]));
    expect(withPhases([{ titre: "A", phase: "Build" }], [queued("A", undefined, { role: { name: "dev" } })], lookup())).toEqual([queued("A", "Build", { role: { name: "dev" } })]);
  });

  it("takes any role in a phase with no roles, and a task with no role in any phase", () => {
    expect(withPhases([{ titre: "A", phase: "Review" }], [queued("A", undefined, { role: DEV })], lookup())).toEqual([queued("A", "Review", { role: DEV })]);
    expect(withPhases([{ titre: "A", phase: "Explore" }], [queued("A")], lookup())).toEqual([queued("A", "Explore")]);
  });

  it("is refused on Generic: a phase given is the refusal phaseNone(n, 'generic'); none given leaves the tasks as they were", () => {
    expect(withPhases([{ titre: "A", phase: "Build" }], [queued("A")], GENERIC_PHASES)).toBe(t().plan.phaseNone(1, "generic"));
    expect(t().plan.phaseNone(1, "generic")).toContain("Generic fleet has no phases");
    const tasks = [queued("A"), queued("B")];
    const result = withPhases([{ titre: "A" }, { titre: "B", phase: "" }, { titre: "C", phase: null }], tasks, GENERIC_PHASES);
    expect(result).toEqual(tasks);
  });

  it("is refused on a type that was deleted, one unread or one without phases, each said its own way", () => {
    for (const none of ["deleted", "unread", "none"] as const) {
      expect(withPhases([{ titre: "A", phase: "Build" }], [queued("A")], { phases: [], approval: "whole", none })).toBe(t().plan.phaseNone(1, none));
    }
    expect(t().plan.phaseNone(1, "none")).toContain("fleet type has no phases");
    expect(withPhases([{ titre: "A", phase: "Build" }], [queued("A")], { phases: [], approval: "whole" })).toBe(t().plan.phaseNone(1, "none"));
  });

  it("is kept by an edit of a waiting task that leaves phase out, as its role is", () => {
    const waiting = [queued("A", "Build"), queued("B", "Review")];
    expect(withPhases([{ titre: "a" }], [queued("a")], lookup(), waiting)).toEqual([queued("a", "Build")]);
    // Given, it is the edit's.
    expect(withPhases([{ titre: "A", phase: "Review" }], [queued("A")], lookup(), waiting)).toEqual([queued("A", "Review")]);
  });

  it("is still required when the waiting task kept none, or one the flow does not have", () => {
    expect(withPhases([{ titre: "A" }], [queued("A")], lookup(), [queued("A")])).toBe(t().plan.phaseMissing(1, names));
    expect(withPhases([{ titre: "A" }], [queued("A")], lookup(), [queued("A", "Nowhere")])).toBe(t().plan.phaseMissing(1, names));
    expect(withPhases([{ titre: "A" }], [queued("A")], lookup(), [queued("Other", "Build")])).toBe(t().plan.phaseMissing(1, names));
  });

  it("numbers a refusal by the raw item's place, not the task's", () => {
    const items = [{ titre: "A", phase: "Explore" }, { titre: "B", phase: "Build" }, { titre: "C" }];
    const reversed = [queued("C"), queued("B"), queued("A")];
    expect(withPhases(items, reversed, lookup())).toBe(t().plan.phaseMissing(3, names));
    const badSecond = [{ titre: "A", phase: "Explore" }, { titre: "B", phase: "Nope" }, { titre: "C", phase: "Build" }];
    expect(withPhases(badSecond, [queued("C"), queued("A"), queued("B")], lookup())).toBe(t().plan.phaseUnknown(2, "Nope", names));
  });

  it("keeps the order and the fields of the tasks, and does not change the ones it was given", () => {
    const tasks = [queued("A", undefined, { waitsFor: ["B"], role: DEV }), queued("B")];
    const result = withPhases([{ titre: "A", phase: "Build" }, { titre: "B", phase: "Explore" }], tasks, lookup()) as QueuedTask[];
    expect(result.map((task) => [task.title, task.phase])).toEqual([["A", "Build"], ["B", "Explore"]]);
    expect(result[0]).toMatchObject({ waitsFor: ["B"], role: DEV, brief: "Do A", budgetMin: 10 });
    expect(tasks[0].phase).toBeUndefined();
    expect(tasks[1].phase).toBeUndefined();
  });

});

describe("the plan proposed under a typed mission", () => {
  const lookup = (approval: PhaseLookup["approval"] = "whole"): PhaseLookup => ({ phases: PHASES, approval });

  it("is ruled by nothing without phases", () => {
    expect(planRule([sub("A", undefined)], GENERIC_PHASES)).toBeNull();
    expect(planRule([], { phases: [], approval: "whole", none: "none" })).toBeNull();
  });

  it("stands when it has a first-phase sub-task that waits for nothing, later phases going to new agents (whole)", () => {
    expect(planRule([sub("A", "Explore"), sub("B", "Build"), sub("C", "Ship")], lookup())).toBeNull();
    expect(planRule([sub("A", "Explore")], lookup())).toBeNull();
  });

  it("refuses a linked agent's sub-task of a later phase: it would start at the go-ahead", () => {
    expect(planRule([sub("A", "Explore"), sub("B", "Build", { agent: "Hulk" })], lookup())).toBe(t().plan.phaseLinked(2, "Explore"));
    // A linked agent in the first phase is fine.
    expect(planRule([sub("A", "Explore", { agent: "Hulk" })], lookup())).toBeNull();
  });

  it("refuses a plan whose first phase has no sub-task that waits for nothing", () => {
    expect(planRule([sub("B", "Build")], lookup())).toBe(t().plan.phaseFirstStarts("Explore"));
    expect(planRule([sub("A", "Explore", { waitsFor: ["B"] }), sub("B", "Build")], lookup())).toBe(t().plan.phaseFirstStarts("Explore"));
    expect(planRule([], lookup())).toBe(t().plan.phaseFirstStarts("Explore"));
  });

  it("holds the first phase only under approval by phase, naming the sub-task and the phase", () => {
    expect(planRule([sub("A", "Explore"), sub("B", "Build")], lookup("phase"))).toBe(t().plan.phaseLaterPlan(2, "Build", "Explore"));
    expect(planRule([sub("A", "Explore"), sub("B", "Explore", { waitsFor: ["A"] })], lookup("phase"))).toBeNull();
  });

  it("checks the first-phase rule under approval by phase too", () => {
    expect(planRule([sub("A", "Explore", { waitsFor: ["Z"] }), sub("B", "Explore", { waitsFor: ["A"] })], lookup("phase"))).toBe(t().plan.phaseFirstStarts("Explore"));
  });
});

describe("the tasks added under approval by phase", () => {
  const lookup = (approval: PhaseLookup["approval"] = "phase"): PhaseLookup => ({ phases: PHASES, approval });
  const underway = (flowExtra: Partial<MissionFlow> = {}, extra: Partial<Mission> = {}) => mission({ flow: byPhase({ opened: ["Explore"], planned: ["Explore"], ...flowExtra }), ...extra });

  it("is ruled by nothing under a whole plan: the later tasks wait in the queue for their phase", () => {
    expect(queueRule(mission({ flow: flow({ opened: ["Explore"], planned: ALL }) }), [queued("Make", "Build")], lookup("whole"))).toBeNull();
    expect(queueRule(underway(), [queued("Make", "Build")], GENERIC_PHASES)).toBeNull();
  });

  it("takes the tasks of an open phase, and those with no phase", () => {
    const m = underway({ opened: ["Explore", "Build"], planned: ["Explore", "Build"] });
    expect(queueRule(m, [queued("A", "Explore"), queued("B", "build"), queued("C")], lookup())).toBeNull();
  });

  it("refuses a task of a phase that is not open: at its gate, it says to ask the user and propose it", () => {
    const m = underway();
    expect(phasesLeft(m)).toMatchObject({ phase: "Build", why: "gate" });
    const refused = queueRule(m, [queued("A", "Explore"), queued("Make", "Build")], lookup());
    expect(refused).toBe(t().plan.phaseNotOpen(2, "Build", "Explore", "Build it?", true));
    expect(refused).toContain("Build it?");
    expect(refused).toContain("propose them with propose_plan");
  });

  it("refuses it before its gate, saying it will be told once the phase before settled", () => {
    const m = underway({}, { plan: [sub("Scout it", "Explore")], members: [member("Thor", "Scout it")] });
    const refused = queueRule(m, [queued("Make", "Build")], lookup());
    expect(refused).toBe(t().plan.phaseNotOpen(1, "Build", "Explore", "Build it?", false));
    expect(refused).toContain("dummyPlane tells you");
  });

  it("refuses a task of a phase with no gate that is not open yet, with the gateless wording", () => {
    const refused = queueRule(underway(), [queued("Look", "Review")], lookup());
    expect(refused).toBe(t().plan.phaseNotOpen(1, "Review", "Build", "", false));
    expect(refused).not.toContain("gate");
  });

  it("opens the first phase only before the go-ahead", () => {
    const planned = mission({ state: "plan", flow: byPhase() });
    expect(queueRule(planned, [queued("A", "Explore")], lookup())).toBeNull();
    expect(queueRule(planned, [queued("Make", "Build")], lookup())).toBe(t().plan.phaseNotOpen(1, "Build", "Explore", "Build it?", false));
  });
});

describe("an amendment under approval by phase", () => {
  const lookup = (approval: PhaseLookup["approval"] = "phase"): PhaseLookup => ({ phases: PHASES, approval });
  /** Explore settled, nothing planned beyond it: Build waits at its gate. */
  const atGate = (flowExtra: Partial<MissionFlow> = {}, extra: Partial<Mission> = {}) => mission({ flow: byPhase({ opened: ["Explore"], planned: ["Explore"], ...flowExtra }), ...extra });

  it("is applied at once when every task is of an open phase, and when it holds none", () => {
    const m = mission({ flow: byPhase({ opened: ["Explore", "Build"], planned: ["Explore", "Build"] }) });
    expect(amendmentKind(m, [queued("A", "Explore"), queued("B", "Build")], [queued("C", "build")], lookup())).toEqual({ kind: "atOnce" });
    expect(amendmentKind(m, [], [], lookup())).toEqual({ kind: "atOnce" });
    expect(amendmentKind(m, [queued("Loose")], [], lookup())).toEqual({ kind: "atOnce" });
  });

  it("opens the next phase when its tasks arrive at its gate", () => {
    const kind = amendmentKind(atGate(), [queued("Make", "Build"), queued("Test", "Build")], [], lookup());
    expect(kind).toEqual({ kind: "opens", phase: PHASES[1] });
  });

  it("opens it with an open phase's change beside, the phase's own tasks being the ones that open it", () => {
    expect(amendmentKind(atGate(), [queued("Make", "Build"), queued("More", "Explore")], [queued("Old", "Explore")], lookup())).toEqual({ kind: "opens", phase: PHASES[1] });
  });

  it("refuses two phases in one amendment, naming both", () => {
    const refused = amendmentKind(atGate(), [queued("Make", "Build"), queued("Look", "Review")], [], lookup());
    expect(refused).toBe(t().plan.onePhaseAtATime(["Build", "Review"]));
    expect(refused).toContain('"Build" and "Review"');
    // A dropped task of another closed phase counts as touching it.
    expect(amendmentKind(atGate(), [queued("Make", "Build")], [queued("Old", "Review")], lookup())).toBe(t().plan.onePhaseAtATime(["Build", "Review"]));
  });

  it("refuses a phase that is not the next: the one before has not settled", () => {
    const m = atGate({}, { plan: [sub("Scout it", "Explore")], members: [member("Thor", "Scout it")] });
    const left = phasesLeft(m);
    expect(left).toEqual({ phase: "Build", why: "before", after: "Explore" });
    expect(amendmentKind(m, [queued("Make", "Build")], [], lookup())).toBe(t().plan.phaseNotNext("Build", left));
  });

  it("refuses a phase that is not the next: another waits at its gate", () => {
    const left = phasesLeft(atGate());
    expect(amendmentKind(atGate(), [queued("Look", "Review")], [], lookup())).toBe(t().plan.phaseNotNext("Review", left));
  });

  it("is applied at once in the last phase once open, and refuses the next phase while one is still to plan", () => {
    const m = mission({ flow: byPhase({ opened: ALL, planned: ALL }) });
    expect(amendmentKind(m, [queued("A", "Ship")], [], lookup())).toEqual({ kind: "atOnce" });
    const early = mission({ flow: byPhase({ opened: ["Explore"], planned: [] }) });
    expect(amendmentKind(early, [queued("Make", "Build")], [], lookup())).toBe(t().plan.phaseNotNext("Build", { phase: "Explore", why: "plan" }));
  });

  it("refuses an opening amendment with no task of its phase: only drops", () => {
    expect(amendmentKind(atGate(), [], [queued("Old", "Build")], lookup())).toBe(t().plan.opensWithTasks("Build"));
    expect(amendmentKind(atGate(), [queued("More", "Explore")], [queued("Old", "Build")], lookup())).toBe(t().plan.opensWithTasks("Build"));
  });

  it("is none under a whole plan, where every amendment waits for the user as before", () => {
    const m = mission({ flow: flow({ opened: ["Explore"], planned: ALL }) });
    expect(amendmentKind(m, [queued("A", "Explore")], [], lookup("whole"))).toBeNull();
    expect(amendmentKind(m, [queued("Make", "Build")], [], lookup("whole"))).toBeNull();
    // Nor on a mission with no flow.
    expect(amendmentKind({ ...NEW_MISSION, state: "en_cours" }, [queued("A", "Explore")], [], lookup())).toBeNull();
  });

  it("shows the user the phase it opens, its gate, then what the Fleet asked", () => {
    const amendment: Amendment = { task: "Add the API", tasks: [queued("Make", "Build")], drop: [] };
    const shown = gateAmendment(amendment, PHASES[1]);
    expect(shown.task).toBe(t().amendmentTask("Build", "Build it?", "Add the API"));
    expect(shown.task.startsWith('Phase "Build", its gate: Build it? — ')).toBe(true);
    expect(shown).toMatchObject({ opens: "Build", tasks: amendment.tasks, drop: [] });
    // A phase with no gate has no gate in its line.
    expect(gateAmendment(amendment, PHASES[2]).task).toBe('Phase "Review" — Add the API');
    expect(amendment.opens).toBeUndefined();
  });
});

describe("the flow once an approved amendment opened its phase", () => {
  const atGate = (flowExtra: Partial<MissionFlow> = {}, extra: Partial<Mission> = {}) => mission({ flow: byPhase({ opened: ["Explore"], planned: ["Explore"], ...flowExtra }), ...extra });

  it("opens the phase and plans it", () => {
    const opened = openedByApproval(atGate(), "Build");
    expect(opened).toEqual({ flow: byPhase({ opened: ["Explore", "Build"], planned: ["Explore", "Build"] }) });
  });

  it("does not plan it twice", () => {
    expect(openedByApproval(atGate({ planned: ["Explore", "Build"] }), "Build")).toEqual({ flow: byPhase({ opened: ["Explore", "Build"], planned: ["Explore", "Build"] }) });
  });

  it("is refused when the phase is no longer the one at its gate, with why", () => {
    const m = atGate({ opened: ["Explore", "Build"], planned: ["Explore", "Build"] });
    expect(openedByApproval(m, "Build")).toBe(t().plan.phaseNotNext("Build", phasesLeft(m)));
    const before = atGate({}, { plan: [sub("Scout it", "Explore")], members: [member("Thor", "Scout it")] });
    expect(openedByApproval(before, "Build")).toBe(t().plan.phaseNotNext("Build", { phase: "Build", why: "before", after: "Explore" }));
    expect(openedByApproval({ ...NEW_MISSION, state: "en_cours" }, "Build")).toBe(t().plan.phaseNotNext("Build", null));
  });
});

describe("the phases tasks join once they are added", () => {
  const underway = (flowExtra: Partial<MissionFlow> = {}) => mission({ flow: byPhase({ opened: ["Explore", "Build"], planned: ["Explore"], ...flowExtra }) });

  it("plans a phase that is open, with each phase once", () => {
    expect(plannedWith(underway(), [queued("A", "Build"), queued("B", "Build")])).toEqual({ flow: byPhase({ opened: ["Explore", "Build"], planned: ["Explore", "Build"] }) });
  });

  it("leaves a phase already planned, one not open, and a task with no phase", () => {
    expect(plannedWith(underway(), [queued("A", "Explore")])).toEqual({});
    expect(plannedWith(underway(), [queued("A", "Review")])).toEqual({});
    expect(plannedWith(underway(), [queued("A")])).toEqual({});
    expect(plannedWith(underway(), [])).toEqual({});
  });

  it("changes nothing under a whole plan, nor on a mission with no flow", () => {
    expect(plannedWith(mission({ flow: flow({ opened: ["Explore", "Build"], planned: ["Explore"] }) }), [queued("A", "Build")])).toEqual({});
    expect(plannedWith({ ...NEW_MISSION, state: "en_cours" }, [queued("A", "Build")])).toEqual({});
  });
});

describe("the tasks a linked agent hands over", () => {
  it("are of the current phase: the last one opened, so that the phase settles only once they are through", () => {
    const m = mission({ flow: flow({ opened: ["Explore", "Build"], planned: ALL }) });
    expect(handedPhases(m, [queued("A"), queued("B")])).toEqual([queued("A", "Build"), queued("B", "Build")]);
  });

  it("are of the first phase before the go-ahead", () => {
    expect(handedPhases(mission(), [queued("A")])).toEqual([queued("A", "Explore")]);
  });

  it("keep a phase they already have", () => {
    const m = mission({ flow: flow({ opened: ["Explore"], planned: ALL }) });
    expect(handedPhases(m, [queued("A", "Review"), queued("B")])).toEqual([queued("A", "Review"), queued("B", "Explore")]);
  });

  it("are as they were on a mission with no phase, a copy", () => {
    const tasks = [queued("A")];
    const handed = handedPhases({ ...NEW_MISSION, state: "en_cours" }, tasks);
    expect(handed).toEqual(tasks);
    expect(handed).not.toBe(tasks);
    expect(handedPhases(mission({ flow: { phases: [], approval: "whole", targets: true, opened: [], planned: [] } }), tasks)).toEqual(tasks);
  });
});

describe("where each phase stands, for mission", () => {
  const words = () => t().state;

  it("is nothing on a mission with no phase, nor before the go-ahead", () => {
    expect(phaseStates({ ...NEW_MISSION, state: "en_cours" })).toEqual({});
    expect(phaseStates(mission({ state: "plan" }))).toEqual({});
    expect(phaseStates(mission({ state: "redaction" }))).toEqual({});
  });

  it("says settled, at its gate, and not open yet", () => {
    const m = mission({ flow: flow({ opened: ["Explore"], planned: ALL }), queue: [queued("Make", "Build")] });
    expect(phaseStates(m)).toEqual({
      phases: [
        { phase: "Explore", state: words().settled },
        { phase: "Build", state: words().gate },
        { phase: "Review", state: words().later },
        { phase: "Ship", state: words().later },
      ],
    });
  });

  it("says open for a phase whose tasks are not all through, and open and waiting for its tasks when none is planned", () => {
    const working = mission({ flow: flow({ opened: ["Explore", "Build"], planned: ALL }), plan: [sub("Make", "Build")], members: [member("Thor", "Make")] });
    expect(phaseStates(working).phases?.map((p) => p.state)).toEqual([words().settled, words().open, words().later, words().later]);
    const toPlan = mission({ flow: byPhase({ opened: ["Explore"], planned: [] }) });
    expect(phaseStates(toPlan).phases?.[0]).toEqual({ phase: "Explore", state: words().toPlan });
  });

  it("says 'not open yet' for a phase not at its gate, though the one before is settled: it has no gate", () => {
    const m = mission({ flow: flow({ opened: ["Explore", "Build"], planned: ALL }), queue: [queued("Look", "Review")] });
    expect(phaseStates(m).phases?.[2]).toEqual({ phase: "Review", state: words().later });
  });
});

describe("where each phase stands, as a list of states", () => {
  const words = () => t().state;
  const afterOne = () => mission({ flow: flow({ opened: ["Explore"], planned: ALL }), queue: [queued("Make", "Build")] });

  it("is nothing on a mission with no phase, nor before the go-ahead", () => {
    expect(phaseStateList({ ...NEW_MISSION, state: "en_cours" })).toBeUndefined();
    expect(phaseStateList(mission({ flow: { phases: [], approval: "whole", targets: true, opened: [], planned: [] } }))).toBeUndefined();
    expect(phaseStateList(mission({ state: "plan" }))).toBeUndefined();
    expect(phaseStateList(mission({ state: "redaction" }))).toBeUndefined();
  });

  it("gives each phase of the flow, in order, with a state key: settled, at its gate, not open yet", () => {
    expect(phaseStateList(afterOne())).toEqual([
      { phase: PHASES[0], state: "settled" },
      { phase: PHASES[1], state: "gate" },
      { phase: PHASES[2], state: "later" },
      { phase: PHASES[3], state: "later" },
    ]);
  });

  it("says open for a phase whose tasks are not all through, and toPlan for one open and waiting for its tasks", () => {
    const working = mission({ flow: flow({ opened: ["Explore", "Build"], planned: ALL }), plan: [sub("Make", "Build")], members: [member("Thor", "Make")] });
    expect(phaseStateList(working)?.map((p) => p.state)).toEqual(["settled", "open", "later", "later"]);
    expect(phaseStateList(mission({ flow: byPhase({ opened: ["Explore"], planned: [] }) }))?.[0]).toEqual({ phase: PHASES[0], state: "toPlan" });
  });

  it("says settled for every phase of a finished mission", () => {
    expect(phaseStateList(mission({ state: "terminee", flow: flow({ opened: ALL, planned: ALL }) }))?.map((p) => p.state)).toEqual(["settled", "settled", "settled", "settled"]);
  });

  it("is what phaseStates says in words, phase by phase, whatever the state of the mission", () => {
    const missions = [
      afterOne(),
      mission({ flow: flow({ opened: ["Explore", "Build"], planned: ALL }), plan: [sub("Make", "Build")], members: [member("Thor", "Make")] }),
      mission({ flow: byPhase({ opened: ["Explore"], planned: [] }) }),
      mission({ state: "terminee", flow: flow({ opened: ALL, planned: ALL }) }),
      mission({ flow: flow({ opened: ["Explore", "Build"], planned: ALL }), queue: [queued("Look", "Review")] }),
    ];
    for (const m of missions) {
      expect(phaseStates(m)).toEqual({ phases: phaseStateList(m)!.map(({ phase, state }) => ({ phase: phase.title, state: words()[state] })) });
    }
  });
});

describe("what an idle team is told while a phase has not settled", () => {
  const unsettled = () =>
    mission({
      flow: flow({ opened: ["Explore"], planned: ALL }),
      plan: [sub("T1", "Explore"), sub("T2", "Explore"), sub("T3", "Explore")],
      members: [member("Thor", "T1"), member("Loki", "T2", { report: { summary: "?", status: "bloque", at: 1 } }), merged("Odin", "T3")],
      queue: [queued("Q1", "Explore"), queued("B1", "Build")],
    });

  it("lists the tasks not through with their states: the started ones not merged, then those waiting", () => {
    const line = phaseIdleLine(unsettled());
    expect(line).toBe(
      t().lines.unsettled("Explore", "Build", [
        { title: "T1", state: state().working },
        { title: "T2", state: state().blocked },
        { title: "Q1", state: state().queued },
      ]),
    );
    expect(line).toContain('phase "Explore" has not settled, so phase "Build" waits');
    expect(line).toContain('"T1" (at work), "T2" (reported blocked), "Q1" (waiting in the queue)');
    // The merged task and the next phase's are not listed.
    expect(line).not.toContain("T3");
    expect(line).not.toContain("B1");
  });

  it("is nothing once the phase settled: what comes next was told", () => {
    const settled = mission({ flow: flow({ opened: ["Explore"], planned: ALL }), plan: [sub("T1", "Explore")], members: [merged("Thor", "T1")], queue: [queued("Make", "Build")] });
    expect(phaseIdleLine(settled)).toBeNull();
    expect(phaseIdleLine(mission({ flow: byPhase({ opened: ["Explore"], planned: [] }) }))).toBeNull();
    const open = mission({ flow: flow({ opened: ["Explore"], planned: ALL }) });
    expect(phasesLeft(open)).toMatchObject({ why: "open" });
    expect(phaseIdleLine(open)).toBeNull();
  });

  it("is undefined with no phase left: the queue's own lines stand", () => {
    expect(phaseIdleLine({ ...NEW_MISSION, state: "en_cours" })).toBeUndefined();
    expect(phaseIdleLine(mission({ flow: flow({ opened: ALL, planned: ALL }) }))).toBeUndefined();
    expect(phaseIdleLine(mission({ flow: flow({ opened: ["Explore"], planned: ALL }), state: "terminee" }))).toBeUndefined();
    expect(phaseIdleLine(mission())).toBeUndefined();
  });
});

describe("the gate the user is asked", () => {
  const atGate = (extra: Partial<Mission> = {}, flowExtra: Partial<MissionFlow> = {}) =>
    mission({
      flow: flow({ opened: ["Explore"], planned: ALL, ...flowExtra }),
      plan: [sub("Scout it", "Explore")],
      members: [merged("Thor", "Scout it")],
      queue: [queued("Make", "Build")],
      ...extra,
    });

  it("is the next phase of a whole plan at its gate, as the flow has it", () => {
    expect(gateForUser(atGate())).toEqual(PHASES[1]);
    expect(phasesLeft(atGate())).toMatchObject({ phase: "Build", why: "gate" });
  });

  it("is none for a mission with no phase, or none at all", () => {
    expect(gateForUser(undefined)).toBeNull();
    expect(gateForUser({ ...NEW_MISSION, state: "en_cours" })).toBeNull();
    expect(gateForUser(mission({ flow: { phases: [], approval: "whole", targets: true, opened: [], planned: [] } }))).toBeNull();
  });

  it("is none while the phase before has not settled: the next phase is not at its gate yet", () => {
    expect(gateForUser(atGate({ members: [member("Thor", "Scout it")] }))).toBeNull();
  });

  it("is none for a phase that opens by itself (no gate) or has no task to hold", () => {
    expect(gateForUser(atGate({ queue: undefined }))).toBeNull();
    expect(gateForUser(atGate({ queue: [queued("Look", "Review")] }, { opened: ["Explore", "Build"] }))).toBeNull();
  });

  it("is none once the phase is open", () => {
    expect(gateForUser(atGate({}, { opened: ["Explore", "Build"] }))).toBeNull();
  });

  it("is none under approval by phase: the user's approval of the phase's tasks passes it, not this click", () => {
    const m = atGate({}, { approval: "phase", planned: ["Explore"] });
    expect(phasesLeft(m)).toMatchObject({ phase: "Build", why: "gate" });
    expect(gateForUser(m)).toBeNull();
  });

  it("is none while the mission is running on an error", () => {
    expect(phasesLeft(atGate({ error: "The Manager stopped." }))).toMatchObject({ why: "gate" });
    expect(gateForUser(atGate({ error: "The Manager stopped." }))).toBeNull();
  });

  it("is none unless the mission runs", () => {
    for (const state of ["redaction", "plan", "terminee"] as const) expect(gateForUser(atGate({ state }))).toBeNull();
  });
});

// --- The phases moving on, and the gates of a whole plan: the store, a Fleet and its Manager ---

beforeAll(async () => {
  mockIPC(() => undefined);
  await nodesStore.getState().create("boss", { workspaceId: "w1", kind: "terminal", payload: { title: "Boss", name: "Boss", agent: "claude", cwd: "C:/w", shell: "default", command: "" } });
  for (const id of ["fleet", "alone", "generic", "pending"]) {
    await nodesStore.getState().create(id, { workspaceId: "w1", kind: "fleet", payload: { name: id, mission: mission() } });
  }
});

/** What a line typed at once does: it is recorded as told. */
const typedAtOnce = (_to: string, _line: string, typed?: () => void) => typed?.();
const put = (id: string, m: Mission) => nodesStore.getState().update(id, { mission: m });
const flowOfFleet = (id = "fleet") => missionOf(nodesStore.getState().nodes[id])!.flow!;
const told = () => vi.mocked(notify).mock.calls.map(([to, line]) => [to, line]);
const toldTo = (to: string) => vi.mocked(notify).mock.calls.filter(([who]) => who === to).map(([, line]) => line);
const pumped = () => vi.mocked(pumpQueue).mock.calls.map(([id]) => id);

/** The queue moves on through a dynamic import: let it land in its own test, never in the next one's. */
afterEach(() => vi.dynamicImportSettled());

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(notify).mockImplementation(typedAtOnce);
  forgetPhaseNews();
  put("fleet", mission({ manager: "boss" }));
  put("alone", mission());
  put("generic", { ...NEW_MISSION, state: "en_cours" });
  put("pending", mission({ state: "plan", flow: flow({ opened: ["Explore"], planned: ALL }) }));
});

/** Explore through (merged), its sub-task in the plan; the later phases' tasks wait in the queue. */
const afterExplore = (extra: Partial<Mission> = {}, flowExtra: Partial<MissionFlow> = {}): Mission =>
  mission({
    manager: "boss",
    flow: flow({ opened: ["Explore"], planned: ALL, ...flowExtra }),
    plan: [sub("Scout it", "Explore")],
    members: [merged("Thor", "Scout it")],
    queue: [queued("Make", "Build"), queued("Test", "Build"), queued("Look", "Review"), queued("Launch", "Ship")],
    ...extra,
  });

describe("the phases moving on: a whole plan", () => {
  it("tells the Manager once, when the phase settled and the next has a gate and tasks, and opens nothing", async () => {
    put("fleet", afterExplore());
    advancePhases("fleet");
    expect(told()).toEqual([["boss", t().lines.gateWhole("Explore", "Build", "Build it?", 2)]]);
    const line = told()[0][1] as string;
    expect(line).toContain('Phase "Explore" settled');
    expect(line).toContain('Phase "Build" waits at its gate with its 2 tasks');
    expect(line).toContain('need_user, gate "Build": Build it?');
    expect(line).toContain("pass_gate");
    expect(flowOfFleet().opened).toEqual(["Explore"]);
    expect(flowOfFleet().told).toEqual(["Build:gate"]);
    await vi.dynamicImportSettled();
    expect(pumped()).toEqual([]);
  });

  it("never tells it twice: not at the next look, nor after the line was typed", () => {
    put("fleet", afterExplore());
    advancePhases("fleet");
    advancePhases("fleet");
    checkPhases();
    advancePhases("fleet");
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("queues it once while the Manager cannot hear: the line is recorded as told only once typed", () => {
    const waiting: (() => void)[] = [];
    vi.mocked(notify).mockImplementation((_to, _line, typed) => void (typed && waiting.push(typed)));
    put("fleet", afterExplore());
    advancePhases("fleet");
    advancePhases("fleet");
    checkPhases();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(flowOfFleet().told).toBeUndefined();
    waiting[0]();
    expect(flowOfFleet().told).toEqual(["Build:gate"]);
    advancePhases("fleet");
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("tells again for a later mission of the same fleet", () => {
    put("fleet", afterExplore({ startedAt: 1 }));
    advancePhases("fleet");
    forgetPhaseNews();
    put("fleet", afterExplore({ startedAt: 2 }));
    advancePhases("fleet");
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it("waits while the current phase has not settled: nothing is told", () => {
    put("fleet", afterExplore({ members: [member("Thor", "Scout it")] }));
    advancePhases("fleet");
    expect(notify).not.toHaveBeenCalled();
    expect(flowOfFleet().opened).toEqual(["Explore"]);
  });

  it("opens a next phase with no gate at once, tells the Manager 'opens', and moves the queue on", async () => {
    put("fleet", afterExplore({ plan: [sub("Scout it", "Explore"), sub("Make", "Build")], members: [merged("Thor", "Scout it"), merged("Loki", "Make")], queue: [queued("Look", "Review"), queued("Check", "Review")] }, { opened: ["Explore", "Build"] }));
    advancePhases("fleet");
    expect(flowOfFleet().opened).toEqual(["Explore", "Build", "Review"]);
    expect(told()).toEqual([["boss", t().lines.opens("Build", "Review", 2)]]);
    expect(told()[0][1]).toContain('Phase "Review" opens, with no gate: its 2 tasks start as seats free up.');
    expect(flowOfFleet().told).toEqual(["Review:open"]);
    await vi.dynamicImportSettled();
    expect(pumped()).toEqual(["fleet"]);
  });

  it("passes an empty gated phase, as its gate guards nothing, and goes on to the next", () => {
    // Build holds no task: after Explore settled, Build opens, is settled at once, and Review (no gate) opens, whose
    // tasks wait.
    put("fleet", afterExplore({ queue: [queued("Look", "Review")] }));
    advancePhases("fleet");
    expect(flowOfFleet().opened).toEqual(["Explore", "Build", "Review"]);
    expect(told()).toEqual([
      ["boss", t().lines.opens("Explore", "Build", 0)],
      ["boss", t().lines.opens("Build", "Review", 1)],
    ]);
    expect(told()[0][1]).toContain('Phase "Build" has no task in the plan: it is passed.');
    expect(flowOfFleet().told).toEqual(["Build:open", "Review:open"]);
  });

  it("stops at the next gate that has tasks, whatever it passed before it", () => {
    put("fleet", afterExplore({ queue: [queued("Launch", "Ship")] }));
    advancePhases("fleet");
    // Build, Review passed (no task); Ship has a gate and a task: told to ask.
    expect(flowOfFleet().opened).toEqual(["Explore", "Build", "Review"]);
    expect(toldTo("boss")).toEqual([t().lines.opens("Explore", "Build", 0), t().lines.opens("Build", "Review", 0), t().lines.gateWhole("Review", "Ship", "Ship it?", 1)]);
    expect(flowOfFleet().told).toEqual(["Build:open", "Review:open", "Ship:gate"]);
  });

  it("passes the last empty phases to the end, the mission then ending as today's", () => {
    put("fleet", afterExplore({ queue: undefined }));
    advancePhases("fleet");
    expect(flowOfFleet().opened).toEqual(ALL);
    expect(phasesLeft(missionOf(nodesStore.getState().nodes.fleet))).toBeNull();
  });

  it("tells a Fleet that runs the mission itself, no Manager, in the Fleet's own terminal", () => {
    put("alone", { ...afterExplore(), manager: undefined });
    advancePhases("alone");
    expect(told()).toEqual([["alone", t().lines.gateWhole("Explore", "Build", "Build it?", 2)]]);
  });

  it("never says anything about the first phase's gate: the go-ahead was that gate", () => {
    const withFirstGate = [{ ...PHASES[0], gate: "Start exploring?" }, ...PHASES.slice(1)];
    // Before the go-ahead nothing moves; after it, the lines name later phases only.
    put("fleet", afterExplore({ flow: { ...flow({ opened: [], planned: ALL }), phases: withFirstGate } }));
    advancePhases("fleet");
    expect(notify).not.toHaveBeenCalled();
    put("fleet", afterExplore({ flow: { ...flow({ opened: ["Explore"], planned: ALL }), phases: withFirstGate } }));
    advancePhases("fleet");
    checkPhases();
    expect(notify).toHaveBeenCalled();
    for (const [, line] of told()) {
      expect(line).not.toContain("Start exploring?");
      expect(line).not.toContain('Phase "Explore" waits at its gate');
      expect(line).not.toContain('gate "Explore"');
    }
    expect(flowOfFleet().told?.some((key) => key.startsWith("Explore:"))).toBe(false);
  });
});

describe("the phases moving on: approval by phase", () => {
  const settledByPhase = (extra: Partial<Mission> = {}, flowExtra: Partial<MissionFlow> = {}): Mission =>
    afterExplore({ queue: undefined, flow: byPhase({ opened: ["Explore"], planned: ["Explore"], ...flowExtra }), ...extra });

  it("tells the Fleet the gate and the Manager to wait, once each, and opens nothing", async () => {
    put("fleet", settledByPhase());
    advancePhases("fleet");
    advancePhases("fleet");
    expect(told()).toEqual([
      ["fleet", t().lines.gateFleet("Explore", "Build", "Build it?")],
      ["boss", t().lines.waitFleet("Explore", "Build")],
    ]);
    expect(told()[0][1]).toContain('ask the user "Build it?"');
    expect(told()[0][1]).toContain("propose_plan");
    expect(told()[0][1]).toContain("stop_mission");
    expect(flowOfFleet().opened).toEqual(["Explore"]);
    expect(flowOfFleet().told).toEqual(["Build:gate", "Build:wait"]);
    await vi.dynamicImportSettled();
    expect(pumped()).toEqual([]);
  });

  it("does not tell the Manager a thing when the Fleet is its own runner", () => {
    put("alone", { ...settledByPhase(), manager: undefined });
    advancePhases("alone");
    expect(told()).toEqual([["alone", t().lines.gateFleet("Explore", "Build", "Build it?")]]);
  });

  it("opens a next phase with no gate, tells the Fleet to plan it and the Manager to wait, and moves the queue on", async () => {
    put("fleet", settledByPhase({ plan: [sub("Scout it", "Explore"), sub("Make", "Build")], members: [merged("Thor", "Scout it"), merged("Loki", "Make")] }, { opened: ["Explore", "Build"], planned: ["Explore", "Build"] }));
    advancePhases("fleet");
    expect(flowOfFleet().opened).toEqual(["Explore", "Build", "Review"]);
    expect(flowOfFleet().planned).toEqual(["Explore", "Build"]);
    expect(told()).toEqual([
      ["fleet", t().lines.planFleet("Build", "Review")],
      ["boss", t().lines.waitFleet("Build", "Review")],
    ]);
    expect(told()[0][1]).toContain('add its tasks with add_tasks, each with phase "Review"');
    expect(phasesLeft(missionOf(nodesStore.getState().nodes.fleet))).toEqual({ phase: "Review", why: "plan" });
    await vi.dynamicImportSettled();
    expect(pumped()).toEqual(["fleet"]);
    advancePhases("fleet");
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it("waits for the phase to settle, as a whole plan does", () => {
    put("fleet", settledByPhase({ members: [member("Thor", "Scout it")] }));
    advancePhases("fleet");
    expect(notify).not.toHaveBeenCalled();
  });
});

describe("the phases' look", () => {
  it("is a no-op for a mission that does not run, one with no flow, one with no phase, and one before the go-ahead", () => {
    put("fleet", mission({ flow: flow({ planned: ALL }) }));
    advancePhases("fleet");
    advancePhases("pending");
    advancePhases("generic");
    advancePhases("nobody");
    put("fleet", mission({ flow: { phases: [], approval: "whole", targets: true, opened: [], planned: [] } }));
    advancePhases("fleet");
    expect(notify).not.toHaveBeenCalled();
  });

  it("moves on every running mission that has phases, and no other", () => {
    put("fleet", afterExplore());
    put("alone", { ...afterExplore(), manager: undefined });
    put("pending", { ...afterExplore(), manager: undefined, state: "plan" });
    put("generic", { ...NEW_MISSION, state: "en_cours", plan: [sub("A", undefined)], members: [merged("Thor", "A")] });
    checkPhases();
    expect(told().map(([to]) => to).sort()).toEqual(["alone", "boss"]);
    expect(toldTo("pending")).toEqual([]);
    expect(toldTo("generic")).toEqual([]);
    expect(missionOf(nodesStore.getState().nodes.generic)!.flow).toBeUndefined();
  });
});

describe("asking a gate", () => {
  const g = () => t().gate;

  it("records the phase as asked and gives it back, whatever the case of its name", () => {
    put("fleet", afterExplore());
    const phase = askGate("fleet", " build ");
    expect(phase).toEqual(PHASES[1]);
    expect(flowOfFleet().asked).toBe("Build");
    // The mission's other fields stay as they were.
    expect(flowOfFleet().opened).toEqual(["Explore"]);
    expect(missionOf(nodesStore.getState().nodes.fleet)!.queue).toHaveLength(4);
  });

  it("is refused on a mission with no phases: Generic, or no mission", () => {
    expect(askGate("generic", "Build")).toBe(g().none);
    expect(askGate("nobody", "Build")).toBe(g().none);
    put("fleet", mission({ flow: { phases: [], approval: "whole", targets: true, opened: [], planned: [] } }));
    expect(askGate("fleet", "Build")).toBe(g().none);
  });

  it("is refused under approval by phase: the Fleet asks, and the user's approval of the tasks is the answer", () => {
    put("fleet", afterExplore({ flow: byPhase({ opened: ["Explore"], planned: ["Explore"] }) }));
    expect(askGate("fleet", "Build")).toBe(g().byApproval);
    expect(flowOfFleet().asked).toBeUndefined();
  });

  it("is refused for a title that is no phase, listing them", () => {
    put("fleet", afterExplore());
    const refused = askGate("fleet", "Deploy");
    expect(refused).toBe(g().unknown("Deploy", ALL));
    expect(refused).toContain('"Explore", "Build", "Review", "Ship"');
  });

  it("is refused for the first phase, which the go-ahead opened: its gate is never asked again", () => {
    put("fleet", afterExplore());
    expect(askGate("fleet", "Explore")).toBe(g().open("Explore"));
    expect(askGate("fleet", "explore")).toBe(g().open("Explore"));
    expect(flowOfFleet().asked).toBeUndefined();
    // Nor a phase that opened since.
    put("fleet", afterExplore({}, { opened: ["Explore", "Build"] }));
    expect(askGate("fleet", "Build")).toBe(g().open("Build"));
  });

  it("is refused for a phase that is not at its gate now, saying where the mission waits", () => {
    put("fleet", afterExplore({ members: [member("Thor", "Scout it")] }));
    const left = phasesLeft(missionOf(nodesStore.getState().nodes.fleet));
    expect(left).toEqual({ phase: "Build", why: "before", after: "Explore" });
    expect(askGate("fleet", "Build")).toBe(g().notNow("Build", left));
    expect(askGate("fleet", "Build")).toContain('"Explore" has not settled yet');
    // Another phase waits at the gate.
    put("fleet", afterExplore());
    expect(askGate("fleet", "Review")).toBe(g().notNow("Review", phasesLeft(missionOf(nodesStore.getState().nodes.fleet))));
    expect(askGate("fleet", "Review")).toContain('the next phase is "Build"');
    expect(flowOfFleet().asked).toBeUndefined();
  });

  it("is refused for a phase with no task in the plan: its gate guards nothing", () => {
    put("fleet", afterExplore({ queue: undefined }));
    expect(askGate("fleet", "Build")).toBe(g().notNow("Build", { phase: "Build", why: "open", after: "Explore" }));
  });
});

describe("passing a gate", () => {
  const g = () => t().gate;
  const asked = (extra: Partial<Mission> = {}, flowExtra: Partial<MissionFlow> = {}) => {
    put("fleet", afterExplore(extra, flowExtra));
    askGate("fleet", "Build");
  };

  it("is refused before the gate was asked, with the question to ask", () => {
    put("fleet", afterExplore());
    const result = passGate("fleet", "boss", "Build", "yes");
    expect(result).toEqual({ refused: g().askFirst("Build", "Build it?") });
    expect((result as { refused: string }).refused).toContain('need_user and gate "Build": Build it?');
    expect(flowOfFleet().opened).toEqual(["Explore"]);
    expect(notify).not.toHaveBeenCalled();
  });

  it("is refused without the user's answer, however it was asked", () => {
    asked();
    expect(passGate("fleet", "boss", "Build", "")).toEqual({ refused: g().answerMissing });
    expect(flowOfFleet().opened).toEqual(["Explore"]);
    expect(flowOfFleet().asked).toBe("Build");
  });

  it("is refused under approval by phase, asked or not", () => {
    put("fleet", afterExplore({ flow: byPhase({ opened: ["Explore"], planned: ["Explore"], asked: "Build" }) }));
    expect(passGate("fleet", "boss", "Build", "yes")).toEqual({ refused: g().byApproval });
    expect(notify).not.toHaveBeenCalled();
  });

  it("is refused for the first phase, open since the go-ahead", () => {
    asked();
    expect(passGate("fleet", "boss", "Explore", "yes")).toEqual({ refused: g().open("Explore") });
    expect(flowOfFleet().opened).toEqual(["Explore"]);
  });

  it("is refused on a mission with no phases, and for a title that is no phase", () => {
    expect(passGate("generic", "boss", "Build", "yes")).toEqual({ refused: g().none });
    expect(passGate("nobody", "boss", "Build", "yes")).toEqual({ refused: g().none });
    asked();
    expect(passGate("fleet", "boss", "Deploy", "yes")).toEqual({ refused: g().unknown("Deploy", ALL) });
  });

  it("is refused for a phase that is not at its gate", () => {
    put("fleet", afterExplore({ members: [member("Thor", "Scout it")] }, { asked: "Build" }));
    const left = phasesLeft(missionOf(nodesStore.getState().nodes.fleet));
    expect(passGate("fleet", "boss", "Build", "yes")).toEqual({ refused: g().notNow("Build", left) });
  });

  it("is refused once asked for a phase that is no longer at its gate", () => {
    asked();
    expect(passGate("fleet", "boss", "Review", "yes")).toEqual({ refused: g().notNow("Review", phasesLeft(missionOf(nodesStore.getState().nodes.fleet))) });
    expect(flowOfFleet().opened).toEqual(["Explore"]);
  });

  it("opens the phase once asked and answered, tells the Fleet the gate was passed, and moves the queue on", async () => {
    asked();
    const result = passGate("fleet", "boss", "build", "Yes, go ahead");
    expect(result).toEqual({ said: g().passed("Build", 2) });
    expect((result as { said: string }).said).toContain('Phase "Build" is open: its 2 tasks start as seats free up.');
    expect(flowOfFleet().opened).toEqual(["Explore", "Build"]);
    expect(flowOfFleet().asked).toBeUndefined();
    expect(told()).toEqual([["fleet", t().lines.gatePassed("Boss", "Build", "Yes, go ahead")]]);
    expect(told()[0][1]).toContain('Boss passed the gate of phase "Build" with the user\'s answer: "Yes, go ahead".');
    await vi.dynamicImportSettled();
    expect(pumped()).toEqual(["fleet"]);
  });

  it("records that the Manager passed it, with the user's answer: not a click of the user's", () => {
    asked();
    passGate("fleet", "boss", "Build", "Yes, go ahead");
    expect(flowOfFleet().passed).toEqual([{ phase: "Build", by: "manager", answer: "Yes, go ahead" }]);
  });

  it("records an answer given on several lines as one line, and takes none that is only blank", () => {
    asked();
    expect(passGate("fleet", "boss", "Build", "  \n  ")).toEqual({ refused: g().answerMissing });
    expect(flowOfFleet().passed).toBeUndefined();
    passGate("fleet", "boss", "Build", "Yes,\n  go ahead\r\n now ");
    expect(flowOfFleet().passed).toEqual([{ phase: "Build", by: "manager", answer: "Yes, go ahead now" }]);
    expect(told()).toEqual([["fleet", t().lines.gatePassed("Boss", "Build", "Yes, go ahead now")]]);
  });

  it("records nothing when it refuses", () => {
    put("fleet", afterExplore());
    passGate("fleet", "boss", "Build", "yes");
    askGate("fleet", "Build");
    passGate("fleet", "boss", "Build", "");
    passGate("fleet", "boss", "Explore", "yes");
    expect(flowOfFleet().passed).toBeUndefined();
  });

  it("names the mission's Manager, as need_user does, when the caller's node is gone", () => {
    asked();
    passGate("fleet", "ghost", "Build", "ok");
    expect(told()[0][1]).toContain(`${managerNameOf("fleet")} passed the gate of phase "Build"`);
    expect(told()[0][1]).not.toContain("The Manager passed");
  });

  it("opens a phase once only: a second pass finds it open", () => {
    asked();
    expect(passGate("fleet", "boss", "Build", "ok")).toHaveProperty("said");
    expect(passGate("fleet", "boss", "Build", "ok")).toEqual({ refused: g().open("Build") });
    expect(flowOfFleet().opened).toEqual(["Explore", "Build"]);
  });

  it("leaves the phase after it to the look: when Build settles, Review opens by itself", () => {
    asked({ plan: [sub("Scout it", "Explore"), sub("Make", "Build"), sub("Test", "Build")], members: [merged("Thor", "Scout it"), merged("Loki", "Make"), merged("Odin", "Test")], queue: [queued("Look", "Review"), queued("Launch", "Ship")] });
    passGate("fleet", "boss", "Build", "ok");
    vi.mocked(notify).mockClear();
    advancePhases("fleet");
    expect(flowOfFleet().opened).toEqual(["Explore", "Build", "Review"]);
    expect(toldTo("boss")).toEqual([t().lines.opens("Build", "Review", 1)]);
  });
});

describe("the user opening a gate from the mission panel", () => {
  const g = () => t().gate;
  const L = () => t().lines;

  it("opens the phase at its gate with no question asked first: their click is the answer", () => {
    put("fleet", afterExplore());
    expect(flowOfFleet().asked).toBeUndefined();
    const result = passGateByUser("fleet", "Build", "");
    expect(result).toEqual({ said: g().passed("Build", 2) });
    expect(flowOfFleet().opened).toEqual(["Explore", "Build"]);
    expect(flowOfFleet().passed).toEqual([{ phase: "Build", by: "user", answer: "" }]);
  });

  it("opens the phase the Manager asked with need_user too, and the question is no longer asked", () => {
    put("fleet", afterExplore());
    askGate("fleet", "Build");
    expect(flowOfFleet().asked).toBe("Build");
    passGateByUser("fleet", "Build", "Go");
    expect(flowOfFleet().asked).toBeUndefined();
    expect(flowOfFleet().opened).toEqual(["Explore", "Build"]);
  });

  it("takes the phase whatever its case, and records the flow's own title", () => {
    put("fleet", afterExplore());
    expect(passGateByUser("fleet", " build ", "")).toHaveProperty("said");
    expect(flowOfFleet().opened).toEqual(["Explore", "Build"]);
    expect(flowOfFleet().passed?.[0].phase).toBe("Build");
  });

  it("records what they typed on one line", () => {
    put("fleet", afterExplore());
    passGateByUser("fleet", "Build", "  Yes,\n   go ahead\r\n ");
    expect(flowOfFleet().passed).toEqual([{ phase: "Build", by: "user", answer: "Yes, go ahead" }]);
  });

  it("tells the Fleet and the Manager, each in its own words, and moves the queue on", async () => {
    put("fleet", afterExplore());
    passGateByUser("fleet", "Build", "Looks right");
    expect(told()).toEqual([
      ["fleet", L().gateOpenedByUser("Build", "Looks right", 2)],
      ["boss", L().gateOpenedByUserManager("Build", "Looks right", 2)],
    ]);
    expect(toldTo("fleet")[0]).toContain('The user opened phase "Build" at its gate from the mission panel, answering: "Looks right".');
    expect(toldTo("boss")[0]).toContain("no pass_gate is needed, and no need_user for it");
    await vi.dynamicImportSettled();
    expect(pumped()).toEqual(["fleet"]);
  });

  it("says the click had no words when none were typed", () => {
    put("fleet", afterExplore());
    passGateByUser("fleet", "Build", "  ");
    expect(toldTo("fleet")).toEqual([L().gateOpenedByUser("Build", "", 2)]);
    expect(toldTo("fleet")[0]).toContain("with no words of their own");
    expect(toldTo("boss")).toEqual([L().gateOpenedByUserManager("Build", "", 2)]);
  });

  it("tells the Fleet alone when it runs the mission itself, with no Manager", () => {
    put("alone", afterExplore({ manager: undefined }));
    passGateByUser("alone", "Build", "Go");
    expect(told()).toEqual([["alone", L().gateOpenedByUser("Build", "Go", 2)]]);
  });

  it("keeps the gates passed before, and adds this one after them", () => {
    put(
      "fleet",
      afterExplore(
        {
          plan: [sub("Scout it", "Explore"), sub("Make", "Build"), sub("Test", "Build"), sub("Look", "Review")],
          members: [merged("Thor", "Scout it"), merged("Loki", "Make"), merged("Odin", "Test"), merged("Freya", "Look")],
          queue: [queued("Launch", "Ship")],
        },
        { opened: ["Explore", "Build", "Review"], passed: [{ phase: "Build", by: "manager", answer: "ok" }] },
      ),
    );
    expect(passGateByUser("fleet", "Ship", "Ship it")).toEqual({ said: g().passed("Ship", 1) });
    expect(flowOfFleet().passed).toEqual([
      { phase: "Build", by: "manager", answer: "ok" },
      { phase: "Ship", by: "user", answer: "Ship it" },
    ]);
  });

  it("opens a phase once only: a second click finds it open, and records nothing more", () => {
    put("fleet", afterExplore());
    expect(passGateByUser("fleet", "Build", "")).toHaveProperty("said");
    vi.mocked(notify).mockClear();
    expect(passGateByUser("fleet", "Build", "")).toEqual({ refused: g().open("Build") });
    expect(flowOfFleet().passed).toHaveLength(1);
    expect(notify).not.toHaveBeenCalled();
  });

  it("is refused for the first phase, open since the go-ahead", () => {
    put("fleet", afterExplore());
    expect(passGateByUser("fleet", "Explore", "")).toEqual({ refused: g().open("Explore") });
  });

  it("is refused for a phase that is no phase of the mission, listing them", () => {
    put("fleet", afterExplore());
    expect(passGateByUser("fleet", "Deploy", "")).toEqual({ refused: g().unknown("Deploy", ALL) });
  });

  it("is refused for a phase that is not at its gate, saying where the mission waits", () => {
    put("fleet", afterExplore());
    expect(passGateByUser("fleet", "Review", "")).toEqual({ refused: g().notNow("Review", phasesLeft(missionOf(nodesStore.getState().nodes.fleet))) });
    put("fleet", afterExplore({ members: [member("Thor", "Scout it")] }));
    const left = phasesLeft(missionOf(nodesStore.getState().nodes.fleet));
    expect(left).toEqual({ phase: "Build", why: "before", after: "Explore" });
    expect(passGateByUser("fleet", "Build", "")).toEqual({ refused: g().notNow("Build", left) });
  });

  it("is refused under approval by phase: the user's approval of the phase's tasks passes it", () => {
    put("fleet", afterExplore({ flow: byPhase({ opened: ["Explore"], planned: ["Explore"] }) }));
    expect(passGateByUser("fleet", "Build", "")).toEqual({ refused: g().byApproval });
  });

  it("is refused on a mission with no phases, or no mission", () => {
    expect(passGateByUser("generic", "Build", "")).toEqual({ refused: g().none });
    expect(passGateByUser("nobody", "Build", "")).toEqual({ refused: g().none });
  });

  it("is refused unless the mission runs: no phase waits at its gate then", () => {
    put("fleet", afterExplore({ state: "terminee" }));
    expect(passGateByUser("fleet", "Build", "")).toEqual({ refused: g().notNow("Build", null) });
    expect(passGateByUser("pending", "Build", "")).toEqual({ refused: g().notNow("Build", null) });
  });

  it("changes nothing and tells nobody when it is refused", async () => {
    put("fleet", afterExplore());
    const before = flowOfFleet();
    for (const phase of ["Explore", "Deploy", "Review"]) expect(passGateByUser("fleet", phase, "Go")).toHaveProperty("refused");
    expect(flowOfFleet()).toEqual(before);
    expect(notify).not.toHaveBeenCalled();
    await vi.dynamicImportSettled();
    expect(pumped()).toEqual([]);
  });
});

describe("the phases moving on, again", () => {
  it("tells the next phase again once its phase settles again: a task that joined it since keeps it from settling first", async () => {
    vi.mocked(notify).mockImplementation(typedAtOnce);
    const base = { manager: "boss", plan: [sub("Scout it", "Explore"), sub("Again", "Explore")], queue: [] };
    // Told once Explore settled, then a task of Explore started again (hand_off, add_tasks).
    put("fleet", mission({ ...base, flow: byPhase({ opened: ["Explore"], planned: ["Explore"], told: ["Build:gate", "Build:wait"] }), members: [merged("Thor", "Scout it"), member("Loki", "Again", { sentAt: 1 })] }));
    advancePhases("fleet");
    expect(flowOfFleet().told ?? []).toEqual([]);
    expect(told()).toEqual([]);
    // Through again: the Fleet is told the gate once more.
    put("fleet", { ...missionOf(nodesStore.getState().nodes.fleet)!, members: [merged("Thor", "Scout it"), merged("Loki", "Again")] });
    advancePhases("fleet");
    expect(toldTo("fleet")).toEqual([t().lines.gateFleet("Explore", "Build", PHASES[1].gate)]);
  });

  it("leaves a closed fleet's mission where it is: it moves on once the fleet is open again", async () => {
    const { setFleetClosed } = await import("./store");
    put("fleet", afterExplore({}, { opened: ["Explore"], planned: ALL }));
    setFleetClosed("fleet", true);
    try {
      checkPhases();
      expect(told()).toEqual([]);
    } finally {
      setFleetClosed("fleet", false);
    }
    checkPhases();
    expect(told().length).toBeGreaterThan(0);
  });
});
