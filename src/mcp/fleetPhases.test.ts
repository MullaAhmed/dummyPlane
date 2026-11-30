// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { modelRouterStore } from "@/app/modelRouterSetting";
import { fleetTypesStore } from "@/fleetTypes/store";
import { GENERIC_SWITCHES, type FleetPhase, type FleetRole, type FleetType } from "@/fleetTypes/types";
import { messages } from "@/i18n";
import { approveAmendment } from "@/mission/amendment";
import { flowOf, type MissionFlow } from "@/mission/flow";
import { fleetNameOf } from "@/mission/manager";
import { NEW_MISSION, type Member, type Mission, type QueuedTask, type SubTask } from "@/mission/mission";
import { forgetPhaseNews, passGateByUser } from "@/mission/phases";
import { missionOf } from "@/mission/store";
import { fleetSession } from "@/nodes/terminal/launch";
import { nodeNameOf, nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { notify } from "@/mission/events";
import { endMission, newMember } from "@/mission/launch";
import { readSavedFleetTypes } from "@/fleetTypes/ipc";
import { agentMessages } from "./messages";
import { answer } from "./router";

/**
 * A typed fleet's phases at the level of the Fleet's and the Manager's tools (docs/design/fleets.md, "The switches, as
 * built"): what propose_plan and add_tasks require and refuse of a task's phase, what a running mission's amendments do
 * under approval by phase, the gates of a whole plan (need_user with gate, pass_gate), what keeps the mission from ending
 * while a phase is left, and what Generic keeps as it was. Called as an agent calls them, with the English names
 * (`./router`); the lines the agents read are the messages' own (`messages(agentMessages).phases`).
 */

vi.mock("@excalidraw/excalidraw", () => ({}));
// The queue is real here (a tool that moves the phases pumps it): the launch it calls into is not, and starts nobody.
vi.mock("@/mission/launch", () => ({
  endMission: vi.fn(),
  mergeMission: vi.fn(),
  reassignTask: vi.fn(),
  deliveryPending: vi.fn(() => false),
  launchMission: vi.fn(),
  newMember: vi.fn(() => Promise.resolve("no terminal in this test")),
  mergeMember: vi.fn(() => Promise.resolve({ line: "", merged: false, uncommitted: false })),
  assign: vi.fn(() => Promise.resolve()),
  leftBehind: vi.fn(),
  subTaskText: vi.fn(() => ""),
  withTeamNote: vi.fn((_mission: unknown, text: string) => text),
  withTicketNote: vi.fn((_fleetId: string, _mission: unknown, text: string) => text),
}));
vi.mock("@/mission/events", () => ({ notify: vi.fn() }));
vi.mock("@/agents/broadcast", () => ({ pauseAgents: vi.fn(() => Promise.resolve(1)) }));
vi.mock("@/agents/remoteControl", () => ({ setRemoteControl: vi.fn() }));
vi.mock("@/ipc/fleetScratch", () => ({ fleetScratchFolder: vi.fn() }));
vi.mock("@/fleetTypes/ipc", () => ({ readSavedFleetTypes: vi.fn(() => Promise.resolve({ types: [] })), saveFleetTypes: vi.fn() }));
vi.mock("@/nodes/terminal/registry", () => ({ terminalText: vi.fn(() => ""), quietFor: vi.fn(() => 0), typedAgo: vi.fn(() => Infinity), freshText: vi.fn(() => ""), relaunchTerminal: vi.fn(() => Promise.resolve()) }));
vi.mock("@/mission/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/mission/store")>()),
  canvasKnown: vi.fn(() => true),
  linkedTeamAgents: vi.fn(() => [{ nodeId: "batman", name: "Batman" }]),
  linkedGroups: vi.fn(() => []),
}));

const P = () => messages(agentMessages).phases;

const role = (name: string): FleetRole => ({ name, description: `${name} does its part.`, presetId: null, level: null, maxAtOnce: null, isolation: "own" });
const phase = (title: string, gate: string, roles: string[]): FleetPhase => ({ title, goal: `${title}.`, roles, gate });
const FLOW_TYPE: FleetType = {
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
const WHOLE: FleetType = FLOW_TYPE;
const BY_PHASE: FleetType = { ...FLOW_TYPE, switches: { ...GENERIC_SWITCHES, planApproval: "phase" } };
const TITLES = ["Harness", "Capture", "Audit"];

const storeHas = (...types: FleetType[]) => fleetTypesStore.setState({ byProject: { p1: { types } }, status: { p1: "ready" } });
const call = (name: string, args: Record<string, unknown> = {}, nodeId = "chef") => answer({ callId: 1, nodeId, method: "tools/call", params: { name, arguments: args } }) as Promise<{ content: { text: string }[]; isError?: boolean }>;
const textOf = (result: { content: { text: string }[] }) => result.content[0].text;
const missionNow = () => missionOf(nodesStore.getState().nodes.chef)!;
const sub = (title: string, extra: Record<string, unknown> = {}) => ({ title, brief: "Do it", agent: "new", budget_min: 20, ...extra });
const task = (title: string, extra: Record<string, unknown> = {}) => ({ title, brief: "Do it", budget_min: 10, ...extra });
const plan = (...subtasks: object[]) => ({ name: "Audit", task: "Audit the app", subtasks });
const told = (to: string) => vi.mocked(notify).mock.calls.filter(([id]) => id === to).map(([, line]) => line);
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
/** The pump a phase moving on starts is imported late: wait for it before saying that nothing started. */
const settle = async () => {
  await vi.dynamicImportSettled();
  await tick();
};

async function addFleet(options: { typeId?: string } = {}) {
  nodesStore.setState({ nodes: {} });
  await nodesStore.getState().create("chef", {
    workspaceId: "w1",
    kind: "fleet",
    payload: { name: "Chef", session: fleetSession("Chef", { cwd: "C:/code", shell: "default" }, "claude"), ...(options.typeId ? { fleetTypeId: options.typeId } : {}) },
  });
  const terminal = (title: string, extra: object = {}) => ({ title, name: title, agent: "claude" as const, cwd: "C:/code", shell: "default" as const, command: "", ...extra });
  await nodesStore.getState().create("batman", { workspaceId: "w1", kind: "terminal", payload: terminal("Batman") });
  await nodesStore.getState().create("boss", { workspaceId: "w1", kind: "terminal", payload: terminal("Manager", { role: "manager", fleet: "chef" }) });
  await nodesStore.getState().create("robin", { workspaceId: "w1", kind: "terminal", payload: terminal("Robin") });
  await nodesStore.getState().create("aquaman", { workspaceId: "w1", kind: "terminal", payload: terminal("Aquaman") });
  terminalStatusStore.getState().set("chef", { state: "running" });
  terminalStatusStore.getState().set("boss", { state: "running" });
}

/** A fleet of `type`, in the store its fleet types are read from. */
async function use(type: FleetType) {
  storeHas(type);
  await addFleet({ typeId: type.id });
}

const done = { summary: "Done", status: "termine" as const, at: 1 };
const member = (nodeId: string, name: string, title: string, extra: Partial<Member> = {}): Member => ({ nodeId, name, task: title, budgetMin: 20, linked: false, branch: `dummyplane/audit-${nodeId}`, worktree: `C:/w/${nodeId}`, sentAt: 1, ...extra });
const BUILD: SubTask = { title: "Build", brief: "Build the harness", agent: "Robin", budgetMin: 20, phase: "Harness", role: { name: "Harness" } };
const SHOOT: QueuedTask = { title: "Shoot", brief: "Capture the flows", budgetMin: 20, phase: "Capture", role: { name: "Journey" } };
const REVIEW: QueuedTask = { title: "Review", brief: "Audit the captures", budgetMin: 20, phase: "Audit" };
/** The harness built: Robin's report, merged or not. */
const harness = (merged: boolean) => ({ plan: [BUILD], members: [member("robin", "Robin", "Build", { report: done, merged })] });
const ALL = TITLES;

/**
 * A mission under way with its Manager, as the go-ahead of `type` leaves it: `flow` says what is open and planned,
 * `mission` what else it holds. No member runs (no terminal does), so every seat is free.
 */
function runs(type: FleetType, flow: Partial<MissionFlow>, mission: Partial<Mission> = {}) {
  nodesStore.getState().update("chef", {
    mission: { ...NEW_MISSION, state: "en_cours", maxAgents: 3, name: "Audit", manager: "boss", board: "k1", startedAt: Date.now(), members: [], plan: [], queue: [], flow: { ...flowOf(type)!, ...flow }, ...mission },
  });
}

beforeEach(async () => {
  modelRouterStore.setState({ on: false, levels: {} });
  mockIPC(() => undefined);
  workspacesStore.setState({ activeId: "w1", projectId: "p1", workspaces: [{ id: "w1", projectId: "p1", name: "A", position: 0, pantheon: null, kind: "canvas", folder: null }] });
  vi.mocked(notify).mockClear();
  vi.mocked(newMember).mockClear();
  vi.mocked(endMission).mockClear();
  forgetPhaseNews();
  await use(WHOLE);
});

// What a tool moved on may still be starting agents when the test ends: it ends first, so none reads the next one's.
afterEach(settle);

describe("propose_plan on a type with phases, whatever its approval", () => {
  it("requires each sub-task's phase, listing the type's phases when it is left out", async () => {
    const result = await call("propose_plan", plan(sub("Build", { role: "Harness" })));
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(P().plan.phaseMissing(1, TITLES));
    expect(textOf(result)).toBe('Task 1: give its phase (phase), one of this fleet type\'s: "Harness", "Capture", "Audit".');
    expect(missionNow().plan).toBeUndefined();
    // Empty and null are none, as for role.
    for (const given of ["", null]) expect((await call("propose_plan", plan(sub("Build", { role: "Harness", phase: given })))).isError).toBe(true);
  });

  it("refuses a phase the type lacks, listing its phases in order", async () => {
    const result = await call("propose_plan", plan(sub("Build", { role: "Harness", phase: "Ghost" })));
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(P().plan.phaseUnknown(1, "Ghost", TITLES));
    expect(textOf(result)).toBe('Task 1: "Ghost" is no phase of this fleet type. Its phases, in order: "Harness", "Capture", "Audit".');
    const shape = await call("propose_plan", plan(sub("Build", { role: "Harness", phase: 3 })));
    expect(textOf(shape)).toBe(P().plan.phaseShape(1));
    expect(missionNow().plan).toBeUndefined();
  });

  it("matches a phase and a role whatever their case, and stores the phase as the type spells it", async () => {
    const result = await call("propose_plan", plan(sub("Build", { role: " harness ", phase: " harness " }), sub("Shoot", { role: "journey", phase: "CAPTURE" })));
    expect(result.isError).toBeUndefined();
    expect(missionNow().plan).toEqual([expect.objectContaining({ title: "Build", phase: "Harness", role: { name: "Harness" } }), expect.objectContaining({ title: "Shoot", phase: "Capture", role: { name: "Journey" } })]);
    // Read back by mission and queue, which name the phase of each task that has one.
    const entries = (JSON.parse(textOf(await call("mission"))) as { plan: { title: string; phase?: string }[] }).plan;
    expect(entries.map((entry) => entry.phase)).toEqual(["Harness", "Capture"]);
  });

  it("stores the type's flow with the plan: its phases, its approval, nothing opened yet", async () => {
    expect((await call("propose_plan", plan(sub("Build", { role: "Harness", phase: "Harness" })))).isError).toBeUndefined();
    expect(missionNow().flow).toEqual({
      phases: [
        { title: "Harness", gate: "Does this plan suit you?", roles: ["Harness"] },
        { title: "Capture", gate: "Is this your app?", roles: ["Journey"] },
        { title: "Audit", gate: "", roles: [] },
      ],
      approval: "whole",
      opened: [],
      planned: [],
    });
  });

  it("refuses a task whose role does not work in its phase, naming the roles that do, and lets a phase with no roles take any", async () => {
    const result = await call("propose_plan", plan(sub("Build", { role: "Journey", phase: "Harness" })));
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(P().plan.phaseRole(1, "Journey", "Harness", ["Harness"]));
    expect(textOf(result)).toBe('Task 1: the role Journey does not work in phase "Harness", whose roles are Harness. Give it one of them, or the phase its role works in.');
    // Audit names no role: any role of the roster works in it. A task with no role works in any phase.
    const any = await call("propose_plan", plan(sub("Build", { phase: "Harness" }), sub("Review", { role: "Auditor", phase: "Audit" })));
    expect(any.isError).toBeUndefined();
    expect(missionNow().plan?.[1]).toMatchObject({ role: { name: "Auditor" }, phase: "Audit" });
  });

  it("refuses a plan whose first phase has no sub-task that waits for nothing: the go-ahead would open it with nobody at work", async () => {
    const later = await call("propose_plan", plan(sub("Shoot", { role: "Journey", phase: "Capture" })));
    expect(later.isError).toBe(true);
    expect(textOf(later)).toBe(P().plan.phaseFirstStarts("Harness"));
    expect(textOf(later)).toBe('The go-ahead opens the first phase, "Harness": give it at least one sub-task that waits for no other task.');
    // It waits for a task of a later phase: it is the first to wait, not the first to start.
    const waits = await call("propose_plan", plan(sub("Build", { role: "Harness", phase: "Harness", waits_for: ["Shoot"] }), sub("Shoot", { role: "Journey", phase: "Capture" })));
    expect(waits.isError).toBe(true);
    expect(textOf(waits)).toBe(P().plan.phaseFirstStarts("Harness"));
    expect(missionNow().plan).toBeUndefined();
  });

  it("refuses a linked agent's sub-task of a later phase: it starts at the go-ahead, which opens the first phase only", async () => {
    const result = await call("propose_plan", plan(sub("Build", { role: "Harness", phase: "Harness" }), sub("Walk", { agent: "batman", phase: "Capture" })));
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(P().plan.phaseLinked(2, "Harness"));
    // Of the first phase, it starts with it.
    const first = await call("propose_plan", plan(sub("Build", { role: "Harness", phase: "Harness" }), sub("Walk", { agent: "batman", phase: "Harness" })));
    expect(first.isError).toBeUndefined();
    expect(missionNow().plan?.[1]).toMatchObject({ agent: "Batman", phase: "Harness" });
  });
});

describe("propose_plan under approval of the whole plan", () => {
  it("takes the sub-tasks of every phase, the later ones waiting for their phase to open", async () => {
    const result = await call("propose_plan", plan(sub("Build", { role: "Harness", phase: "Harness" }), sub("Shoot", { role: "Journey", phase: "Capture" }), sub("Review", { phase: "Audit" })));
    expect(result.isError).toBeUndefined();
    expect(missionNow().plan?.map((s) => s.phase)).toEqual(["Harness", "Capture", "Audit"]);
    expect(missionNow().flow).toMatchObject({ approval: "whole", opened: [], planned: [] });
  });
});

describe("propose_plan under approval by phase", () => {
  beforeEach(() => use(BY_PHASE));

  it("holds the first phase only: a later phase's sub-task is refused, naming the first", async () => {
    const result = await call("propose_plan", plan(sub("Build", { role: "Harness", phase: "Harness" }), sub("Shoot", { role: "Journey", phase: "Capture" })));
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(P().plan.phaseLaterPlan(2, "Capture", "Harness"));
    expect(missionNow().plan).toBeUndefined();
  });

  it("takes the first phase's sub-tasks, and stores the flow with its approval by phase", async () => {
    const result = await call("propose_plan", plan(sub("Build", { role: "Harness", phase: "Harness" })));
    expect(result.isError).toBeUndefined();
    expect(missionNow().flow).toMatchObject({ approval: "phase", opened: [], planned: [] });
    expect(missionNow().plan).toHaveLength(1);
  });

  it("answers a plan of later phases with the later phase refused, not the first phase's lack of a start", async () => {
    const result = await call("propose_plan", plan(sub("Shoot", { role: "Journey", phase: "Capture" })));
    expect(textOf(result)).toBe(P().plan.phaseLaterPlan(1, "Capture", "Harness"));
  });
});

describe("a Generic fleet", () => {
  it("refuses a phase, reads no fleet type for it, stores no flow, and answers no phase", async () => {
    await addFleet();
    fleetTypesStore.setState({ byProject: {}, status: {} });
    vi.mocked(readSavedFleetTypes).mockClear();
    const refused = await call("propose_plan", plan(sub("Build", { phase: "Harness" })));
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toBe(P().plan.phaseNone(1, "generic"));
    expect(textOf(refused)).toBe("Task 1: a Generic fleet has no phases: leave phase out.");
    expect(missionNow().plan).toBeUndefined();
    const added = await call("add_tasks", { tasks: [task("Docs", { phase: "Audit" })] });
    expect(added.isError).toBe(true);
    expect(textOf(added)).toBe(P().plan.phaseNone(1, "generic"));

    expect((await call("propose_plan", plan(sub("Build"), sub("Login")))).isError).toBeUndefined();
    expect((await call("add_tasks", { tasks: [task("Docs")] })).isError).toBeUndefined();
    expect(readSavedFleetTypes).not.toHaveBeenCalled();
    expect(missionNow().flow).toBeUndefined();
    const mission = JSON.parse(textOf(await call("mission"))) as { plan: object[] };
    const queue = JSON.parse(textOf(await call("queue"))) as { waiting: object[] };
    for (const entry of [...mission.plan, ...queue.waiting]) {
      expect(entry).not.toHaveProperty("phase");
      expect(entry).not.toHaveProperty("held");
    }
    expect(mission).not.toHaveProperty("phases");
  });

  it("has no gate to ask or pass, and nothing to finish by", async () => {
    await addFleet();
    runs(WHOLE, {}, { flow: undefined, members: [member("robin", "Robin", "Build", { report: done, merged: true })], plan: [{ ...BUILD, phase: undefined, role: undefined }] });
    expect(textOf(await call("pass_gate", { phase: "Capture", answer: "yes" }, "boss"))).toBe(P().gate.none);
    expect(textOf(await call("need_user", { reason: "Is this your app?", gate: "Capture" }, "boss"))).toBe(P().gate.none);
    expect(JSON.parse(textOf(await call("mission"))) as object).not.toHaveProperty("phases");
    expect((await call("finish", { summary: "Done." }, "boss")).isError).toBeUndefined();
    expect(endMission).toHaveBeenCalledWith("chef", "Done.");
  });
});

describe("a type with no phase, or none any more", () => {
  it("refuses a phase, saying the type has none, and stores no flow when its budgets are enforced", async () => {
    await use({ ...FLOW_TYPE, phases: [] });
    const refused = await call("propose_plan", plan(sub("Build", { role: "Harness", phase: "Harness" })));
    expect(textOf(refused)).toBe(P().plan.phaseNone(1, "none"));
    expect(textOf(refused)).toBe("Task 1: this mission's fleet type has no phases: leave phase out.");
    expect((await call("propose_plan", plan(sub("Build", { role: "Harness" })))).isError).toBeUndefined();
    expect(missionNow().flow).toBeUndefined();
  });

  it("stores a flow of budget targets alone, with no phase", async () => {
    await use({ ...FLOW_TYPE, phases: [], switches: { ...GENERIC_SWITCHES, budgets: "targets" } });
    expect((await call("propose_plan", plan(sub("Build", { role: "Harness" })))).isError).toBeUndefined();
    expect(missionNow().flow).toEqual({ phases: [], approval: "whole", targets: true, opened: [], planned: [] });
  });

  it("refuses a phase of a type deleted since the fleet was made", async () => {
    storeHas();
    const refused = await call("propose_plan", plan(sub("Build", { phase: "Harness" })));
    expect(textOf(refused)).toBe(P().plan.phaseNone(1, "deleted"));
  });
});

describe("add_tasks on a type with phases", () => {
  it("requires each task's phase, refuses one the type lacks or whose role does not work in it, as propose_plan does", async () => {
    const missing = await call("add_tasks", { tasks: [task("Docs")] });
    expect(missing.isError).toBe(true);
    expect(textOf(missing)).toBe(P().plan.phaseMissing(1, TITLES));
    expect(textOf(await call("add_tasks", { tasks: [task("Docs", { phase: "Ghost" })] }))).toBe(P().plan.phaseUnknown(1, "Ghost", TITLES));
    expect(textOf(await call("add_tasks", { tasks: [task("Docs", { phase: "Harness", role: "Journey" })] }))).toBe(P().plan.phaseRole(1, "Journey", "Harness", ["Harness"]));
    expect(missionNow().queue).toBeUndefined();
  });

  it("stores the phase as the type spells it, and queue shows it", async () => {
    const result = await call("add_tasks", { tasks: [task("Shoot", { phase: " capture ", role: "journey" })] });
    expect(result.isError).toBeUndefined();
    expect(missionNow().queue).toEqual([expect.objectContaining({ title: "Shoot", phase: "Capture" })]);
    // Not held by a phase before the go-ahead: nothing starts then.
    const waiting = (JSON.parse(textOf(await call("queue"))) as { waiting: { title: string; phase?: string; held?: string }[] }).waiting;
    expect(waiting).toEqual([expect.objectContaining({ title: "Shoot", phase: "Capture" })]);
    expect(waiting[0]).not.toHaveProperty("held");
  });

  describe("under approval of the whole plan", () => {
    it("queues a later phase's task of a running mission, held, and says what holds it: the phase before, then its gate", async () => {
      runs(WHOLE, { opened: ["Harness"], planned: ALL }, { ...harness(false) });
      expect((await call("add_tasks", { tasks: [task("Shoot", { phase: "Capture", role: "Journey" })] })).isError).toBeUndefined();
      const waiting = async () => (JSON.parse(textOf(await call("queue", {}, "boss"))) as { waiting: { title: string; phase?: string; held?: string }[] }).waiting;
      expect(await waiting()).toEqual([expect.objectContaining({ title: "Shoot", phase: "Capture", held: P().holdText({ phase: "Capture", why: "before", after: "Harness" }) })]);
      expect((await waiting())[0].held).toBe('its phase "Capture" opens once "Harness" settled (every task of it done and merged)');
      // The harness merged: the phase waits at its gate.
      runs(WHOLE, { opened: ["Harness"], planned: ALL }, { ...harness(true), queue: [SHOOT] });
      expect((await waiting())[0].held).toBe(P().holdText({ phase: "Capture", why: "gate", after: "Harness", gate: "Is this your app?" }));
      expect((await waiting())[0].held).toBe('its phase "Capture" waits at its gate for the user\'s answer ("Is this your app?")');
      await settle();
      expect(newMember).not.toHaveBeenCalled();
    });

    it("shows no hold on a task of an open phase, which the queue starts at once", async () => {
      runs(WHOLE, { opened: ["Harness"], planned: ALL }, { ...harness(false) });
      expect((await call("add_tasks", { tasks: [task("Notes", { phase: "Harness" })] })).isError).toBeUndefined();
      const waiting = (JSON.parse(textOf(await call("queue", {}, "boss"))) as { waiting: { phase?: string; held?: string }[] }).waiting;
      expect(waiting[0]).toMatchObject({ phase: "Harness" });
      expect(waiting[0]).not.toHaveProperty("held");
      await vi.waitFor(() => expect(newMember).toHaveBeenCalledWith("chef", "w1", expect.anything(), expect.objectContaining({ title: "Notes" })));
    });
  });

  describe("under approval by phase", () => {
    beforeEach(() => use(BY_PHASE));

    it("refuses a later phase's task before the go-ahead, saying where it is approved", async () => {
      const result = await call("add_tasks", { tasks: [task("Shoot", { phase: "Capture", role: "Journey" })] });
      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe(P().plan.phaseNotOpen(1, "Capture", "Harness", "Is this your app?", false));
      expect(textOf(result)).toBe(
        'Task 1: phase "Capture" is not open, and plan approval is by phase: its tasks are approved at its gate ("Is this your app?"). Once "Harness" settled, dummyPlane tells you: ask the user, then propose them with propose_plan.',
      );
      // A phase with no gate opens by itself once the one before settled.
      expect(textOf(await call("add_tasks", { tasks: [task("Review", { phase: "Audit" })] }))).toBe(P().plan.phaseNotOpen(1, "Audit", "Capture", "", false));
      expect(missionNow().queue).toBeUndefined();
    });

    it("takes the first phase's tasks before the go-ahead", async () => {
      expect((await call("add_tasks", { tasks: [task("Notes", { phase: "Harness" })] })).isError).toBeUndefined();
      expect(missionNow().queue).toEqual([expect.objectContaining({ title: "Notes", phase: "Harness" })]);
    });

    it("refuses a later phase's task of a running mission until its phase is open, and says when it is at its gate", async () => {
      runs(BY_PHASE, { opened: ["Harness"], planned: ["Harness"] }, { ...harness(false) });
      const early = await call("add_tasks", { tasks: [task("Shoot", { phase: "Capture", role: "Journey" })] });
      expect(textOf(early)).toBe(P().plan.phaseNotOpen(1, "Capture", "Harness", "Is this your app?", false));
      // Settled: it waits at its gate, where its tasks are the amendment the user approves.
      runs(BY_PHASE, { opened: ["Harness"], planned: ["Harness"] }, { ...harness(true) });
      const atGate = await call("add_tasks", { tasks: [task("Shoot", { phase: "Capture", role: "Journey" })] });
      expect(atGate.isError).toBe(true);
      expect(textOf(atGate)).toBe(P().plan.phaseNotOpen(1, "Capture", "Harness", "Is this your app?", true));
      expect(textOf(atGate)).toContain("Ask the user, then propose them with propose_plan: their approval opens it.");
      expect(missionNow().queue).toEqual([]);
    });

    it("takes the tasks of an open phase, which plans it", async () => {
      // Harness and Capture settled, Audit open for want of a gate: no task of it yet.
      runs(
        BY_PHASE,
        { opened: ["Harness", "Capture", "Audit"], planned: ["Harness", "Capture"] },
        { plan: [BUILD, { ...SHOOT, agent: "Aquaman" }], members: [member("robin", "Robin", "Build", { report: done, merged: true }), member("aquaman", "Aquaman", "Shoot", { report: done, merged: true })] },
      );
      expect((await call("add_tasks", { tasks: [task("Review", { phase: "Audit" })] })).isError).toBeUndefined();
      expect(missionNow().queue?.[0]).toMatchObject({ title: "Review", phase: "Audit" });
      expect(missionNow().flow?.planned).toEqual(["Harness", "Capture", "Audit"]);
    });
  });
});

describe("propose_plan on a running mission under approval by phase", () => {
  beforeEach(() => use(BY_PHASE));
  const waiting = (title: string, phaseTitle: string, extra: Partial<QueuedTask> = {}): QueuedTask => ({ title, brief: `Do ${title}`, budgetMin: 10, phase: phaseTitle, ...extra });

  it("applies at once a change inside an open phase, without the user: no amendment, the queue changed, the Manager told", async () => {
    runs(BY_PHASE, { opened: ["Harness"], planned: ["Harness"] }, { ...harness(false), queue: [waiting("Notes", "Harness")] });
    // The edit leaves phase out: the waiting task keeps its own.
    const result = await call("propose_plan", { task: "Better notes", subtasks: [sub("Notes", { brief: "Write better notes" })] });
    expect(result.isError).toBeUndefined();
    const change = { added: [], edited: ["Notes"], dropped: [] };
    expect(textOf(result)).toBe(P().appliedAtOnce(change));
    expect(missionNow().amendment).toBeUndefined();
    expect(missionNow().queue).toEqual([expect.objectContaining({ title: "Notes", brief: "Write better notes", phase: "Harness" })]);
    expect(told("boss")).toContain(P().lines.appliedOpen(fleetNameOf("chef"), change, []));
    // The queue follows: the edited task starts, its phase being open.
    await vi.waitFor(() => expect(newMember).toHaveBeenCalledWith("chef", "w1", expect.anything(), expect.objectContaining({ title: "Notes", brief: "Write better notes" })));
  });

  it("applies at once a task added to, and one dropped from, an open phase", async () => {
    runs(BY_PHASE, { opened: ["Harness"], planned: ["Harness"] }, { ...harness(false), maxAgents: 1, queue: [waiting("Old", "Harness")] });
    const result = await call("propose_plan", { task: "Swap", subtasks: [sub("Extra", { phase: "harness" })], drop: ["Old"] });
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toBe(P().appliedAtOnce({ added: ["Extra"], edited: [], dropped: ["Old"] }));
    expect(missionNow().amendment).toBeUndefined();
    expect(missionNow().queue?.map((queued) => [queued.title, queued.phase])).toEqual([["Extra", "Harness"]]);
  });

  it("makes an amendment of the next phase's tasks once the phase before settled, naming its gate, and opens it when the user approves", async () => {
    runs(BY_PHASE, { opened: ["Harness"], planned: ["Harness"] }, { ...harness(true) });
    const result = await call("propose_plan", { task: "Capture the app", subtasks: [sub("Shoot", { role: "Journey", phase: "Capture" })] });
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toBe(messages(agentMessages).fleet.amendmentProposed(1, 0, 0));
    const amendment = missionNow().amendment!;
    expect(amendment.task.startsWith('Phase "Capture", its gate: Is this your app? — ')).toBe(true);
    expect(amendment.task).toBe(P().amendmentTask("Capture", "Is this your app?", "Capture the app"));
    expect(amendment.opens).toBe("Capture");
    expect(amendment.tasks).toEqual([expect.objectContaining({ title: "Shoot", phase: "Capture" })]);
    // Nothing changed before the user's answer.
    expect(missionNow().queue).toEqual([]);
    expect(missionNow().flow?.opened).toEqual(["Harness"]);

    approveAmendment("chef");
    expect(missionNow().amendment).toBeUndefined();
    expect(missionNow().flow).toMatchObject({ opened: ["Harness", "Capture"], planned: ["Harness", "Capture"] });
    expect(missionNow().queue).toEqual([expect.objectContaining({ title: "Shoot", phase: "Capture" })]);
    expect(told("boss").some((line) => line.endsWith(P().approvalOpens("Capture")))).toBe(true);
    expect(told("chef").some((line) => line.endsWith(P().approvalOpens("Capture")))).toBe(true);
    expect(P().approvalOpens("Capture")).toBe(' The approval opens phase "Capture": its tasks start as seats free up.');
    // Its tasks start as seats free up.
    await vi.waitFor(() => expect(newMember).toHaveBeenCalledWith("chef", "w1", expect.anything(), expect.objectContaining({ title: "Shoot" })));
  });

  it("refuses the next phase's tasks before the one before settled", async () => {
    runs(BY_PHASE, { opened: ["Harness"], planned: ["Harness"] }, { ...harness(false) });
    const result = await call("propose_plan", { task: "Capture the app", subtasks: [sub("Shoot", { role: "Journey", phase: "Capture" })] });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(P().plan.phaseNotNext("Capture", { phase: "Capture", why: "before", after: "Harness" }));
    expect(textOf(result)).toBe('Phase "Capture" cannot be proposed now: "Harness" has not settled yet (every task of it done and merged). dummyPlane tells you once it has.');
    expect(missionNow().amendment).toBeUndefined();
  });

  it("refuses a phase that is not the next, naming the one that is", async () => {
    runs(BY_PHASE, { opened: ["Harness"], planned: ["Harness"] }, { ...harness(true) });
    const result = await call("propose_plan", { task: "Skip", subtasks: [sub("Review", { phase: "Audit" })] });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(P().plan.phaseNotNext("Audit", { phase: "Capture", why: "gate", after: "Harness" }));
    expect(textOf(result)).toContain('the next phase is "Capture".');
  });

  it("refuses the tasks of two phases in one amendment: one opens at a time", async () => {
    runs(BY_PHASE, { opened: ["Harness"], planned: ["Harness"] }, { ...harness(true) });
    const result = await call("propose_plan", { task: "Both", subtasks: [sub("Shoot", { role: "Journey", phase: "Capture" }), sub("Review", { phase: "Audit" })] });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(P().plan.onePhaseAtATime(["Capture", "Audit"]));
    expect(textOf(result)).toBe('An amendment opens one phase at a time, at its gate: this one has tasks of "Capture" and "Audit". Propose the next phase\'s tasks alone.');
    expect(missionNow().amendment).toBeUndefined();
  });

  it("refuses an amendment that would open a phase with no task of it, as one that only drops its waiting tasks", async () => {
    runs(BY_PHASE, { opened: ["Harness"], planned: ["Harness"] }, { ...harness(true), queue: [{ title: "Shoot", brief: "Capture", budgetMin: 10, phase: "Capture" }] });
    const result = await call("propose_plan", { task: "Drop it", drop: ["Shoot"] });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(P().plan.opensWithTasks("Capture"));
    expect(missionNow().amendment).toBeUndefined();
  });

  it("leaves an amendment under approval of the whole plan to the user, as it was", async () => {
    await use(WHOLE);
    runs(WHOLE, { opened: ["Harness"], planned: ALL }, { ...harness(false), queue: [SHOOT] });
    const result = await call("propose_plan", { task: "Another", subtasks: [sub("Review again", { phase: "Audit" })] });
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toBe(messages(agentMessages).fleet.amendmentProposed(1, 0, 0));
    expect(missionNow().amendment).toMatchObject({ tasks: [expect.objectContaining({ title: "Review again", phase: "Audit" })] });
    expect(missionNow().amendment).not.toHaveProperty("opens");
    expect(missionNow().amendment!.task).toBe("Another");
  });
});

describe("the gates of a whole plan", () => {
  const FIRST_AT_WORK = { ...harness(false), queue: [SHOOT, REVIEW] };
  const SETTLED = { ...harness(true), queue: [SHOOT, REVIEW] };
  const manager = () => nodeNameOf(nodesStore.getState().nodes.boss);

  it("refuses to ask a gate before its phase waits at it, saying where the mission stands", async () => {
    runs(WHOLE, { opened: ["Harness"], planned: ALL }, FIRST_AT_WORK);
    const result = await call("need_user", { reason: "Is this your app?", gate: "Capture" }, "boss");
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(P().gate.notNow("Capture", { phase: "Capture", why: "before", after: "Harness" }));
    expect(textOf(result)).toBe('Phase "Capture" is not at its gate: "Harness" has not settled yet. dummyPlane tells you when one does.');
    expect(missionNow().flow?.asked).toBeUndefined();
    expect(told("chef")).toEqual([]);
  });

  it("records the gate asked once its phase waits at it, and tells the Fleet in place of a plain need_user", async () => {
    runs(WHOLE, { opened: ["Harness"], planned: ALL }, SETTLED);
    const reason = "Is this your app?";
    const result = await call("need_user", { reason, gate: "capture" }, "boss");
    expect(result.isError).toBeUndefined();
    expect(missionNow().flow?.asked).toBe("Capture");
    expect(told("chef")).toContain(P().lines.gateAsked(manager(), "Capture", reason));
    expect(told("chef")).not.toContain(messages(agentMessages).lines.needsUser(manager(), reason));
    // A need_user with no gate is the plain one, and asks nothing.
    await call("need_user", { reason: "Stuck on a login." }, "boss");
    expect(told("chef")).toContain(messages(agentMessages).lines.needsUser(manager(), "Stuck on a login."));
  });

  it("refuses pass_gate before the gate was asked, and without the user's answer", async () => {
    runs(WHOLE, { opened: ["Harness"], planned: ALL }, SETTLED);
    const first = await call("pass_gate", { phase: "Capture", answer: "Yes" }, "boss");
    expect(first.isError).toBe(true);
    expect(textOf(first)).toBe(P().gate.askFirst("Capture", "Is this your app?"));
    expect(textOf(first)).toBe('Ask the user first, with need_user and gate "Capture": Is this your app? Then pass_gate with their answer.');
    await call("need_user", { reason: "Is this your app?", gate: "Capture" }, "boss");
    for (const given of ["", "   ", undefined]) {
      const none = await call("pass_gate", { phase: "Capture", ...(given === undefined ? {} : { answer: given }) }, "boss");
      expect(none.isError).toBe(true);
      expect(textOf(none)).toBe(P().gate.answerMissing);
    }
    expect(missionNow().flow?.opened).toEqual(["Harness"]);
    expect(told("chef").filter((line) => line.includes("passed the gate"))).toEqual([]);
  });

  it("opens the phase on the user's answer, tells the Fleet, and the queue starts its tasks but not the next phase's", async () => {
    runs(WHOLE, { opened: ["Harness"], planned: ALL }, SETTLED);
    await call("need_user", { reason: "Is this your app?", gate: "Capture" }, "boss");
    const result = await call("pass_gate", { phase: "capture", answer: "Yes, this is my app" }, "boss");
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toBe(P().gate.passed("Capture", 1));
    expect(textOf(result)).toBe('Phase "Capture" is open: its 1 task starts as seats free up. The Fleet hears the user\'s answer.');
    expect(missionNow().flow).toMatchObject({ opened: ["Harness", "Capture"] });
    expect(missionNow().flow?.asked).toBeUndefined();
    expect(told("chef")).toContain(P().lines.gatePassed(manager(), "Capture", "Yes, this is my app"));
    await vi.waitFor(() => expect(newMember).toHaveBeenCalledWith("chef", "w1", expect.anything(), expect.objectContaining({ title: "Shoot" })));
    await settle();
    expect(newMember).not.toHaveBeenCalledWith("chef", "w1", expect.anything(), expect.objectContaining({ title: "Review" }));
  });

  it("records that the Manager passed the gate, with the user's answer", async () => {
    runs(WHOLE, { opened: ["Harness"], planned: ALL }, SETTLED);
    await call("need_user", { reason: "Is this your app?", gate: "Capture" }, "boss");
    await call("pass_gate", { phase: "Capture", answer: "Yes, this is my app" }, "boss");
    expect(missionNow().flow?.passed).toEqual([{ phase: "Capture", by: "manager", answer: "Yes, this is my app" }]);
  });

  it("is passed by the user's own click in the mission panel, and the Manager's need_user and pass_gate then find the phase open", async () => {
    runs(WHOLE, { opened: ["Harness"], planned: ALL }, SETTLED);
    await call("need_user", { reason: "Is this your app?", gate: "Capture" }, "boss");
    expect(missionNow().flow?.asked).toBe("Capture");
    expect(passGateByUser("chef", "Capture", "Yes")).toEqual({ said: P().gate.passed("Capture", 1) });
    expect(missionNow().flow).toMatchObject({ opened: ["Harness", "Capture"], passed: [{ phase: "Capture", by: "user", answer: "Yes" }] });
    expect(missionNow().flow?.asked).toBeUndefined();
    // The Fleet and the Manager heard it from dummyPlane, each in its own words.
    expect(told("chef")).toContain(P().lines.gateOpenedByUser("Capture", "Yes", 1));
    expect(told("boss")).toContain(P().lines.gateOpenedByUserManager("Capture", "Yes", 1));
    // The Manager that did not hear yet asks again, or passes it: both are refused as open already, and nothing more is recorded.
    const again = await call("need_user", { reason: "Is this your app?", gate: "Capture" }, "boss");
    expect(again.isError).toBe(true);
    expect(textOf(again)).toBe(P().gate.open("Capture"));
    const passed = await call("pass_gate", { phase: "Capture", answer: "Yes" }, "boss");
    expect(passed.isError).toBe(true);
    expect(textOf(passed)).toBe(P().gate.open("Capture"));
    expect(textOf(passed)).toBe('Phase "Capture" is open already.');
    expect(missionNow().flow?.passed).toHaveLength(1);
    expect(told("chef").filter((line) => line.includes("passed the gate"))).toEqual([]);
    await vi.waitFor(() => expect(newMember).toHaveBeenCalledWith("chef", "w1", expect.anything(), expect.objectContaining({ title: "Shoot" })));
  });

  it("is passed by the user's click with no answer typed: the Manager still finds the phase open", async () => {
    runs(WHOLE, { opened: ["Harness"], planned: ALL }, SETTLED);
    expect(passGateByUser("chef", "Capture", "")).toHaveProperty("said");
    expect(missionNow().flow?.passed).toEqual([{ phase: "Capture", by: "user", answer: "" }]);
    expect(textOf(await call("pass_gate", { phase: "Capture", answer: "Yes" }, "boss"))).toBe(P().gate.open("Capture"));
  });

  it("passes a gate once: a second pass finds the phase open", async () => {
    runs(WHOLE, { opened: ["Harness"], planned: ALL }, SETTLED);
    await call("need_user", { reason: "Is this your app?", gate: "Capture" }, "boss");
    expect((await call("pass_gate", { phase: "Capture", answer: "Yes" }, "boss")).isError).toBeUndefined();
    expect(textOf(await call("pass_gate", { phase: "Capture", answer: "Yes" }, "boss"))).toBe(P().gate.open("Capture"));
  });

  it("never asks nor passes the go-ahead's own gate: the first phase was opened by it", async () => {
    runs(WHOLE, { opened: ["Harness"], planned: ALL }, SETTLED);
    for (const result of [await call("need_user", { reason: "Does this plan suit you?", gate: "Harness" }, "boss"), await call("pass_gate", { phase: "Harness", answer: "Yes" }, "boss")]) {
      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe(P().gate.open("Harness"));
    }
    expect(textOf(await call("pass_gate", { phase: "Harness", answer: "Yes" }, "boss"))).toBe('Phase "Harness" is open already.');
    expect(missionNow().flow?.asked).toBeUndefined();
  });

  it("refuses a title that is no phase, listing them", async () => {
    runs(WHOLE, { opened: ["Harness"], planned: ALL }, SETTLED);
    expect(textOf(await call("pass_gate", { phase: "Ghost", answer: "Yes" }, "boss"))).toBe(P().gate.unknown("Ghost", TITLES));
    expect(textOf(await call("need_user", { reason: "Hm?", gate: "Ghost" }, "boss"))).toBe('"Ghost" is no phase of this mission. Its phases, in order: "Harness", "Capture", "Audit".');
  });

  it("is not the user's click: under approval by phase the Fleet asks each gate and neither tool is for it", async () => {
    await use(BY_PHASE);
    runs(BY_PHASE, { opened: ["Harness"], planned: ["Harness"] }, { ...harness(true) });
    const asked = await call("need_user", { reason: "Is this your app?", gate: "Capture" }, "boss");
    expect(asked.isError).toBe(true);
    expect(textOf(asked)).toBe(P().gate.byApproval);
    const passed = await call("pass_gate", { phase: "Capture", answer: "Yes" }, "boss");
    expect(passed.isError).toBe(true);
    expect(textOf(passed)).toBe(P().gate.byApproval);
    expect(missionNow().flow?.opened).toEqual(["Harness"]);
  });

  it("is the Manager's: the Fleet that calls pass_gate, or need_user, is told so", async () => {
    runs(WHOLE, { opened: ["Harness"], planned: ALL }, SETTLED);
    for (const name of ["pass_gate", "need_user"]) {
      const result = await call(name, { phase: "Capture", answer: "Yes", reason: "Is this your app?", gate: "Capture" }, "chef");
      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe(messages(agentMessages).router.managerOnly);
    }
    expect(missionNow().flow?.opened).toEqual(["Harness"]);
    // A plain agent is told the same.
    expect(textOf(await call("pass_gate", { phase: "Capture", answer: "Yes" }, "batman"))).toBe("This tool is for a mission's Manager.");
  });

  it("asks nothing of a mission that is not running", async () => {
    runs(WHOLE, { opened: ["Harness"], planned: ALL }, { ...SETTLED, state: "terminee" });
    expect(textOf(await call("pass_gate", { phase: "Capture", answer: "Yes" }, "boss"))).toBe(messages(agentMessages).fleet.noMission);
  });
});

describe("a task held by its phase", () => {
  it("is refused to next_task when only held tasks wait, saying what holds the next", async () => {
    runs(WHOLE, { opened: ["Harness"], planned: ALL }, { ...harness(false), queue: [SHOOT] });
    const result = await call("next_task", { agent: "Robin" }, "boss");
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(P().heldNext("Shoot", { phase: "Capture", why: "before", after: "Harness" }));
    expect(textOf(result)).toBe('The next task, "Shoot", cannot start: its phase "Capture" opens once "Harness" settled (every task of it done and merged). It starts once its phase opens.');
    expect(newMember).not.toHaveBeenCalled();
    // At its gate, it says so.
    runs(WHOLE, { opened: ["Harness"], planned: ALL }, { ...harness(true), queue: [SHOOT] });
    expect(textOf(await call("next_task", { agent: "Robin" }, "boss"))).toBe(P().heldNext("Shoot", { phase: "Capture", why: "gate", after: "Harness", gate: "Is this your app?" }));
  });

  it("is not relaunched with its agent: the phase of its task is not open", async () => {
    // By hand: a member holds a task of a phase not open (a phase's flow edited, a restart that lost a gate).
    runs(
      WHOLE,
      { opened: ["Harness"], planned: ALL },
      { plan: [BUILD, { ...SHOOT, agent: "Aquaman" }], members: [member("robin", "Robin", "Build"), member("aquaman", "Aquaman", "Shoot")] },
    );
    const result = await call("relaunch", { agent: "Aquaman" }, "boss");
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(P().heldStart("Shoot", { phase: "Capture", why: "before", after: "Harness" }));
    expect(textOf(result)).toBe('"Shoot" does not start: its phase "Capture" opens once "Harness" settled (every task of it done and merged).');
  });
});

describe("a mission with a phase left", () => {
  const AT_GATE = { ...harness(true), queue: [SHOOT, REVIEW] };

  it("cannot be finished by its Manager, naming what it waits for", async () => {
    runs(WHOLE, { opened: ["Harness"], planned: ALL }, AT_GATE);
    const result = await call("finish", { summary: "All done." }, "boss");
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(P().notOver(P().leftText({ phase: "Capture", why: "gate", after: "Harness" })));
    expect(textOf(result)).toBe('The mission is not over: phase "Capture" waits at its gate for the user. Wait for it; if the user wants to stop here, the Fleet ends the mission with stop_mission.');
    expect(endMission).not.toHaveBeenCalled();
    // Before the phase is even at its gate, it is still to come.
    runs(WHOLE, { opened: ["Harness"], planned: ALL }, { ...harness(false), queue: [SHOOT, REVIEW] });
    expect(textOf(await call("finish", { summary: "All done." }, "boss"))).toBe(P().notOver(P().leftText({ phase: "Capture", why: "before", after: "Harness" })));
    expect(endMission).not.toHaveBeenCalled();
  });

  it("cannot be finished by a Fleet that runs it the old way either", async () => {
    runs(WHOLE, { opened: ["Harness"], planned: ALL }, { ...AT_GATE, manager: undefined, board: undefined });
    const result = await call("finish", { summary: "All done." });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("The mission is not over:");
    expect(endMission).not.toHaveBeenCalled();
  });

  it("cannot be finished while a phase of a plan by phase waits for its tasks", async () => {
    await use(BY_PHASE);
    runs(BY_PHASE, { opened: ["Harness", "Capture"], planned: ["Harness"] }, { plan: [BUILD, { ...SHOOT, agent: "Aquaman" }], members: [member("robin", "Robin", "Build", { report: done, merged: true }), member("aquaman", "Aquaman", "Shoot", { report: done, merged: true })] });
    const result = await call("finish", { summary: "All done." }, "boss");
    expect(textOf(result)).toBe(P().notOver(P().leftText({ phase: "Capture", why: "plan" })));
    expect(textOf(result)).toContain('phase "Capture" waits for its tasks');
  });

  it("is finished once the last phase is open, planned and merged", async () => {
    runs(WHOLE, { opened: ALL, planned: ALL }, { plan: [BUILD, { ...SHOOT, agent: "Aquaman" }], members: [member("robin", "Robin", "Build", { report: done, merged: true }), member("aquaman", "Aquaman", "Shoot", { report: done, merged: true })] });
    const result = await call("finish", { summary: "All done." }, "boss");
    expect(result.isError).toBeUndefined();
    expect(endMission).toHaveBeenCalledWith("chef", "All done.");
  });

  it("is finished at the night's end, whatever phase is left: it wraps up with what is done", async () => {
    runs(WHOLE, { opened: ["Harness"], planned: ALL }, { ...AT_GATE, overnight: true, budgetMin: 60, startedAt: Date.now() - 120 * 60_000 });
    const result = await call("finish", { summary: "What could be done." }, "boss");
    expect(result.isError).toBeUndefined();
    expect(endMission).toHaveBeenCalledWith("chef", "What could be done.");
  });

  it("is refused early in the night: the night's end is what lets a phase left go", async () => {
    runs(WHOLE, { opened: ["Harness"], planned: ALL }, { ...AT_GATE, overnight: true, budgetMin: 600, startedAt: Date.now() - 60_000 });
    const result = await call("finish", { summary: "Early." }, "boss");
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("The mission is not over:");
    expect(endMission).not.toHaveBeenCalled();
  });

  it("is not offered to land, naming what it waits for", async () => {
    runs(WHOLE, { opened: ["Harness"], planned: ALL }, AT_GATE);
    for (const caller of ["boss", "chef"]) {
      const result = await call("land", {}, caller);
      expect(result.isError).toBe(true);
      expect(textOf(result)).toBe(P().notLanded(P().leftText({ phase: "Capture", why: "gate", after: "Harness" })));
    }
    expect(textOf(await call("land", {}, "boss"))).toBe('Not yet: phase "Capture" waits at its gate for the user. The mission is landed once its last phase is through, or once the Fleet stopped it.');
  });

  it("is still stopped by the Fleet's stop_mission", async () => {
    runs(WHOLE, { opened: ["Harness"], planned: ALL }, AT_GATE);
    const result = await call("stop_mission", { reason: "The user wants to stop here." }, "chef");
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toBe(messages(agentMessages).fleet.missionStopped);
    expect(endMission).toHaveBeenCalledWith("chef", expect.stringContaining("The user wants to stop here."));
  });
});

describe("what mission answers of the phases", () => {
  type Answer = { phases?: { phase: string; state: string }[] };
  const phases = async () => (JSON.parse(textOf(await call("mission"))) as Answer).phases;
  const S = () => P().state;

  it("lists each phase of a running typed mission and where it stands", async () => {
    runs(WHOLE, { opened: ["Harness"], planned: ALL }, { ...harness(false), queue: [SHOOT] });
    expect(await phases()).toEqual([
      { phase: "Harness", state: S().open },
      { phase: "Capture", state: S().later },
      { phase: "Audit", state: S().later },
    ]);
    // The harness merged: Capture waits at its gate.
    runs(WHOLE, { opened: ["Harness"], planned: ALL }, { ...harness(true), queue: [SHOOT] });
    expect(await phases()).toEqual([
      { phase: "Harness", state: S().settled },
      { phase: "Capture", state: S().gate },
      { phase: "Audit", state: S().later },
    ]);
    expect(S()).toEqual({ settled: "settled", open: "open", toPlan: "open, waiting for its tasks", gate: "waiting at its gate", later: "not open yet" });
  });

  it("says an open phase of a plan by phase waits for its tasks until they are planned", async () => {
    await use(BY_PHASE);
    runs(BY_PHASE, { opened: ["Harness", "Capture"], planned: ["Harness"] }, { plan: [BUILD], members: [member("robin", "Robin", "Build", { report: done, merged: true })] });
    expect(await phases()).toEqual([
      { phase: "Harness", state: S().settled },
      { phase: "Capture", state: S().toPlan },
      { phase: "Audit", state: S().later },
    ]);
  });

  it("says nothing of the phases of a mission that has not begun", async () => {
    await call("propose_plan", plan(sub("Build", { role: "Harness", phase: "Harness" })));
    expect(missionNow().state).toBe("plan");
    expect(await phases()).toBeUndefined();
  });
});

describe("the boundaries of a phase", () => {
  it("reads the type again for the next plan of a finished mission: its flow is the type's, nothing opened, not the old one's", async () => {
    const { planPhases } = await import("@/mission/phases");
    const old = { ...flowOf(WHOLE)!, opened: ["Harness", "Capture"], planned: ALL, told: ["Capture:gate"] };
    const finished: Mission = { ...NEW_MISSION, state: "terminee", members: [], flow: old };
    storeHas(BY_PHASE);
    const fresh = await planPhases("chef", finished, true);
    expect(fresh.flow).toEqual({ ...flowOf(BY_PHASE)!, opened: [], planned: [] });
    expect(fresh.approval).toBe("phase");
    // Not fresh (a finished mission's add_tasks, refused anyway): its own flow, nothing read.
    expect((await planPhases("chef", finished)).flow).toBeUndefined();
  });

  it("tells the Fleet the next gate once the Manager's merge settles the phase, with no queue at all", async () => {
    await use(BY_PHASE);
    runs(BY_PHASE, { opened: ["Harness"], planned: ["Harness"] }, { ...harness(true), queue: undefined });
    await call("merge", {}, "boss");
    await settle();
    expect(told("chef")).toContain(P().lines.gateFleet("Harness", "Capture", "Is this your app?"));
    expect(told("boss")).toContain(P().lines.waitFleet("Harness", "Capture"));
  });
});
