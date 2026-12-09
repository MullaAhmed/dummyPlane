// @vitest-environment happy-dom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { CLOCK_MS, MAX_LOOK_GAP_MS, checkBudgets, forgetLooks, onlyUserWaits } from "./clock";
import { notify } from "./events";

import type { MissionFlow } from "./flow";
import type { Member } from "./mission";
import { memberBudgets, missionOf, setMission, updateMember } from "./store";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("sonner", () => ({ toast: { warning: vi.fn() } }));
vi.mock("./events", () => ({ notify: vi.fn((_fleet: string, _line: string, typed?: () => void) => typed?.()) }));

const min = 60_000;
const batman = { nodeId: "batman", name: "Batman", task: "Login", budgetMin: 10, linked: false, branch: "b", worktree: "w", sentAt: 0 };
const act = (nodeId: string, activity: "idle" | "working" | "waiting", since = 0) => {
  agentActivityStore.getState().remove(nodeId);
  agentActivityStore.getState().apply({ nodeId, activity, since });
};
const lines = () => vi.mocked(notify).mock.calls.map(([, line]) => line);
const member = () => missionOf(nodesStore.getState().nodes.chef)!.members[0];

beforeAll(async () => {
  mockIPC(() => undefined);
  await nodesStore.getState().create("chef", {
    workspaceId: "w1",
    kind: "fleet",
    payload: { name: "Chef", mission: { state: "en_cours", name: "Auth", maxAgents: 4, startedAt: 0, members: [batman] } },
  });
});

beforeEach(() => {
  vi.clearAllMocks();
  forgetLooks();
  setMission("chef", { state: "en_cours", overnight: undefined, budgetMin: undefined, startedAt: 0, members: [{ ...batman }] });
  terminalStatusStore.getState().set("batman", { state: "running" });
  terminalStatusStore.getState().set("chef", { state: "running" });
  act("batman", "working");
  act("chef", "idle");
});

describe("the warning ahead of a budget's end", () => {
  it("tells the runner at 80 % of the budget, once, and the overrun still comes at 100 %", () => {
    checkBudgets(7 * min);
    expect(notify).not.toHaveBeenCalled();
    checkBudgets(8 * min);
    checkBudgets(9 * min);
    expect(lines()).toEqual([
      "Budget nearly used: Batman (Login) has used 80 % of its 10 min (2 min left) and has not reported. See where it stands with read_output: extend now if it is moving, or write it to wrap up and report.",
    ]);
    expect(member().nearTold).toBe(true);
    checkBudgets(10 * min);
    expect(lines()[1]).toBe("Budget used up: Batman (Login) went past its 10 min without reporting. Decide: write, extend, interrupt or reassign.");
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it("does not warn a night's agent: its budget is a target and nobody is there", () => {
    setMission("chef", { overnight: true, budgetMin: 100 });
    checkBudgets(9 * min);
    expect(notify).not.toHaveBeenCalled();
  });

  it("does not warn an agent that reported, nor one whose clock jumped past its budget", () => {
    updateMember("chef", "batman", { report: { summary: "ok", status: "termine", at: 8 * min } });
    checkBudgets(9 * min);
    updateMember("chef", "batman", { report: undefined });
    checkBudgets(11 * min);
    expect(lines().map((l) => l.split(":")[0])).toEqual(["Budget used up"]);
  });

  it("warns again once an extension takes the agent below 80 % again", () => {
    checkBudgets(8 * min);
    expect(member().nearTold).toBe(true);
    // extend: 10 more minutes (the tool's own bookkeeping, as `prolong` does it).
    updateMember("chef", "batman", { extraMin: 10, nearTold: undefined });
    checkBudgets(9 * min);
    expect(notify).toHaveBeenCalledTimes(1);
    checkBudgets(16 * min);
    expect(notify).toHaveBeenCalledTimes(2);
    expect(lines()[1]).toContain("80 % of its 20 min (4 min left)");
  });
});

describe("time spent waiting on the user", () => {
  /** Looks every `CLOCK_MS` from `from` to `to`, as the clock does. */
  const look = (from: number, to: number) => {
    for (let at = from; at <= to; at += CLOCK_MS) checkBudgets(at);
  };

  it("does not count against the budget while the whole mission waits on a dialog", () => {
    // An hour of nobody at work, Batman at an expired login's dialog, its Manager resting.
    act("batman", "waiting");
    look(0, 60 * min);
    expect(member().pausedMs).toBe(60 * min);
    expect(memberBudgets(nodesStore.getState().nodes, 60 * min).batman.spent).toBe(0);
    // No overrun and no warning for time nobody could use.
    expect(notify).not.toHaveBeenCalled();
    // At work again, its time runs.
    act("batman", "working", 60 * min + 1);
    look(60 * min + CLOCK_MS, 66 * min);
    expect(memberBudgets(nodesStore.getState().nodes, 66 * min).batman.spent).toBeCloseTo(6, 1);
  });

  it("counts the time of an idle agent, and of one still at work while another waits", () => {
    act("batman", "idle");
    look(0, 5 * min);
    expect(member().pausedMs).toBeUndefined();
    act("batman", "working", 5 * min);
    act("chef", "working", 5 * min);
    look(5 * min + CLOCK_MS, 8 * min);
    expect(member().pausedMs).toBeUndefined();
  });

  it("pauses an agent's own clock while it waits on the user, whoever else works (audit 3 F-18)", () => {
    // Batman waits at a permission dialog for 20 minutes while the Manager works: the mission is not stuck, Batman is.
    act("batman", "waiting");
    act("chef", "working", 1);
    look(0, 20 * min);
    expect(member().pausedMs).toBe(20 * min);
    expect(memberBudgets(nodesStore.getState().nodes, 20 * min).batman.spent).toBe(0);
    // Answered: its time runs again.
    act("batman", "working", 20 * min + 1);
    look(20 * min + CLOCK_MS, 26 * min);
    expect(memberBudgets(nodesStore.getState().nodes, 26 * min).batman.spent).toBeCloseTo(6, 1);
  });

  it("leaves the others' clocks alone: only the agent held by the dialog is paused", () => {
    setMission("chef", { members: [{ ...batman }, { ...batman, nodeId: "robin", name: "Robin", task: "API" }] });
    terminalStatusStore.getState().set("robin", { state: "running" });
    act("robin", "working");
    act("batman", "waiting");
    look(0, 10 * min);
    const [paused, running] = missionOf(nodesStore.getState().nodes.chef)!.members;
    expect(paused.pausedMs).toBe(10 * min);
    expect(running.pausedMs).toBeUndefined();
  });

  it("counts the pause of a window whose timers run once a minute, not of a machine that slept", () => {
    act("batman", "waiting");
    // A hidden window: one look a minute, for ten minutes.
    for (let at = 0; at <= 10 * min; at += min) checkBudgets(at);
    expect(member().pausedMs).toBe(10 * min);
    // The next look comes three hours later: no more than the cap of a look is counted.
    checkBudgets(10 * min + 3 * 60 * min);
    expect(member().pausedMs).toBe(10 * min + MAX_LOOK_GAP_MS);
  });
});

describe("a day mission whose fleet type's budgets are targets", () => {
  it("does not warn at 80 % of a budget, as a night's is not, and tells it as a target once passed", () => {
    setMission("chef", { flow: { phases: [], approval: "whole", targets: true, opened: [], planned: [] } });
    checkBudgets(9 * min);
    expect(notify).not.toHaveBeenCalled();
    expect(member().nearTold).toBeUndefined();
    checkBudgets(11 * min);
    expect(lines()).toEqual(["Target passed: Batman (Login) went past its 10 min, which is only a target. See where it stands with read_output; let it finish if it is moving."]);
  });

  it("warns as any day mission when the flow has phases and its budgets are enforced", () => {
    setMission("chef", { flow: { phases: [{ title: "Explore", gate: "", roles: [] }], approval: "whole", opened: ["Explore"], planned: ["Explore"] } });
    checkBudgets(9 * min);
    expect(lines()).toHaveLength(1);
    expect(lines()[0]).toContain("Budget nearly used: Batman (Login) has used 80 %");
  });
});

describe("a mission that waits at a phase's gate", () => {
  const phases = [
    { title: "Explore", gate: "", roles: [] },
    { title: "Build", gate: "Build it?", roles: [] },
  ];
  const flow = (extra: Partial<MissionFlow> = {}): MissionFlow => ({ phases, approval: "whole", opened: ["Explore"], planned: ["Explore", "Build"], ...extra });
  const through: Member = { ...batman, report: { summary: "ok", status: "termine", at: 1 }, merged: true };
  const robin: Member = { ...batman, nodeId: "robin", name: "Robin", task: "Loose" };
  /** Explore through; Build's tasks wait in the queue behind its gate unless `extra` says otherwise. */
  const atGate = (extra: Parameters<typeof setMission>[1] = {}) =>
    setMission("chef", { flow: flow(), plan: [{ title: "Login", brief: "b", budgetMin: 10, agent: "nouveau", phase: "Explore" }], members: [through], queue: [{ title: "Make", brief: "b", budgetMin: 10, phase: "Build" }], ...extra });
  const now = () => missionOf(nodesStore.getState().nodes.chef)!;
  const look = (from: number, to: number) => {
    for (let at = from; at <= to; at += CLOCK_MS) checkBudgets(at);
  };

  beforeEach(() => {
    terminalStatusStore.getState().set("robin", { state: "running" });
    act("robin", "idle");
    atGate();
  });
  afterEach(() => setMission("chef", { flow: undefined, plan: undefined, queue: undefined }));

  it("only waits on the user while nobody works, its runner included", () => {
    expect(onlyUserWaits("chef", now())).toBe(true);
    act("chef", "working", 1);
    expect(onlyUserWaits("chef", now())).toBe(false);
    act("chef", "idle", 2);
    setMission("chef", { members: [through, robin] });
    act("robin", "working", 2);
    expect(onlyUserWaits("chef", now())).toBe(false);
    act("robin", "idle", 3);
    expect(onlyUserWaits("chef", now())).toBe(true);
  });

  it("does not on the same mission without the gate: the next phase has no task, the phase before has not settled, or there is no flow", () => {
    // No task waits for Build in a whole plan: it is passed, nobody waits at a gate.
    atGate({ queue: undefined });
    expect(onlyUserWaits("chef", now())).toBe(false);
    // Explore is not through: Build is "before", not at its gate.
    atGate({ members: [robin], plan: [{ title: "Loose", brief: "b", budgetMin: 10, agent: "nouveau", phase: "Explore" }] });
    expect(onlyUserWaits("chef", now())).toBe(false);
    // No flow at all: Generic.
    atGate({ flow: undefined, members: [through] });
    expect(onlyUserWaits("chef", now())).toBe(false);
  });

  it("does not count against an agent's budget: nobody could have used the time", () => {
    atGate({ members: [through, robin] });
    look(0, 60 * min);
    expect(now().members.find((m) => m.nodeId === "robin")?.pausedMs).toBe(60 * min);
    expect(memberBudgets(nodesStore.getState().nodes, 60 * min).robin.spent).toBe(0);
    expect(notify).not.toHaveBeenCalled();
  });

  it("counts the time of the same agent once the gate is passed: the phase is open and work goes on", () => {
    atGate({ members: [through, robin], flow: flow({ opened: ["Explore", "Build"] }) });
    look(0, 5 * min);
    expect(now().members.find((m) => m.nodeId === "robin")?.pausedMs).toBeUndefined();
  });
});
