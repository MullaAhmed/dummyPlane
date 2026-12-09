// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { currentWaitingAgents, waitingAgents } from "@/agents/waitingAgents";
import { agentActivityStore, personActivities, withDecision } from "@/store/agentActivity";
import { fleetDecisionsStore } from "@/store/fleetDecisions";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { messages } from "@/i18n";
import { tallyAgents } from "@/agents/agentState";
import { filterCounts, panelStateOf } from "@/agents/agentsView";
import { blockedMembers, decisionOf, installFleetDecisions, questionOf } from "./decisions";
import type { FlowPhase, MissionFlow } from "./flow";
import { leftoversStore, type LeftoversRequest } from "./leftovers";
import { missionMessages } from "./messages";
import { NEW_MISSION, type LandRequest, type Member, type Mission } from "./mission";

// Excalidraw does not load under Vitest (roughjs): the leftovers' question reaches it through the toasts' canvas check.
vi.mock("@excalidraw/excalidraw", () => ({}));

const plan: Mission = { ...NEW_MISSION, state: "plan", name: "Checkout coupons", plan: [1, 2, 3, 4].map((n) => ({ title: `Task ${n}`, brief: "", agent: "nouveau", budgetMin: 20 })) };
const landing: LandRequest = { target: "main", branch: "dummyplane/coupons", tip: "abc1234", commits: [], count: 2, fastForward: true, at: 500 };
const finished: Mission = { ...NEW_MISSION, state: "terminee", name: "Checkout coupons", project: "C:/code", worktree: "C:/code/.wt", landing };
const leftovers: LeftoversRequest = { at: 700, project: "C:/code", leftovers: { worktrees: [], branches: [], trash: [], strays: [] } as never };

/** Explore, Build behind a gate, then Ship with none: a typed mission whose Explore is through, so that Build waits at its gate. */
const PHASES: FlowPhase[] = [
  { title: "Explore", gate: "", roles: [] },
  { title: "Build", gate: "Build it?", roles: [] },
  { title: "Ship", gate: "", roles: [] },
];
const scout: Member = { nodeId: "n-thor", name: "Thor", task: "Scout it", budgetMin: 10, linked: false, branch: "b", worktree: "w", sentAt: 0, report: { summary: "ok", status: "termine", at: 1 }, merged: true };
const flowAt = (extra: Partial<MissionFlow> = {}): MissionFlow => ({ phases: PHASES, approval: "whole", opened: ["Explore"], planned: PHASES.map((p) => p.title), ...extra });
const atGate: Mission = {
  ...NEW_MISSION,
  state: "en_cours",
  name: "Checkout coupons",
  maxAgents: 4,
  flow: flowAt(),
  plan: [{ title: "Scout it", brief: "", agent: "nouveau", budgetMin: 10, phase: "Explore" }],
  members: [scout],
  queue: [{ title: "Make", brief: "", budgetMin: 10, phase: "Build" }],
};

/** A Fleet of workspace w1, its mission `mission`, its last report `report`. */
const fleet = (mission?: Mission, report?: "done"): NodeRecord =>
  ({
    workspaceId: "w1",
    kind: "fleet",
    payload: {
      name: "Atlas",
      ...(mission ? { mission } : {}),
      session: { title: "Atlas", name: "Atlas", agent: "claude", cwd: "C:/code", shell: "default", command: "", ...(report ? { lastReport: { status: report, summary: "Planned" } } : {}) },
    },
  }) as NodeRecord;

describe("decisionOf", () => {
  it("reads a plan waiting for the go-ahead, changes to the waiting tasks, Land and Clean up as the panel asks them", () => {
    expect(decisionOf(plan)).toEqual({ kind: "plan" });
    expect(decisionOf({ ...plan, state: "en_cours", amendment: { task: "More", tasks: [], drop: [] } })).toEqual({ kind: "changes" });
    expect(decisionOf(finished)).toEqual({ kind: "land", at: 500 });
    expect(decisionOf({ ...finished, state: "en_cours" })).toEqual({ kind: "land", at: 500 });
    expect(decisionOf(undefined, leftovers)).toEqual({ kind: "leftovers", at: 700 });
    expect(decisionOf(plan, leftovers)).toEqual({ kind: "leftovers", at: 700 });
  });

  it("waits on nothing while nothing is asked: a task to write, a team at work, a launch that failed, an overnight run that launches itself", () => {
    expect(decisionOf(undefined)).toBeNull();
    expect(decisionOf(NEW_MISSION)).toBeNull();
    expect(decisionOf({ ...plan, state: "lancement" })).toBeNull();
    expect(decisionOf({ ...plan, state: "en_cours" })).toBeNull();
    expect(decisionOf({ ...finished, landing: undefined })).toBeNull();
    // The panel shows the error instead, beside the red dot.
    expect(decisionOf({ ...plan, error: "git failed" })).toBeNull();
    expect(decisionOf({ ...plan, overnight: true, autoLaunch: true })).toBeNull();
    // A Land question of a mission that cannot land any more (cleaned up to a new draft) is no question.
    expect(decisionOf({ ...NEW_MISSION, landing })).toBeNull();
  });
});

describe("decisionOf, a phase at its gate", () => {
  it("waits on the user to open a whole plan's phase at its gate, as the panel's prompt asks it", () => {
    expect(decisionOf(atGate)).toEqual({ kind: "gate" });
  });

  it("waits on nothing while the phase before has not settled, once the phase is open, or when it has no gate or no task to hold", () => {
    expect(decisionOf({ ...atGate, members: [{ ...scout, report: undefined, merged: undefined }] })).toBeNull();
    expect(decisionOf({ ...atGate, flow: flowAt({ opened: ["Explore", "Build"] }) })).toBeNull();
    expect(decisionOf({ ...atGate, queue: [] })).toBeNull();
    expect(decisionOf({ ...atGate, queue: [{ title: "Look", brief: "", budgetMin: 10, phase: "Ship" }], flow: flowAt({ opened: ["Explore", "Build"] }) })).toBeNull();
  });

  it("waits on nothing under approval by phase: the approval of the phase's tasks is the Fleet's amendment, not this click", () => {
    expect(decisionOf({ ...atGate, flow: flowAt({ approval: "phase", planned: ["Explore"] }) })).toBeNull();
  });

  it("waits on nothing on an error, nor unless the mission runs", () => {
    expect(decisionOf({ ...atGate, error: "The Manager stopped." })).toBeNull();
    for (const state of ["redaction", "plan", "terminee"] as const) expect(decisionOf({ ...atGate, state })).not.toEqual({ kind: "gate" });
  });

  it("comes after Clean up and the changes to the waiting tasks, which the panel asks first", () => {
    expect(decisionOf(atGate, leftovers)).toEqual({ kind: "leftovers", at: 700 });
    expect(decisionOf({ ...atGate, amendment: { task: "More", tasks: [], drop: [] } })).toEqual({ kind: "changes" });
  });

  it("stands over a Land question asked earlier: no Land while a phase is left, the panel offers none and land refuses it", () => {
    expect(decisionOf({ ...atGate, landing })).toEqual({ kind: "gate" });
    // Ended (finished, or stopped by the Fleet) with its later phases never opened: nothing is left to run, it lands.
    expect(decisionOf({ ...atGate, state: "terminee", landing })).toEqual({ kind: "land", at: 500 });
  });

  it("is no decision for a mission with no phases: a Generic mission at work", () => {
    expect(decisionOf({ ...NEW_MISSION, state: "en_cours" })).toBeNull();
    expect(decisionOf({ ...atGate, flow: { phases: [], approval: "whole", targets: true, opened: [], planned: [] } })).toBeNull();
  });
});

describe("installFleetDecisions", () => {
  let uninstall: () => void = () => undefined;
  let now = 1000;

  beforeEach(() => {
    now = 1000;
    nodesStore.setState({ nodes: {} });
    leftoversStore.setState({ asks: {} });
    fleetDecisionsStore.setState({ decisions: {} });
    agentActivityStore.setState({ activities: {}, under: {} });
    terminalStatusStore.setState({ statuses: { atlas: { state: "running" } } });
    workspacesStore.setState({ workspaces: [{ id: "w1", projectId: "p1", name: "Workspace 1", position: 0, pantheon: null, kind: "canvas", folder: null }] });
    uninstall = installFleetDecisions(() => now);
  });

  afterEach(() => uninstall());

  const decision = () => fleetDecisionsStore.getState().decisions.atlas;
  const setMission = (mission: Mission) => nodesStore.setState((s) => ({ nodes: { ...s.nodes, atlas: fleet(mission) } }));

  it("makes a plan proposed a wait from then on, kept at its first date while it stands, and lets go at the go-ahead", () => {
    nodesStore.setState({ nodes: { atlas: fleet(NEW_MISSION) } });
    expect(decision()).toBeUndefined();
    setMission(plan);
    expect(decision()).toEqual({ kind: "plan", since: 1000, message: "Checkout coupons · 4 sub-tasks" });
    now = 2000;
    setMission({ ...plan, name: "Coupons" });
    expect(decision()).toEqual({ kind: "plan", since: 1000, message: "Coupons · 4 sub-tasks" });
    setMission({ ...plan, state: "lancement" });
    expect(decision()).toBeUndefined();
  });

  it("makes a phase at its gate a wait, dated by its first reading, in the panel's words, and lets go once it is open", () => {
    nodesStore.setState({ nodes: { atlas: fleet(NEW_MISSION) } });
    setMission(atGate);
    expect(decision()).toEqual({ kind: "gate", since: 1000, message: messages(missionMessages).gate.title("Build") });
    expect(decision()?.message).toBe("Open the Build phase?");
    // Kept at its first date while it stands: a change to the mission that leaves the gate where it is is no news.
    now = 2000;
    setMission({ ...atGate, name: "Coupons" });
    expect(decision()).toEqual({ kind: "gate", since: 1000, message: "Open the Build phase?" });
    // The user opens it: nothing waits.
    setMission({ ...atGate, flow: flowAt({ opened: ["Explore", "Build"] }) });
    expect(decision()).toBeUndefined();
  });

  it("reads a Fleet that waits at a gate as waiting, with the gate as what it waits on", () => {
    nodesStore.setState({ nodes: { atlas: fleet(NEW_MISSION, "done") } });
    agentActivityStore.getState().apply({ nodeId: "atlas", activity: "idle", since: 10 });
    setMission(atGate);
    expect(personActivities().atlas).toEqual({ activity: "waiting", since: 1000, message: "Open the Build phase?", decision: "gate" });
  });

  it("dates Land and Clean up by their question, and says what they ask in the panel's words", () => {
    nodesStore.setState({ nodes: { atlas: fleet({ ...finished, landing: undefined }) } });
    setMission(finished);
    expect(decision()).toEqual({ kind: "land", since: 500, message: "Land the mission on main?" });
    setMission({ ...finished, landing: undefined });
    expect(decision()).toBeUndefined();
    leftoversStore.setState({ asks: { atlas: leftovers } });
    expect(decision()).toEqual({ kind: "leftovers", since: 700, message: "Clean up the leftovers of past missions?" });
    leftoversStore.setState({ asks: {} });
    expect(decision()).toBeUndefined();
  });

  it("marks a decision found as its Fleet is first read as standing (no new alert), and a later one as news", () => {
    // Its project opens: the Fleet is read with its plan pending.
    nodesStore.setState({ nodes: { atlas: fleet(plan) } });
    expect(decision()).toMatchObject({ kind: "plan", standing: true });
    // The user lands the plan; the mission finishes, and the Fleet asks to land it: that one is news.
    setMission({ ...plan, state: "en_cours" });
    setMission(finished);
    expect(decision()).toEqual({ kind: "land", since: 500, message: "Land the mission on main?" });
  });

  it("leaves the Fleet's agent as it is: a line still reaches its terminal, while the person reads Waiting", () => {
    nodesStore.setState({ nodes: { atlas: fleet(NEW_MISSION, "done") } });
    agentActivityStore.getState().apply({ nodeId: "atlas", activity: "idle", since: 10 });
    setMission(plan);
    expect(agentActivityStore.getState().activities.atlas.activity).toBe("idle");
    expect(personActivities().atlas).toEqual({ activity: "waiting", since: 1000, message: "Checkout coupons · 4 sub-tasks", decision: "plan" });
    expect(currentWaitingAgents()).toEqual([
      { id: "atlas", kind: "fleet", name: "Atlas", workspaceId: "w1", since: 1000, message: "Checkout coupons · 4 sub-tasks", decision: "plan" },
    ]);
    // A Fleet that is not running waits on nothing, as an agent's question.
    const stopped = { atlas: { state: "stopped" as const } };
    expect(waitingAgents(["w1"], nodesStore.getState().nodes, stopped, personActivities())).toEqual([]);
  });

  it("keeps the same reading object while nothing changes: a hook re-renders only on news", () => {
    setMission(plan);
    expect(personActivities()).toBe(personActivities());
  });
});

/** A running team agent of workspace w1 whose last report is `status` (its terminal's, the one new work clears). */
const agentNode = (report?: "blocked" | "done"): NodeRecord =>
  ({
    workspaceId: "w1",
    kind: "terminal",
    payload: { name: "Aquaman", title: "Aquaman", agent: "claude", cwd: "C:/code", shell: "default", command: "", ...(report ? { lastReport: { status: report, summary: "Which codes?" } } : {}) },
  }) as NodeRecord;
const asking: Member = {
  nodeId: "n-aqua",
  name: "Aquaman",
  task: "Write the tests",
  budgetMin: 20,
  linked: false,
  branch: "b",
  worktree: "w",
  sentAt: 0,
  report: { summary: "No coupon codes in the test data.\n\nWhich codes should the tests use?", status: "bloque", at: 4000 },
};
const running: Mission = { ...NEW_MISSION, state: "en_cours", name: "Checkout coupons", members: [asking, { ...scout, nodeId: "n-thor" }] };

describe("a team member that reported blocked", () => {
  let uninstall: () => void = () => undefined;
  let now = 1000;
  const wait = () => fleetDecisionsStore.getState().decisions["n-aqua"];

  beforeEach(() => {
    now = 1000;
    leftoversStore.setState({ asks: {} });
    fleetDecisionsStore.setState({ decisions: {} });
    agentActivityStore.setState({ activities: { atlas: { activity: "idle", since: 1 }, "n-aqua": { activity: "idle", since: 2 }, "n-thor": { activity: "idle", since: 3 } }, under: {} });
    terminalStatusStore.setState({ statuses: { atlas: { state: "running" }, "n-aqua": { state: "running" }, "n-thor": { state: "running" } } });
    workspacesStore.setState({ workspaces: [{ id: "w1", projectId: "p1", name: "Workspace 1", position: 0, pantheon: null, kind: "canvas", folder: null }] });
    nodesStore.setState({ nodes: { atlas: fleet(NEW_MISSION), "n-aqua": agentNode("blocked"), "n-thor": agentNode("done") } });
    uninstall = installFleetDecisions(() => now);
  });

  afterEach(() => uninstall());

  const setMission = (mission: Mission, aqua = agentNode("blocked")) => nodesStore.setState((s) => ({ nodes: { ...s.nodes, atlas: fleet(mission), "n-aqua": aqua } }));

  it("asks the person, as its own wait: its question's first line, dated by its report", () => {
    setMission(running);
    expect(wait()).toEqual({ kind: "blocked", since: 4000, message: "No coupon codes in the test data." });
    expect(questionOf(asking)).toBe("No coupon codes in the test data.");
    expect(blockedMembers(running, nodesStore.getState().nodes).map((m) => m.name)).toEqual(["Aquaman"]);
    // Its Fleet waits on nothing of its own: the question is the member's.
    expect(fleetDecisionsStore.getState().decisions.atlas).toBeUndefined();
  });

  it("counts as Waiting once: in the counts, the lane's filters and the waiting list, not as done and not twice", () => {
    setMission(running);
    const { nodes } = nodesStore.getState();
    const { statuses } = terminalStatusStore.getState();
    const tally = tallyAgents(["atlas", "n-aqua", "n-thor"], nodes, statuses, personActivities());
    expect(tally.waiting).toBe(1);
    expect(panelStateOf(statuses["n-aqua"] ?? { state: "stopped" }, personActivities()["n-aqua"], "blocked")).toBe("waiting");
    expect(filterCounts([{ state: "waiting" }, { state: "idle" }, { state: "idle" }]).waiting).toBe(1);
    expect(currentWaitingAgents()).toEqual([{ id: "n-aqua", kind: "terminal", name: "Aquaman", workspaceId: "w1", since: 4000, message: "No coupon codes in the test data.", decision: "blocked" }]);
    // The mission's clock and stalls read the agent itself: it still rests on its report.
    expect(agentActivityStore.getState().activities["n-aqua"].activity).toBe("idle");
  });

  it("is a new wait with each report, so a second blocked report alerts again", () => {
    setMission(running);
    const first = wait();
    now = 2000;
    setMission({ ...running, name: "Coupons" });
    expect(wait()).toEqual(first);
    setMission({ ...running, members: [{ ...asking, report: { ...asking.report!, summary: "Which currency?", at: 9000 } }, running.members[1]] });
    expect(wait()).toEqual({ kind: "blocked", since: 9000, message: "Which currency?" });
  });

  it("lets go when the person answers (new work clears its report), it works again, or nobody is waiting on it any more", () => {
    setMission(running);
    expect(wait()).toBeDefined();
    // The first line typed into it clears the terminal's report: the wait is over.
    setMission(running, agentNode());
    expect(wait()).toBeUndefined();
    setMission(running);
    // A task taken over by another agent, one the Manager dropped, a merged and closed member, a mission no longer at work.
    setMission({ ...running, members: [{ ...asking, handedTo: "Batman" }, running.members[1]] });
    expect(wait()).toBeUndefined();
    setMission({ ...running, members: [{ ...asking, abandoned: true }, running.members[1]] });
    expect(wait()).toBeUndefined();
    setMission({ ...running, members: [{ ...asking, cleanedUp: true }, running.members[1]] });
    expect(wait()).toBeUndefined();
    setMission({ ...running, state: "terminee" });
    expect(wait()).toBeUndefined();
  });

  it("is at work, not waiting, once it works again while its report still stands", () => {
    setMission(running);
    agentActivityStore.getState().apply({ nodeId: "n-aqua", activity: "working", since: 5000 });
    expect(personActivities()["n-aqua"].activity).toBe("working");
    expect(currentWaitingAgents()).toEqual([]);
  });

  it("is found standing as its Fleet is first read: counted, told already; one reported later is news", () => {
    uninstall();
    fleetDecisionsStore.setState({ decisions: {} });
    nodesStore.setState({ nodes: { atlas: fleet(running), "n-aqua": agentNode("blocked"), "n-thor": agentNode("done") } });
    uninstall = installFleetDecisions(() => now);
    expect(wait()).toMatchObject({ kind: "blocked", standing: true });
    setMission({ ...running, members: [{ ...asking, report: { ...asking.report!, at: 9000 } }, running.members[1]] });
    // A report that comes after the app started is news, whatever stood before it.
    expect(wait()).toEqual({ kind: "blocked", since: 9000, message: "No coupon codes in the test data." });
  });
});

describe("withDecision", () => {
  const asked = { kind: "plan" as const, since: 5, message: "Coupons · 4 sub-tasks" };

  it("reads a Fleet that waits on a decision as waiting, whatever its terminal does", () => {
    expect(withDecision(undefined, asked)).toEqual({ activity: "waiting", since: 5, message: "Coupons · 4 sub-tasks", decision: "plan" });
    expect(withDecision({ activity: "working", since: 1 }, asked)).toMatchObject({ activity: "waiting", decision: "plan" });
  });

  it("reads a blocked member as waiting unless it works again", () => {
    const blocked = { kind: "blocked" as const, since: 4, message: "Which codes?" };
    expect(withDecision({ activity: "idle", since: 1 }, blocked)).toEqual({ activity: "waiting", since: 4, message: "Which codes?", decision: "blocked" });
    const working = { activity: "working" as const, since: 6 };
    expect(withDecision(working, blocked)).toBe(working);
  });

  it("keeps a question on its screen as what it waits on, and a Fleet whose Claude exited waits on nothing", () => {
    const question = { activity: "waiting" as const, since: 3, message: "May I run the tests?" };
    expect(withDecision(question, asked)).toBe(question);
    const left = { activity: "idle" as const, since: 3, left: true };
    expect(withDecision(left, asked)).toBe(left);
    expect(withDecision(question, undefined)).toBe(question);
  });
});
