// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { canvasStore } from "@/canvas/canvasStore";
import { launchGroup } from "@/agents/groups";
import { addTerminal } from "@/agents/terminals";
import { fleetTypesStore } from "@/fleetTypes/store";
import { GENERIC_SWITCHES, type FleetPhase, type FleetRole, type FleetType } from "@/fleetTypes/types";
import { messages } from "@/i18n";
import { missionAddAgent, missionMerge, missionPrepare } from "@/ipc/mission";
import { agentMessages } from "@/mcp/messages";
import { terminalStatusStore } from "@/store/terminalStatus";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { modelRouterStore } from "@/app/modelRouterSetting";
import { subagentSettingsStore } from "@/app/subagentSettings";
import type { TerminalPayload } from "@/nodes/types";
import { notify } from "./events";
import { flowOf } from "./flow";
import { launchMission, newMember, reassignTask } from "./launch";
import type { Member, Mission, SubTask } from "./mission";
import { askGate, forgetPhaseNews, passGate } from "./phases";
import { afterReport, forgetTold, pumpQueue } from "./queue";
import { missionOf, setMission, updateMember } from "./store";

/**
 * A typed mission's phases from the go-ahead on (docs/design/fleets.md, "The switches, as built"): the go-ahead of a
 * whole plan opens its first phase only and holds the rest in the queue; the queue starts none of them while their phase
 * is not open, whatever seats are free, then tells the Manager when one waits at its gate; a gate passed starts its tasks;
 * every other way a task starts (a new agent for it, a reassign, a new group's agent) refuses a held one. A Generic
 * go-ahead is as it was.
 */

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/ipc/mission", () => ({ missionPrepare: vi.fn(), missionAddAgent: vi.fn(), missionMerge: vi.fn(), missionCleanup: vi.fn(), missionDiscard: vi.fn(), missionRemoveAgent: vi.fn() }));
vi.mock("@/ipc/fleetScratch", () => ({ fleetScratchFolder: vi.fn() }));
vi.mock("@/ipc/pty", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/ipc/pty")>()),
  ptySendText: vi.fn(() => Promise.resolve()),
  ptyWrite: vi.fn(() => Promise.resolve()),
}));
vi.mock("@/nodes/terminal/registry", () => ({ relaunchTerminal: vi.fn(() => Promise.resolve()), stopTerminal: vi.fn(), hasFocus: vi.fn(() => false), touchedAgo: vi.fn(() => Infinity), isLiveInRust: vi.fn(() => false), xtermOf: vi.fn(), quietFor: vi.fn(() => 0), typedAgo: vi.fn(() => Infinity), freshText: vi.fn(() => ""), markForAutostart: vi.fn() }));
vi.mock("@/agents/groups", () => ({ launchGroup: vi.fn(), closeGroup: vi.fn(), showGroups: vi.fn() }));
vi.mock("@/fleet/fleets", () => ({ linkFleet: vi.fn() }));
vi.mock("@/agents/terminals", () => ({ addTerminal: vi.fn(), removeNodes: vi.fn() }));
vi.mock("@/agents/broadcast", () => ({ pauseAgents: vi.fn(() => Promise.resolve(1)) }));
vi.mock("@/canvas/arrive", () => ({ showNode: vi.fn() }));
vi.mock("./ready", () => ({ whenReady: vi.fn(() => Promise.resolve(true)) }));
vi.mock("./events", () => ({ notify: vi.fn() }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { warning: vi.fn(), error: vi.fn(), success: vi.fn(), info: vi.fn() }) }));
// The board and its Manager are scene work (`./manager.test.ts`): a go-ahead here gets board b1 and Manager m1.
vi.mock("./manager", async (importOriginal) => {
  const original = await importOriginal<typeof import("./manager")>();
  const terminals = await import("@/agents/terminals");
  const store = await import("./store");
  return {
    ...original,
    setUpBoard: vi.fn(async (fleetId: string) => {
      store.setMission(fleetId, { board: "b1", manager: "m1", boardMade: true });
      return { boardId: "b1", boardMade: true, managerId: "m1", managerMade: true };
    }),
    addTeamMember: vi.fn((workspaceId: string, managerId: string, payload: TerminalPayload, task: string, arrival: never) =>
      terminals.addTerminal(workspaceId, { ...payload, spawnedBy: managerId, task }, { x: 0, y: 0 }, null, arrival),
    ),
    reflowTeam: vi.fn(),
    undoSetup: vi.fn(),
    removeManager: vi.fn(),
  };
});

const P = () => messages(agentMessages).phases;

const role = (name: string): FleetRole => ({ name, description: `${name} does its part.`, presetId: null, level: null, maxAtOnce: null, isolation: "own" });
const phase = (title: string, gate: string, roles: string[]): FleetPhase => ({ title, goal: `${title}.`, roles, gate });
const WHOLE: FleetType = {
  id: "t-flow",
  name: "Flow audit",
  description: "Harness, capture, audit.",
  playbook: "",
  roles: [role("Harness"), role("Journey"), role("Auditor")],
  phases: [phase("Harness", "Does this plan suit you?", ["Harness"]), phase("Capture", "Is this your app?", ["Journey"]), phase("Audit", "", [])],
  switches: { ...GENERIC_SWITCHES, planApproval: "whole" },
  maxActive: null,
  reportsFolder: "",
  scratchFolder: "",
  templateId: null,
};
const ALL = ["Harness", "Capture", "Audit"];

const session: TerminalPayload = { title: "Chef", name: "Chef", agent: "claude", cwd: "C:/code/proj", shell: "default", command: "", claudeSessionId: "s0", role: "orchestrator" };
const done = { summary: "Harness built", status: "termine" as const, at: 600_000 };
const member = (nodeId: string, name: string, task: string, extra: Partial<Member> = {}): Member => ({ nodeId, name, task, budgetMin: 20, linked: false, branch: `dummyplane/auth-${nodeId}`, worktree: `C:/w/${nodeId}`, sentAt: 0, ...extra });
const sub = (title: string, phaseTitle: string, extra: Partial<SubTask> = {}): SubTask => ({ title, brief: `Do ${title}`, agent: "nouveau", budgetMin: 20, phase: phaseTitle, ...extra });
const BUILD = sub("Build", "Harness", { role: { name: "Harness" } });
const SHOOT = sub("Shoot", "Capture", { role: { name: "Journey" } });
const REVIEW = sub("Review", "Audit");
const waiting = ({ agent: _agent, ...task }: SubTask) => task;

const missionFrame = { id: "f1", name: "Mission Auth", x: 0, y: 0, width: 800, height: 500, memberIds: [] as string[], group: { role: "general" as const, pantheon: "egyptian" } };
const missionNow = () => missionOf(nodesStore.getState().nodes.chef)!;
const lines = () => vi.mocked(notify).mock.calls.map(([, line]) => line);
const told = (to: string) => vi.mocked(notify).mock.calls.filter(([id]) => id === to).map(([, line]) => line);
const tasks = () => missionNow().members.map((m) => m.task);
const queued = () => (missionNow().queue ?? []).map((task) => task.title);
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
/** What a phase moving on starts is imported late: wait for it before saying that nothing started. */
const settle = async () => {
  await vi.dynamicImportSettled();
  await tick();
};
let made = 0;

async function setup(mission: Partial<Mission>) {
  await nodesStore.getState().create("chef", {
    workspaceId: "w1",
    kind: "fleet",
    payload: { name: "Chef", session, mission: { state: "en_cours", maxAgents: 4, name: "Auth", project: "C:/code/proj", slug: "auth", branch: "dummyplane/auth", worktree: "C:/w/auth", startedAt: 0, frameId: "f1", plan: [], members: [], queue: [], ...mission } },
  });
}

/** A typed fleet of `type`, its plan proposed (the flow stored with it) and awaiting the go-ahead. */
async function planned(plan: SubTask[], extra: Partial<Mission> = {}, type: FleetType = WHOLE) {
  fleetTypesStore.setState({ byProject: { p1: { types: [type] } }, status: { p1: "ready" } });
  await setup({ state: "plan", plan, flow: flowOf(type), ...extra });
  nodesStore.getState().update("chef", { fleetTypeId: type.id });
}

/** A typed mission under way, the harness (phase 1) built and merged or not: its Manager m1 runs it. */
async function runs(flow: { opened: string[]; planned?: string[] }, mission: Partial<Mission>, type: FleetType = WHOLE) {
  fleetTypesStore.setState({ byProject: { p1: { types: [type] } }, status: { p1: "ready" } });
  await setup({ manager: "m1", board: "b1", flow: { ...flowOf(type)!, planned: ALL, ...flow }, ...mission });
  nodesStore.getState().update("chef", { fleetTypeId: type.id });
}

beforeEach(() => {
  modelRouterStore.setState({ on: false, levels: {} });
  subagentSettingsStore.setState({ stopFinished: false });
  mockIPC(() => undefined);
  vi.clearAllMocks();
  // A line typed runs its callback only where a test says so (the phases record what they told once it was typed).
  vi.mocked(notify).mockReset();
  forgetPhaseNews();
  forgetTold("chef");
  terminalStatusStore.setState({ restarts: {} });
  workspacesStore.setState({ activeId: "w1", projectId: "p1", workspaces: [{ id: "w1", projectId: "p1", name: "A", position: 0, pantheon: null, kind: "canvas", folder: null }] });
  canvasStore.setState({ api: { getSceneElements: () => [], getSceneElementsIncludingDeleted: () => [] } as never, frames: [missionFrame], links: {} });
  vi.mocked(missionPrepare).mockResolvedValue({ slug: "auth", branch: "dummyplane/auth", path: "C:/w/auth" });
  vi.mocked(missionMerge).mockResolvedValue({ merge: { kind: "merged" }, uncommitted: false, head: "c0ffee" });
  vi.mocked(missionAddAgent).mockImplementation(async (_project, slug, agent) => ({ slug, branch: `dummyplane/${slug}-${agent.toLowerCase()}`, path: `C:/w/${agent.toLowerCase()}` }));
  made = 0;
  vi.mocked(addTerminal).mockImplementation(async () => {
    const id = `n${++made}`;
    terminalStatusStore.getState().set(id, { state: "running" });
    return id;
  });
  for (const id of ["chef", "m1"]) terminalStatusStore.getState().set(id, { state: "running" });
});

// What a go-ahead or a pump left running ends before the next test begins.
afterEach(settle);

describe("the go-ahead of a whole plan with phases", () => {
  it("starts the sub-tasks of the first phase only, queues the later ones, and opens the first phase", async () => {
    await planned([BUILD, sub("Walk", "Harness", { role: { name: "Harness" } }), SHOOT, REVIEW]);
    await launchMission("chef");
    await vi.waitFor(() => expect(missionNow().state).toBe("en_cours"));
    expect(tasks()).toEqual(["Build", "Walk"]);
    expect(missionAddAgent).toHaveBeenCalledTimes(2);
    expect(missionNow().plan?.map((s) => s.title)).toEqual(["Build", "Walk"]);
    // The later phases wait, in the order of the plan, each with its phase.
    expect(missionNow().queue).toEqual([expect.objectContaining({ title: "Shoot", phase: "Capture" }), expect.objectContaining({ title: "Review", phase: "Audit" })]);
    expect(missionNow().queue?.[0]).not.toHaveProperty("agent");
    // The go-ahead answered the first phase's gate; every phase of a whole plan is approved with it.
    expect(missionNow().flow).toMatchObject({ approval: "whole", opened: ["Harness"], planned: ALL });
    expect(missionNow().flow?.asked).toBeUndefined();
    expect(missionNow().flow?.told).toBeUndefined();
  });

  it("holds the later phases' sub-tasks though Max agents leave seats, and starts none of them when the queue pumps", async () => {
    await planned([BUILD, SHOOT, REVIEW], { maxAgents: 4 });
    await launchMission("chef");
    await vi.waitFor(() => expect(missionNow().state).toBe("en_cours"));
    await settle();
    expect(missionAddAgent).toHaveBeenCalledTimes(1);
    await pumpQueue("chef");
    await pumpQueue("chef");
    await settle();
    expect(missionAddAgent).toHaveBeenCalledTimes(1);
    expect(tasks()).toEqual(["Build"]);
    expect(queued()).toEqual(["Shoot", "Review"]);
  });

  it("tells no line the first phase's gate: the go-ahead was its answer", async () => {
    await planned([BUILD, SHOOT, REVIEW]);
    await launchMission("chef");
    await vi.waitFor(() => expect(missionNow().state).toBe("en_cours"));
    await pumpQueue("chef");
    await settle();
    expect(lines().some((line) => line.includes("Does this plan suit you?"))).toBe(false);
    expect(told("m1").some((line) => line.includes("waits at its gate"))).toBe(false);
  });

  it("tells the Manager the next phase waits at its gate once the first merged, and still starts nothing", async () => {
    // Typed at once: the mission records what it told, as `flow.told`, which is why it is never told twice.
    vi.mocked(notify).mockImplementation((_to, _line, typed) => typed?.());
    await planned([BUILD, SHOOT, REVIEW]);
    await launchMission("chef");
    await vi.waitFor(() => expect(missionNow().members[0]?.sentAt).toEqual(expect.any(Number)));
    const { nodeId } = missionNow().members[0];
    updateMember("chef", nodeId, { report: done });
    await afterReport("chef", nodeId);
    await settle();
    expect(missionMerge).toHaveBeenCalledTimes(1);
    expect(missionNow().members[0].merged).toBe(true);
    const gate = P().lines.gateWhole("Harness", "Capture", "Is this your app?", 1);
    expect(told("m1")).toContain(gate);
    expect(missionNow().flow?.told).toEqual(["Capture:gate"]);
    expect(gate).toBe(`Phase "Harness" settled: every task of it is done and merged. Phase "Capture" waits at its gate with its 1 task: ask the user with need_user, gate "Capture": Is this your app? Once they answer, call pass_gate with their answer: its tasks start then. The question also stands in the Fleet's mission panel, where the user may open the phase themselves: you are told then, and pass_gate is not needed. Nothing to finish meanwhile.`);
    // The Manager hears it once, however often the queue looks again; no seat is taken, and the idle team is told nothing of an empty queue.
    await pumpQueue("chef");
    await afterReport("chef", nodeId);
    await settle();
    expect(told("m1").filter((line) => line === gate)).toHaveLength(1);
    expect(missionAddAgent).toHaveBeenCalledTimes(1);
    expect(queued()).toEqual(["Shoot", "Review"]);
    expect(missionNow().flow?.opened).toEqual(["Harness"]);
    expect(lines().some((line) => line === messages(agentMessages).lines.queueEmpty(false) || line === messages(agentMessages).lines.queueStuck(2))).toBe(false);
  });

  it("starts the phase's tasks once its gate was asked and passed, and the next phase's still not", async () => {
    await planned([BUILD, SHOOT, REVIEW]);
    await launchMission("chef");
    await vi.waitFor(() => expect(missionNow().members[0]?.sentAt).toEqual(expect.any(Number)));
    const { nodeId } = missionNow().members[0];
    updateMember("chef", nodeId, { report: done });
    await afterReport("chef", nodeId);
    expect(passGate("chef", "m1", "Capture", "Yes, it is my app")).toEqual({ refused: P().gate.askFirst("Capture", "Is this your app?") });
    expect(askGate("chef", "Capture")).toMatchObject({ title: "Capture" });
    expect(missionNow().flow?.asked).toBe("Capture");
    expect(passGate("chef", "m1", "Capture", "Yes, it is my app")).toEqual({ said: P().gate.passed("Capture", 1) });
    expect(told("chef")).toContainEqual(expect.stringContaining('passed the gate of phase "Capture" with the user\'s answer: "Yes, it is my app"'));
    await vi.waitFor(() => expect(tasks()).toEqual(["Build", "Shoot"]));
    await settle();
    expect(missionNow().flow).toMatchObject({ opened: ["Harness", "Capture"] });
    expect(missionNow().flow?.asked).toBeUndefined();
    expect(queued()).toEqual(["Review"]);
    expect(missionAddAgent).toHaveBeenCalledTimes(2);
  });

  it("starts a held phase's tasks when its phase is opened by hand and the queue pumps", async () => {
    await planned([BUILD, SHOOT, REVIEW]);
    await launchMission("chef");
    await vi.waitFor(() => expect(missionNow().state).toBe("en_cours"));
    await settle();
    setMission("chef", { flow: { ...missionNow().flow!, opened: ["Harness", "Capture"] } });
    await pumpQueue("chef");
    await vi.waitFor(() => expect(tasks()).toEqual(["Build", "Shoot"]));
    expect(queued()).toEqual(["Review"]);
  });
});

describe("a phase with no gate", () => {
  it("opens at once once the one before settled: the Manager is told, and its tasks start", async () => {
    await runs(
      { opened: ["Harness", "Capture"] },
      {
        plan: [BUILD, SHOOT],
        members: [member("n1", "Aquaman", "Build", { report: done, merged: true }), member("n2", "Batman", "Shoot", { report: done, merged: true })],
        queue: [waiting(REVIEW)],
      },
    );
    await pumpQueue("chef");
    await vi.waitFor(() => expect(tasks()).toEqual(["Build", "Shoot", "Review"]));
    expect(missionNow().flow?.opened).toEqual(["Harness", "Capture", "Audit"]);
    expect(told("m1")).toContain(P().lines.opens("Capture", "Audit", 1));
    expect(P().lines.opens("Capture", "Audit", 1)).toBe('Phase "Capture" settled. Phase "Audit" opens, with no gate: its 1 task starts as seats free up.');
  });

  it("is passed with a word when the plan has no task for it, though it has a gate", async () => {
    // Harness settled, and the gate of Capture guards nothing: no task of it was planned.
    await runs({ opened: ["Harness"] }, { plan: [BUILD], members: [member("n1", "Aquaman", "Build", { report: done, merged: true })], queue: [waiting(REVIEW)] });
    await pumpQueue("chef");
    await vi.waitFor(() => expect(missionNow().flow?.opened).toEqual(["Harness", "Capture", "Audit"]));
    expect(told("m1")).toContain(P().lines.opens("Harness", "Capture", 0));
    expect(told("m1")).toContain(P().lines.opens("Capture", "Audit", 1));
    expect(P().lines.opens("Harness", "Capture", 0)).toBe('Phase "Harness" settled. Phase "Capture" has no task in the plan: it is passed.');
    await vi.waitFor(() => expect(tasks()).toEqual(["Build", "Review"]));
  });
});

describe("every other way a task starts refuses a held one", () => {
  const held = { phase: "Capture", why: "before" as const, after: "Harness" };

  it("newMember makes no agent, nor worktree, for a task whose phase is not open", async () => {
    await runs({ opened: ["Harness"] }, { plan: [BUILD], members: [member("n1", "Aquaman", "Build")], queue: [waiting(SHOOT)] });
    expect(await newMember("chef", "w1", missionNow(), SHOOT)).toBe(P().heldStart("Shoot", held));
    expect(P().heldStart("Shoot", held)).toBe('"Shoot" does not start: its phase "Capture" opens once "Harness" settled (every task of it done and merged).');
    expect(missionAddAgent).not.toHaveBeenCalled();
    expect(addTerminal).not.toHaveBeenCalled();
    // Once the phase before settled and it waits at its gate, it says so.
    await runs({ opened: ["Harness"] }, { plan: [BUILD], members: [member("n1", "Aquaman", "Build", { report: done, merged: true })], queue: [waiting(SHOOT)] });
    expect(await newMember("chef", "w1", missionNow(), SHOOT)).toBe(P().heldStart("Shoot", { phase: "Capture", why: "gate", after: "Harness", gate: "Is this your app?" }));
    expect(missionAddAgent).not.toHaveBeenCalled();
  });

  it("newMember makes an agent for a task whose phase is open", async () => {
    await runs({ opened: ["Harness"] }, { plan: [], queue: [waiting(BUILD)] });
    const made = await newMember("chef", "w1", missionNow(), BUILD);
    expect(made).toMatchObject({ task: "Build", nodeId: "n1" });
    expect(missionAddAgent).toHaveBeenCalledTimes(1);
  });

  it("the new group's path, of a mission with no Manager, refuses before it makes any worktree or group", async () => {
    canvasStore.setState({ frames: [] });
    await runs({ opened: ["Harness"] }, { manager: undefined, board: undefined, frameId: undefined, plan: [BUILD], members: [member("n1", "Aquaman", "Build")], queue: [waiting(SHOOT)] });
    vi.mocked(launchGroup).mockResolvedValue({ frameId: "f9", nodeIds: ["n7"] });
    expect(await newMember("chef", "w1", missionNow(), SHOOT)).toBe(P().heldStart("Shoot", held));
    expect(missionAddAgent).not.toHaveBeenCalled();
    expect(launchGroup).not.toHaveBeenCalled();
    // The same path, for a task of an open phase, makes both: the refusal is the phase's.
    terminalStatusStore.getState().set("n7", { state: "running" });
    expect(await newMember("chef", "w1", missionNow(), BUILD)).toMatchObject({ task: "Build", nodeId: "n7" });
    expect(missionAddAgent).toHaveBeenCalledTimes(1);
    expect(launchGroup).toHaveBeenCalledTimes(1);
  });

  it("reassign gives a task of a phase not open to no agent: a new one, nor one that reported", async () => {
    await runs(
      { opened: ["Harness"] },
      { plan: [BUILD, { ...SHOOT, agent: "Batman" }], members: [member("n1", "Aquaman", "Build", { report: done, merged: true }), member("n2", "Batman", "Shoot")] },
    );
    expect(await reassignTask("chef", "n2", "nouveau")).toBe(P().heldStart("Shoot", { phase: "Capture", why: "gate", after: "Harness", gate: "Is this your app?" }));
    expect(await reassignTask("chef", "n2", "Aquaman")).toBe(P().heldStart("Shoot", { phase: "Capture", why: "gate", after: "Harness", gate: "Is this your app?" }));
    expect(missionAddAgent).not.toHaveBeenCalled();
    expect(missionNow().members[1].handedTo).toBeUndefined();
  });

  it("reassign still gives a task of an open phase to a new agent", async () => {
    await runs({ opened: ["Harness"] }, { plan: [{ ...BUILD, agent: "Batman" }], members: [member("n2", "Batman", "Build")] });
    expect(await reassignTask("chef", "n2", "nouveau")).toEqual({ name: expect.any(String) });
    expect(missionAddAgent).toHaveBeenCalledTimes(1);
  });
});

describe("a Generic go-ahead", () => {
  it("starts every sub-task of its plan, as before: no flow, no hold, nothing queued by a phase", async () => {
    await setup({ state: "plan", plan: [sub("Build", "Harness"), sub("Shoot", "Capture"), sub("Review", "Audit")].map(({ phase: _phase, ...task }) => task) });
    await launchMission("chef");
    await vi.waitFor(() => expect(missionNow().state).toBe("en_cours"));
    expect(tasks()).toEqual(["Build", "Shoot", "Review"]);
    expect(missionAddAgent).toHaveBeenCalledTimes(3);
    expect(queued()).toEqual([]);
    expect(missionNow()).not.toHaveProperty("flow");
    await settle();
    expect(lines().some((line) => line.includes("gate"))).toBe(false);
  });

  it("holds nothing by a phase a task of its plan carries by hand: a mission with no flow has no phase to open", async () => {
    await setup({ state: "plan", plan: [BUILD, SHOOT, REVIEW] });
    await launchMission("chef");
    await vi.waitFor(() => expect(missionNow().state).toBe("en_cours"));
    expect(tasks()).toEqual(["Build", "Shoot", "Review"]);
    expect(queued()).toEqual([]);
    expect(missionNow()).not.toHaveProperty("flow");
  });

  it("keeps the queue a pump starts as it was, a task of a plain mission starting once a seat is free", async () => {
    await setup({ plan: [], members: [member("n1", "Aquaman", "Build", { report: done, merged: true })], queue: [{ title: "Docs", brief: "Write them", budgetMin: 10 }] });
    await pumpQueue("chef");
    await vi.waitFor(() => expect(tasks()).toEqual(["Build", "Docs"]));
    expect(missionNow().queue ?? []).toEqual([]);
    expect(lines().some((line) => line.includes("phase"))).toBe(false);
  });
});
