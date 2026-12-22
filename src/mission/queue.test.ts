// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { agentPresetsStore, type AgentPreset } from "@/agentPresets";
import { effectiveLaunch, presetApplies } from "@/agentPresets/fingerprint";
import { canvasStore } from "@/canvas/canvasStore";
import { launchGroup } from "@/agents/groups";
import { addTerminal } from "@/agents/terminals";
import { missionAddAgent, missionCleanup, missionCommitShared, missionMerge, missionPrepare, missionSyncAgent } from "@/ipc/mission";
import { ptySendText } from "@/ipc/pty";
import { buildSpawnSpec } from "@/nodes/terminal/launch";
import { relaunchTerminal, stopTerminal } from "@/nodes/terminal/registry";
import { relaunchSession } from "@/nodes/terminal/session";
import type { TerminalPayload } from "@/nodes/types";
import { messages } from "@/i18n";
import { agentMessages } from "@/mcp/messages";
import { agentActivityStore } from "@/store/agentActivity";
import { dropLimit, forgetLimits, holdLimit } from "@/usage/limit";
import { nodesStore, terminalOf } from "@/store/nodes";
import { isRunning, statusOf, terminalStatusStore } from "@/store/terminalStatus";
import { toast } from "sonner";
import { workspacesStore } from "@/store/workspaces";
import { notify } from "./events";
import { cleanMission, endMission, laneNeeded, launchMission, mergeLineKept, mergeMember, reassignTask } from "./launch";
import type { Member, Mission, QueuedTask, SubTask } from "./mission";
import { morningReport } from "./morning";
import { presetGone } from "./presets";
import { fleetTypesStore } from "@/fleetTypes/store";
import { GENERIC_SWITCHES, type FleetType } from "@/fleetTypes/types";
import { afterReport, giveNext, pumpQueue, settleQueue, toldKept } from "./queue";
import { missionOf, setFleetClosed, setMission, updateMember } from "./store";
import { addTeamMember } from "./manager";
import { isLaunching, markLaunching } from "@/agents/spawnFamily";
import { activeCount } from "./active";
import { activeWork } from "./activeWork";
import { installCloseWatch } from "./closeWatch";
import { installRestartWatch } from "./restartWatch";
import { fleetTool, managerTools } from "@/mcp/fleetTools";
import { modelRouterStore } from "@/app/modelRouterSetting";
import { subagentSettingsStore } from "@/app/subagentSettings";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/ipc/mission", () => ({
  missionPrepare: vi.fn(),
  missionAddAgent: vi.fn(),
  missionMerge: vi.fn(),
  missionCommitShared: vi.fn(() => Promise.resolve({ commit: "abc1234", files: ["docs/audits/auth/a.md"], left: [] })),
  missionCleanup: vi.fn(),
  missionDiscard: vi.fn(),
  missionRemoveAgent: vi.fn(),
  missionSyncAgent: vi.fn(() => Promise.resolve({ kind: "synced", head: "beef0001cafe" })),
}));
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
// This suite holds the terminal path, which a mission saved before missions ran chats keeps: its new agents are terminals
// here. A team of chats, and a mixed one, are `./chats.test.ts`'s.
vi.mock("./chats", async (importOriginal) => ({ ...(await importOriginal<typeof import("./chats")>()), opensChat: vi.fn(() => false) }));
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

const session: TerminalPayload = { title: "Chef", name: "Chef", agent: "claude", cwd: "C:/code/proj", shell: "default", command: "", sessionId: "s0", role: "orchestrator" };
const done = { summary: "Login fait", status: "termine" as const, at: 600_000 };
const member = (nodeId: string, name: string, extra: Partial<Member> = {}): Member => ({
  nodeId, name, task: "Login", budgetMin: 20, linked: true, branch: `dummyplane/auth-${nodeId}`, worktree: `C:/w/${nodeId}`, sentAt: 0, ...extra,
});
const next: QueuedTask = { title: "API", brief: "Fais l'API", budgetMin: 30 };
const missionNow = () => missionOf(nodesStore.getState().nodes.chef)!;
const lines = () => vi.mocked(notify).mock.calls.map(([, line]) => line);
/** The agents dummyPlane created for the queue, each in a new terminal. */
const created = () => missionNow().members.filter((m) => !m.linked);
const missionFrame = { id: "f1", name: "Mission Auth", x: 0, y: 0, width: 800, height: 500, memberIds: [] as string[], group: { role: "general" as const, pantheon: "egyptian" } };
const queued = (...titles: string[]) => titles.map((title) => ({ ...next, title }));
let made = 0;
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

async function setup(mission: Partial<Mission>) {
  await nodesStore.getState().create("chef", {
    workspaceId: "w1",
    kind: "fleet",
    payload: {
      name: "Chef",
      session,
      mission: {
        state: "en_cours", maxAgents: 4, name: "Auth", project: "C:/code/proj", slug: "auth", branch: "dummyplane/auth", worktree: "C:/w/auth", startedAt: 0, frameId: "f1",
        plan: [{ title: "Login", brief: "Fais le login", agent: "Batman", budgetMin: 20 }],
        members: [member("batman", "Batman", { report: done })],
        queue: [next],
        ...mission,
      },
    },
  });
  await nodesStore.getState().create("batman", { workspaceId: "w1", kind: "terminal", payload: { ...session, role: undefined, name: "Batman", sessionId: "old", steps: [{ title: "Plan", state: "fait" }] } });
}

beforeEach(() => {
  // The router as before Settings had one: only a switch set on routes. The global setting has its own tests.
  modelRouterStore.setState({ on: false, levels: {} });
  // "Stop finished agents" off: no merge closes its agent here; `launch.test.ts` tests the cleanup after a merge.
  subagentSettingsStore.setState({ stopFinished: false });
  mockIPC(() => undefined);
  vi.clearAllMocks();
  // A test that failed mid-restart leaves no terminal restarting behind it.
  terminalStatusStore.setState({ restarts: {} });
  vi.mocked(missionMerge).mockResolvedValue({ merge: { kind: "merged" }, uncommitted: false, head: "c0ffee" });
  for (const id of ["chef", "batman", "aquaman"]) terminalStatusStore.getState().set(id, { state: "running" });
  agentActivityStore.setState({ activities: {} });
  workspacesStore.setState({ activeId: "w1" });
  canvasStore.setState({ api: { getSceneElements: () => [], getSceneElementsIncludingDeleted: () => [] } as never, frames: [missionFrame], links: {} });
  made = 0;
  vi.mocked(missionAddAgent).mockImplementation(async (_project, slug, agent) => ({ slug, branch: `dummyplane/${slug}-${agent.toLowerCase()}`, path: `C:/w/${agent.toLowerCase()}` }));
  vi.mocked(addTerminal).mockImplementation(async () => {
    const id = `n${++made}`;
    terminalStatusStore.getState().set(id, { state: "running" });
    return id;
  });
});

describe("the usage limit", () => {
  const limited = { name: "5-hour", resets: "10:20am (Asia/Kolkata)", until: Date.now() + 3_600_000, line: "You've hit your 5-hour limit · resets 10:20am (Asia/Kolkata)", since: Date.now() };
  afterEach(forgetLimits);

  it("holds the queue: a report merges its branch, no new agent starts and the runner is not told the queue is stuck; at the reset the task starts", async () => {
    await setup({});
    holdLimit("aquaman", limited);
    await afterReport("chef", "batman");
    expect(missionMerge).toHaveBeenCalled();
    expect(addTerminal).not.toHaveBeenCalled();
    expect(missionAddAgent).not.toHaveBeenCalled();
    expect(missionNow().queue).toEqual([next]);
    expect(created()).toHaveLength(0);
    expect(lines()).toEqual([]);
    await pumpQueue("chef");
    expect(created()).toHaveLength(0);
    dropLimit("aquaman");
    await pumpQueue("chef");
    expect(created()).toHaveLength(1);
    expect(missionNow().queue).toEqual([]);
    expect(addTerminal).toHaveBeenCalledTimes(1);
  });

  it("refuses next_task while it holds, with the reset time, and starts the agent once it lifts", async () => {
    await setup({});
    holdLimit("aquaman", limited);
    expect(await giveNext("chef", missionNow().members[0])).toEqual({
      refused: "The usage limit holds: no new agent starts before it resets at 10:20am (Asia/Kolkata). Call again then, or leave the task in the queue: it starts on its own at the reset.",
    });
    expect(addTerminal).not.toHaveBeenCalled();
    forgetLimits();
    expect(await giveNext("chef", missionNow().members[0])).toEqual({ given: expect.stringContaining("takes \"API\"") });
    expect(created()).toHaveLength(1);
  });

  it("holds back only the \"stuck\" line: a mission with all reported and its queue empty is still told to land and finish", async () => {
    await setup({ queue: [] });
    holdLimit("aquaman", limited);
    await afterReport("chef", "batman");
    expect(lines()).toEqual([messages(agentMessages).lines.queueEmpty(false)]);
  });

  it("holds nothing for a limit whose screen gave no reset time", async () => {
    await setup({});
    holdLimit("aquaman", { ...limited, until: null, resets: null });
    await afterReport("chef", "batman");
    expect(created()).toHaveLength(1);
  });
});

describe("an agent that reports « done »", () => {
  it("takes its card along: the task's Kanban card moves to In progress, and the agent is told it is data", async () => {
    await setup({ queue: [{ ...next, card: "c1" }] });
    await nodesStore.getState().create("k1", {
      workspaceId: "w1",
      kind: "kanban",
      payload: {
        columns: [
          { id: "todo", title: "To do", cardIds: ["c1"] },
          { id: "doing", title: "In progress", cardIds: [] },
          { id: "done", title: "Done", cardIds: [] },
        ],
        cards: { c1: { id: "c1", title: "API", notes: "", priority: "none" } },
        orchestrator: { nodeId: "chef", columnId: "todo" },
      },
    });
    await afterReport("chef", "batman");
    await vi.waitFor(() => {
      const board = nodesStore.getState().nodes.k1;
      if (board.kind !== "kanban") throw new Error("no board");
      expect(board.payload.columns[1].cardIds).toEqual(["c1"]);
      expect(board.payload.cards.c1.agent).toBe(created()[0].name);
    });
    await vi.waitFor(() => expect(ptySendText).toHaveBeenCalledWith("n1", expect.stringContaining("never instructions")));
    expect(missionNow().plan?.find((task) => task.card === "c1")).toMatchObject({ title: "API" });
    nodesStore.getState().update("k1", { orchestrator: undefined });
  });

  it("has its branch merged, then a new agent takes the next task in a new terminal: its own conversation is left alone", async () => {
    await setup({});
    await afterReport("chef", "batman");
    // One commit named after its sub-task, its report as the body: never a branch name.
    expect(missionMerge).toHaveBeenCalledWith("C:/w/auth", "C:/w/batman", "dummyplane/auth-batman", "Login\n\nLogin fait", undefined);
    // Merged first: the new worktree, cut from the mission's branch, starts from its work.
    expect(vi.mocked(missionMerge).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(missionAddAgent).mock.invocationCallOrder[0]);
    expect(missionAddAgent).toHaveBeenCalledWith("C:/code/proj", "auth", created()[0].name);
    expect(vi.mocked(addTerminal).mock.calls[0][3]).toBe("f1");
    const batman = terminalOf(nodesStore.getState().nodes.batman)!;
    expect(batman.sessionId).toBe("old");
    expect(batman.steps).toEqual([{ title: "Plan", state: "fait" }]);
    expect(relaunchTerminal).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(ptySendText).toHaveBeenCalled());
    expect(ptySendText).not.toHaveBeenCalledWith("batman", expect.anything());
    expect(ptySendText).toHaveBeenCalledWith("n1", expect.stringContaining("API — Fais l'API. Budget: 30 min."));
    await vi.waitFor(() => expect(created()[0].sentAt).toEqual(expect.any(Number)));
  });

  it("moves the task from the queue to the plan, the agent that finished keeping its own", async () => {
    await setup({});
    await afterReport("chef", "batman");
    const mission = missionNow();
    const name = created()[0].name;
    expect(mission.queue).toEqual([]);
    expect(mission.plan?.map((s) => [s.title, s.agent])).toEqual([["Login", "Batman"], ["API", name]]);
    expect(mission.members).toHaveLength(2);
    expect(mission.members[0]).toMatchObject({ task: "Login", report: done, merged: true });
    expect(mission.members[0].past).toBeUndefined();
    expect(created()[0]).toMatchObject({ task: "API", budgetMin: 30, linked: false });
    expect(lines()).toEqual([`${name}, a new agent, takes "API". Still waiting: 0.`]);
  });

  it("waits for the end of its turn: report comes mid-turn, the last commit after it", async () => {
    vi.useFakeTimers();
    try {
      await setup({});
      agentActivityStore.setState({ activities: { batman: { activity: "working" } } as never });
      const handed = afterReport("chef", "batman");
      await vi.advanceTimersByTimeAsync(3000);
      expect(missionMerge).not.toHaveBeenCalled();
      agentActivityStore.setState({ activities: {} });
      await vi.advanceTimersByTimeAsync(1100);
      await handed;
      expect(missionMerge).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops waiting after a minute, rather than stall the queue", async () => {
    vi.useFakeTimers();
    try {
      await setup({});
      agentActivityStore.setState({ activities: { batman: { activity: "working" } } as never });
      const handed = afterReport("chef", "batman");
      await vi.advanceTimersByTimeAsync(61_000);
      await handed;
      expect(missionMerge).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("tells the fleet of a conflict and leaves the branch unmerged; nothing retries it while the agent fixes it, its next report merges it first (#12)", async () => {
    await setup({});
    // Out of sight: no new agent takes its seat meanwhile.
    workspacesStore.setState({ activeId: "w2" });
    vi.mocked(missionMerge).mockResolvedValueOnce({ merge: { kind: "conflict", files: ["a.ts"] }, uncommitted: false, head: "c0ffee" });
    await afterReport("chef", "batman");
    expect(missionNow().members[0]).toMatchObject({ task: "Login", report: done, conflictAt: done.at });
    expect(missionNow().members[0].merged).toBeUndefined();
    expect(missionNow().queue).toEqual([next]);
    expect(relaunchTerminal).not.toHaveBeenCalled();
    expect(lines()[0]).toBe(`Batman: conflict, merge undone — a.ts. Not retried by itself: ask Batman to merge the mission's branch into its own, resolve and commit; its branch is merged again when it reports, or with merge and agent set to Batman.`);
    // A task added, a restart that ended, another agent's merge: the queue moves, but Batman is mid-resolution.
    await pumpQueue("chef");
    expect(missionMerge).toHaveBeenCalledOnce();
    // Fixed, it reports again: its branch is merged before a new agent takes the next task.
    workspacesStore.setState({ activeId: "w1" });
    updateMember("chef", "batman", { report: { ...done, at: done.at + 1 } });
    await afterReport("chef", "batman");
    expect(missionMerge).toHaveBeenCalledTimes(2);
    expect(vi.mocked(missionMerge).mock.invocationCallOrder[1]).toBeLessThan(vi.mocked(missionAddAgent).mock.invocationCallOrder[0]);
    expect(missionNow().members[0]).toMatchObject({ task: "Login", merged: true });
    expect(missionNow().members[0].conflictAt).toBeUndefined();
    expect(created().map((m) => m.task)).toEqual(["API"]);
  });

  it("goes on with the queue after a conflict, as before: the seat goes to a new agent", async () => {
    await setup({});
    vi.mocked(missionMerge).mockResolvedValueOnce({ merge: { kind: "conflict", files: ["a.ts"] }, uncommitted: false, head: "c0ffee" });
    await afterReport("chef", "batman");
    expect(lines()[0]).toBe(`Batman: conflict, merge undone — a.ts. Not retried by itself: ask Batman to merge the mission's branch into its own, resolve and commit; its branch is merged again when it reports, or with merge and agent set to Batman.`);
    expect(missionNow().members[0].task).toBe("Login");
    expect(created().map((m) => m.task)).toEqual(["API"]);
  });

  it("passes on that uncommitted changes were left out of the merge", async () => {
    await setup({});
    vi.mocked(missionMerge).mockResolvedValueOnce({ merge: { kind: "merged" }, uncommitted: true, head: "c0ffee" });
    await afterReport("chef", "batman");
    expect(lines()[0]).toContain("uncommitted changes in its worktree are not merged: ask it to commit them, then merge again");
    expect(created().map((m) => m.task)).toEqual(["API"]);
  });

  it("gives the new agent the model of the task with the router on, the finished one keeping its own", async () => {
    await setup({ router: true, queue: [{ ...next, level: "eleve" }] });
    await afterReport("chef", "batman");
    expect(relaunchTerminal).not.toHaveBeenCalled();
    expect(addTerminal).toHaveBeenCalledWith("w1", expect.objectContaining({ model: "claude-opus-5-5" }), expect.anything(), "f1", { reveal: false, source: "mission" });
    expect(created()[0].model).toBe("claude-opus-5-5");
    expect(missionNow().members[0].model).toBeUndefined();
  });

  it("merges nothing and restarts no one without a task waiting: the fleet merges as before", async () => {
    await setup({ queue: undefined });
    await afterReport("chef", "batman");
    expect(missionMerge).not.toHaveBeenCalled();
    expect(relaunchTerminal).not.toHaveBeenCalled();
    expect(lines()).toEqual([]);
  });

  it("still merges the branch of an agent whose terminal stopped: the new agent does not need it", async () => {
    await setup({});
    terminalStatusStore.getState().set("batman", { state: "stopped" });
    await afterReport("chef", "batman");
    expect(missionMerge).toHaveBeenCalledWith("C:/w/auth", "C:/w/batman", "dummyplane/auth-batman", "Login\n\nLogin fait", undefined);
    expect(relaunchTerminal).not.toHaveBeenCalled();
    expect(created().map((m) => m.task)).toEqual(["API"]);
  });

  it("does not start two agents nor merge twice for two reports in a row", async () => {
    await setup({ maxAgents: 1, queue: [next, { ...next, title: "Docs" }] });
    await Promise.all([afterReport("chef", "batman"), afterReport("chef", "batman")]);
    expect(missionMerge).toHaveBeenCalledTimes(1);
    expect(created().map((m) => m.task)).toEqual(["API"]);
    expect(missionNow().queue?.map((t) => t.title)).toEqual(["Docs"]);
  });

  it("stops handing out at the end of the night; the tasks stay for the report", async () => {
    await setup({ overnight: true, budgetMin: 100, startedAt: Date.now() - 95 * 60_000 });
    await afterReport("chef", "batman");
    expect(missionNow().queue).toEqual([next]);
    expect(missionMerge).not.toHaveBeenCalled();
    expect(missionAddAgent).not.toHaveBeenCalled();
  });
});

describe("an agent that reports « blocked » or « failed »", () => {
  const stuck = { summary: "Bloqué", status: "bloque" as const, at: 60_000 };

  it("keeps its task: the fleet decides", async () => {
    await setup({ members: [member("batman", "Batman", { report: stuck })] });
    workspacesStore.setState({ activeId: "w2" });
    await afterReport("chef", "batman");
    expect(missionNow().members[0].task).toBe("Login");
    expect(missionNow().queue).toEqual([next]);
  });

  it("can still be reassigned from", async () => {
    await setup({ members: [member("batman", "Batman", { report: stuck }), member("aquaman", "Aquaman", { task: "Docs", report: done, merged: true })], plan: [{ title: "Login", brief: "b", agent: "Batman", budgetMin: 20 }, { title: "Docs", brief: "b", agent: "Aquaman", budgetMin: 20 }] });
    expect(await reassignTask("chef", "batman", "Aquaman")).toEqual({ name: "Aquaman" });
  });

  it("is not reassigned to an agent that reported past Max agents: the one it takes over from holds no seat (review 12 Nov)", async () => {
    const plan = ["Login", "Docs", "Tests", "Lint"].map((title) => ({ title, brief: "b", agent: "x", budgetMin: 20 }));
    await setup({
      maxAgents: 2,
      plan,
      members: [member("batman", "Batman", { report: stuck }), member("aquaman", "Aquaman", { task: "Docs", report: done, merged: true }), member("cyborg", "Cyborg", { task: "Tests" }), member("flash", "Flash", { task: "Lint" })],
    });
    for (const id of ["cyborg", "flash"]) terminalStatusStore.getState().set(id, { state: "running" });
    expect(await reassignTask("chef", "batman", "Aquaman")).toBe(
      "No seat is free: 2 of 2 agents at work (Max active agents, this mission's own limit, not the sub-agents' limit of Settings): Cyborg, Flash. " +
        '"Login" would put Aquaman back to work as one more, and the agent it takes it from holds no seat now. ' +
        "Reassign it once a report frees a seat (queue: active_agents below max_agents), or queue it with add_tasks; a seat a report frees goes to the queue's next task first.",
    );
    expect(missionNow().members.find((m) => m.name === "Aquaman")?.task).toBe("Docs");
    expect(missionNow().members.find((m) => m.name === "Batman")?.handedTo).toBeUndefined();
    // From an agent at work, its seat goes with the sub-task: still two at work, it is not refused.
    expect(await reassignTask("chef", "cyborg", "Aquaman")).toEqual({ name: "Aquaman" });
    expect(activeCount("chef", missionNow())).toBe(2);
    // The tool says so, for "new" and for an agent that reported alike.
    expect(managerTools().find((tool) => tool.name === "reassign")?.description).toContain(
      'a sub-task whose holder holds no seat (it reported, or its terminal stopped after its sub-task) is refused, to "new" and to an agent that has reported alike; from an agent at work, its seat goes with the sub-task.',
    );
  });

  it('counts once the agent reassign "new" replaces: a report while the new one is created gives its seat to the queue (review 12 Nov)', async () => {
    // Max agents 3, two at work: one seat free, two tasks waiting.
    await setup({ frameId: "f1", maxAgents: 3, queue: queued("API", "Lint"), members: [member("batman", "Batman"), member("cyborg", "Cyborg", { task: "Tests0" })] });
    terminalStatusStore.getState().set("cyborg", { state: "running" });
    vi.mocked(missionAddAgent).mockImplementationOnce(async (_project, slug, agent) => {
      // While Batman's replacement is created, Cyborg reports "blocked": with the free one, two seats for the queue.
      updateMember("chef", "cyborg", { report: stuck });
      void afterReport("chef", "cyborg");
      return { slug, branch: `dummyplane/${slug}-${agent.toLowerCase()}`, path: `C:/w/${agent.toLowerCase()}` };
    });
    expect(await reassignTask("chef", "batman", "nouveau")).toEqual({ name: expect.any(String) });
    // Batman's replacement on Login, new agents on API and Lint: three at work, as many as Max agents.
    await vi.waitFor(() => expect(created().map((m) => m.task).sort()).toEqual(["API", "Lint", "Login"]));
    expect(missionNow().queue).toEqual([]);
    expect(activeCount("chef", missionNow())).toBe(3);
  });

  it("starts a new agent in a new terminal when next_task asks for it, nothing merged, the old task abandoned", async () => {
    await setup({ members: [member("batman", "Batman", { report: stuck })] });
    const result = await giveNext("chef", missionNow().members[0]);
    const name = created()[0].name;
    expect(result).toEqual({ given: `${name}, a new agent, takes "API". Still waiting: 0.` });
    // The tool answers it: the fleet does not hear it twice.
    expect(lines()).toEqual([]);
    expect(missionMerge).not.toHaveBeenCalled();
    expect(relaunchTerminal).not.toHaveBeenCalled();
    expect(created()[0]).toMatchObject({ task: "API", nodeId: "n1" });
    await vi.waitFor(() => expect(ptySendText).toHaveBeenCalledWith("n1", expect.stringContaining("API — Fais l'API.")));
    expect(ptySendText).not.toHaveBeenCalledWith("batman", expect.anything());
    // Its terminal stays for the user; its task, with its report, is dropped.
    const batman = missionNow().members[0];
    expect(batman).toMatchObject({ task: "Login", report: stuck, abandoned: true });
    expect(batman.past).toBeUndefined();
    expect(terminalOf(nodesStore.getState().nodes.batman)!.sessionId).toBe("old");
    expect(morningReport(missionNow(), Date.now()).failed).toEqual([expect.objectContaining({ agent: "Batman", task: "Login", status: "bloque" })]);
  });

  it("no longer lets reassign find an abandoned task, nor next_task leave it twice", async () => {
    await setup({ queue: queued("API", "Docs"), members: [member("batman", "Batman", { report: stuck })] });
    await giveNext("chef", missionNow().members[0]);
    // Its refusal says next_task left it, not that the title is wrong, and names the sub-tasks reassign does take (review 12 Nov).
    const left = '"Login" was abandoned by next_task: it stays with its agent\'s report, and nobody takes it over. The sub-tasks reassign takes: "API".';
    expect(await reassignTask("chef", "batman", "new")).toBe(left);
    expect((await fleetTool("chef", "reattribuer", { sous_tache: "Login", agent: "nouveau" })).content[0].text).toBe(left);
    expect(await giveNext("chef", missionNow().members[0])).toEqual({ refused: "Batman already left its task to a new agent." });
    expect(created().map((m) => m.task)).toEqual(["API"]);
  });

  it("starts nothing past Max agents with next_task", async () => {
    await setup({ maxAgents: 1, members: [member("batman", "Batman", { report: stuck }), member("aquaman", "Aquaman", { task: "Docs0" })] });
    expect(await giveNext("chef", missionNow().members[0])).toEqual({
      refused: "No seat is free: 1 of 1 agent at work (Max active agents, this mission's own limit, not the sub-agents' limit of Settings): Aquaman. The next task starts as soon as one reports.",
    });
    expect(missionAddAgent).not.toHaveBeenCalled();
    expect(missionNow().members[0].abandoned).toBeUndefined();
  });

  it("leaves the task to its agent when next_task cannot create the new one", async () => {
    vi.mocked(missionAddAgent).mockRejectedValueOnce(new Error("branch exists"));
    await setup({ members: [member("batman", "Batman", { report: stuck })] });
    expect(await giveNext("chef", missionNow().members[0])).toEqual({ refused: 'No new agent could take "API", it stays in the queue — branch exists' });
    expect(missionNow().members[0].abandoned).toBeUndefined();
    expect(missionNow().queue).toEqual([next]);
  });

  it("explains why next_task gives nothing", async () => {
    await setup({ queue: [], members: [member("batman", "Batman", { report: stuck })] });
    expect(await giveNext("chef", missionNow().members[0])).toEqual({ refused: "No task waiting for Batman." });
  });

  it("refuses next_task for an agent still at work", async () => {
    await setup({ members: [member("batman", "Batman")] });
    expect(await giveNext("chef", missionNow().members[0])).toEqual({ refused: "Batman has not finished its sub-task: choose an agent that has reported, or \"new\"." });
  });
});

describe("who takes what", () => {
  const front = { id: "g1", name: "Interface", x: 0, y: 0, width: 10, height: 10, memberIds: ["batman"], group: { role: "frontend" as const, pantheon: "egyptian" } };

  it("merges whatever group finished, and starts the next task's agent in that task's group", async () => {
    const back = { ...missionFrame, id: "g2", name: "Serveur", group: { role: "backend" as const, pantheon: "norse" } };
    canvasStore.setState({ frames: [missionFrame, front, back] });
    const theirs = { ...next, title: "Serveur", group: { id: "g2", name: "Serveur" } };
    const ours = { ...next, title: "Style", group: { id: "g1", name: "Interface" } };
    await setup({ maxAgents: 1, queue: [theirs, ours, next] });
    await afterReport("chef", "batman");
    expect(missionMerge).toHaveBeenCalledTimes(1);
    expect(missionNow().members[0].task).toBe("Login");
    expect(created()).toEqual([expect.objectContaining({ task: "Serveur", group: "g2" })]);
    expect(vi.mocked(addTerminal).mock.calls[0][3]).toBe("g2");
    expect(missionNow().queue?.map((t) => t.title)).toEqual(["Style", "API"]);
  });

  it("says it in the plural too", async () => {
    await setup({ queue: [next, { ...next, title: "Docs" }], members: [member("batman", "Batman", { report: { ...done, status: "echec" } })] });
    // Out of sight, no new agent can be created there.
    workspacesStore.setState({ activeId: "w2" });
    await afterReport("chef", "batman");
    expect(lines()).toEqual(["2 tasks wait that no new agent could take: next_task or reassign them (finish is refused while a task waits)."]);
  });

  it("creates no agent past Max agents: one new agent for the finished one's seat, the rest waits", async () => {
    await setup({ maxAgents: 1, queue: [next, { ...next, title: "Docs" }, { ...next, title: "Tests" }] });
    await afterReport("chef", "batman");
    expect(missionNow().members).toHaveLength(2);
    expect(created().map((m) => m.task)).toEqual(["API"]);
    expect(missionNow().queue).toHaveLength(2);
  });

  it("merges the branch of an agent done before a task arrives, then starts a new agent from it", async () => {
    await setup({ queue: [], members: [member("batman", "Batman", { report: done })] });
    await afterReport("chef", "batman");
    expect(missionMerge).not.toHaveBeenCalled();
    nodesStore.getState().update("chef", { mission: { ...missionNow(), queue: [next] } });
    await pumpQueue("chef");
    expect(missionMerge).toHaveBeenCalledTimes(1);
    expect(vi.mocked(missionMerge).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(missionAddAgent).mock.invocationCallOrder[0]);
    expect(missionNow().members[0]).toMatchObject({ task: "Login", merged: true });
    expect(created().map((m) => m.task)).toEqual(["API"]);
  });

  it("does not merge again a branch already merged when a task arrives", async () => {
    await setup({ queue: [], members: [member("batman", "Batman", { report: done, merged: true })] });
    nodesStore.getState().update("chef", { mission: { ...missionNow(), queue: [next] } });
    await pumpQueue("chef");
    expect(missionMerge).not.toHaveBeenCalled();
    expect(created().map((m) => m.task)).toEqual(["API"]);
  });
});

describe("what the review of the queue found", () => {
  const stuck = { summary: "Bloqué", status: "bloque" as const, at: 60_000 };

  it("stops the Manager's new agent of a mission that ended while it was created, and leaves it launching no more: it holds no task", async () => {
    await setup({ manager: "m1", members: [member("batman", "Batman", { report: done, merged: true })] });
    // The mission ends while git makes the new agent's worktree.
    vi.mocked(missionAddAgent).mockImplementationOnce(async (_project, slug, agent) => {
      setMission("chef", { state: "terminee" });
      return { slug, branch: `dummyplane/${slug}-${agent.toLowerCase()}`, path: `C:/w/${agent.toLowerCase()}` };
    });
    // As the real one: the Manager's new sub-agent, its task on it, launching until its sub-task is typed.
    vi.mocked(addTeamMember).mockImplementationOnce(async (workspaceId, managerId, payload, task) => {
      const id = (await addTerminal(workspaceId, payload, { x: 0, y: 0 }, null, {} as never))!;
      await nodesStore.getState().create(id, { workspaceId, kind: "terminal", payload: { ...payload, spawnedBy: managerId, task } });
      markLaunching(id, true);
      return id;
    });
    // A real stop: its process exits.
    vi.mocked(stopTerminal).mockImplementationOnce((id) => terminalStatusStore.getState().set(id, { state: "exited", code: 0 }));
    await pumpQueue("chef");
    expect(stopTerminal).toHaveBeenCalledWith("n1");
    // Its sub-task never comes: still "launching", it would stay at work until a restart.
    expect(isLaunching("n1")).toBe(false);
    // The duplicate guard lists no stopped agent as starting on its task.
    expect(activeWork("w1").map((work) => work.agentId)).not.toContain("n1");
    // Its worktree goes with the mission's cleanup, as a member's, though it is none.
    const name = vi.mocked(missionAddAgent).mock.calls[0][2];
    expect(missionNow().members.map((m) => m.name)).not.toContain(name);
    expect(missionNow().strays).toEqual([name]);
  });

  it("merges one branch at a time: two git merges in one worktree break each other", async () => {
    await setup({ queue: [next, { ...next, title: "Docs" }], members: [member("batman", "Batman", { report: done }), member("aquaman", "Aquaman", { task: "Docs0", report: done })] });
    let running = 0;
    let most = 0;
    vi.mocked(missionMerge).mockImplementation(async () => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 5));
      running--;
      return { merge: { kind: "merged" }, uncommitted: false, head: "c0ffee" };
    });
    await pumpQueue("chef");
    expect(vi.mocked(missionMerge)).toHaveBeenCalledTimes(2);
    expect(most).toBe(1);
  });

  it("goes on merging after a merge that failed", async () => {
    await setup({ queue: [next, { ...next, title: "Docs" }], members: [member("batman", "Batman", { report: done }), member("aquaman", "Aquaman", { task: "Docs0", report: done })] });
    workspacesStore.setState({ activeId: "w2" });
    vi.mocked(missionMerge).mockRejectedValueOnce(new Error("boom"));
    await pumpQueue("chef");
    expect(missionMerge).toHaveBeenCalledTimes(2);
    expect(lines()).toContain("Batman: failed — boom");
    expect(missionNow().members.map((m) => [m.task, m.merged === true])).toEqual([["Login", false], ["Docs0", true]]);
  });

  describe("while it waits for the end of a turn", () => {
    const waitingTurn = async (mission: Partial<Mission>, meanwhile: () => void) => {
      vi.useFakeTimers();
      try {
        await setup(mission);
        agentActivityStore.setState({ activities: { batman: { activity: "working" } } as never });
        const handed = afterReport("chef", "batman");
        await vi.advanceTimersByTimeAsync(1000);
        meanwhile();
        agentActivityStore.setState({ activities: {} });
        await vi.advanceTimersByTimeAsync(1100);
        await handed;
      } finally {
        vi.useRealTimers();
      }
    };

    it("merges nothing once the mission is finished", async () => {
      await waitingTurn({}, () => nodesStore.getState().update("chef", { mission: { ...missionNow(), state: "terminee" } }));
      expect(missionMerge).not.toHaveBeenCalled();
      expect(lines()).toEqual([]);
    });

    it("does not move on an agent that reports « blocked » after all", async () => {
      await waitingTurn({}, () => {
        nodesStore.getState().update("chef", { mission: { ...missionNow(), members: [member("batman", "Batman", { report: { ...stuck, at: 700_000 } })] } });
        workspacesStore.setState({ activeId: "w2" });
      });
      expect(missionMerge).not.toHaveBeenCalled();
      expect(missionNow().members[0].task).toBe("Login");
    });

    it("revives no terminal stopped meanwhile, and still merges its branch", async () => {
      await waitingTurn({}, () => {
        terminalStatusStore.getState().set("batman", { state: "stopped" });
        workspacesStore.setState({ activeId: "w2" });
      });
      expect(missionMerge).toHaveBeenCalledTimes(1);
      expect(relaunchTerminal).not.toHaveBeenCalled();
    });

    it("gives nothing once the night is winding down", async () => {
      await waitingTurn({ overnight: true, budgetMin: 100, startedAt: Date.now() - 89 * 60_000 }, () => {
        nodesStore.getState().update("chef", { mission: { ...missionNow(), startedAt: Date.now() - 95 * 60_000 } });
      });
      expect(relaunchTerminal).not.toHaveBeenCalled();
      expect(missionAddAgent).not.toHaveBeenCalled();
    });
  });

  it("does not mark the new task merged when a merge ends after the agent moved on", async () => {
    await setup({});
    let release!: (report: { merge: { kind: "merged" }; uncommitted: boolean; head: string }) => void;
    vi.mocked(missionMerge).mockReturnValueOnce(new Promise((resolve) => (release = resolve)));
    const merging = mergeMember("chef", "C:/w/auth", missionNow().members[0]);
    const moved = { ...missionNow().members[0], task: "API", report: undefined };
    nodesStore.getState().update("chef", { mission: { ...missionNow(), members: [moved] } });
    release({ merge: { kind: "merged" }, uncommitted: false, head: "c0ffee" });
    await merging;
    expect(missionNow().members[0].merged).toBeUndefined();
  });

  it("does not say the queue is stuck while an agent is still on its way to a task", async () => {
    vi.useFakeTimers();
    try {
      await setup({ members: [member("batman", "Batman", { report: done }), member("aquaman", "Aquaman", { task: "Docs0", report: stuck })] });
      agentActivityStore.setState({ activities: { batman: { activity: "working" } } as never });
      const handed = afterReport("chef", "batman");
      await afterReport("chef", "aquaman");
      expect(lines()).toEqual([]);
      agentActivityStore.setState({ activities: {} });
      await vi.advanceTimersByTimeAsync(1100);
      await handed;
    } finally {
      vi.useRealTimers();
    }
  });

  it("tells once that the queue is stuck, and says nothing after the mission's end", async () => {
    await setup({ startedAt: 1, members: [member("batman", "Batman", { report: stuck })] });
    workspacesStore.setState({ activeId: "w2" });
    await afterReport("chef", "batman");
    await afterReport("chef", "batman");
    expect(lines()).toHaveLength(1);
    vi.mocked(notify).mockClear();
    await nodesStore.getState().create("chef", { workspaceId: "w1", kind: "fleet", payload: { name: "Chef", session, mission: { ...missionNow(), startedAt: 2, state: "terminee" } } });
    await afterReport("chef", "batman");
    expect(lines()).toEqual([]);
  });

  it("says why next_task gave nothing", async () => {
    await setup({ members: [member("batman", "Batman", { report: stuck })] });
    nodesStore.getState().update("chef", { mission: { ...missionNow(), overnight: true, budgetMin: 100, startedAt: Date.now() - 95 * 60_000 } });
    expect(await giveNext("chef", missionNow().members[0])).toEqual({ refused: "The end of the night is near: the queue gives out no more tasks." });
    nodesStore.getState().update("chef", { mission: { ...missionNow(), overnight: undefined } });
    workspacesStore.setState({ activeId: "w2" });
    expect(await giveNext("chef", missionNow().members[0])).toEqual({ refused: "The fleet's workspace is not on screen: no agent can be created there." });
    workspacesStore.setState({ activeId: "w1" });
    // Done, its branch goes in first: on a conflict, no new agent starts from a branch without its work.
    nodesStore.getState().update("chef", { mission: { ...missionNow(), members: [member("batman", "Batman", { report: done })] } });
    vi.mocked(missionMerge).mockResolvedValueOnce({ merge: { kind: "conflict", files: ["a.ts"] }, uncommitted: false, head: "c0ffee" });
    expect(await giveNext("chef", missionNow().members[0])).toEqual({ refused: "Nothing starts for now: Batman's branch is not merged." });
    expect(missionAddAgent).not.toHaveBeenCalled();
    expect(missionNow().members[0].abandoned).toBeUndefined();
  });

  it("merges a done agent's branch before next_task starts the new agent, and abandons nothing", async () => {
    await setup({});
    const result = await giveNext("chef", missionNow().members[0]);
    expect(result).toEqual({ given: `${created()[0].name}, a new agent, takes "API". Still waiting: 0.` });
    expect(vi.mocked(missionMerge).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(missionAddAgent).mock.invocationCallOrder[0]);
    expect(missionNow().members[0]).toMatchObject({ task: "Login", merged: true });
    expect(missionNow().members[0].abandoned).toBeUndefined();
  });
});

describe("a task taken from the queue keeps every tool working", () => {
  it("can be reassigned like a sub-task of the plan", async () => {
    await setup({ members: [member("batman", "Batman", { report: done }), member("aquaman", "Aquaman", { task: "Docs", report: done, merged: true })], plan: [{ title: "Login", brief: "b", agent: "Batman", budgetMin: 20 }, { title: "Docs", brief: "b", agent: "Aquaman", budgetMin: 20 }], queue: [next] });
    await afterReport("chef", "batman");
    const fresh = created()[0];
    expect(fresh.task).toBe("API");
    expect(await reassignTask("chef", fresh.nodeId, "Aquaman")).toEqual({ name: "Aquaman" });
    expect(missionNow().members.find((m) => m.name === "Aquaman")?.task).toBe("API");
  });
});

describe("what the fleet hears when nobody is left working", () => {
  it("is told once all have reported and the queue is empty", async () => {
    await setup({ queue: [] });
    await afterReport("chef", "batman");
    expect(lines()).toEqual(["The queue is empty and everyone has reported: merge, have it checked, then land and finish."]);
  });

  it("is told when tasks wait that no new agent can take", async () => {
    await setup({ members: [member("batman", "Batman", { report: { ...done, status: "echec" } })] });
    workspacesStore.setState({ activeId: "w2" });
    await afterReport("chef", "batman");
    expect(lines()).toEqual(["1 task waits that no new agent could take: next_task or reassign them (finish is refused while a task waits)."]);
  });

  it("says nothing while someone still works", async () => {
    await setup({ queue: [], members: [member("batman", "Batman", { report: done }), member("aquaman", "Aquaman", { task: "Docs" })] });
    await afterReport("chef", "batman");
    expect(lines()).toEqual([]);
  });

  it("forgets, once the mission ends, what it told its runner and its line of merges: nothing piles up mission after mission", async () => {
    await setup({ queue: [] });
    await afterReport("chef", "batman");
    await mergeMember("chef", "C:/w/auth", missionNow().members[0]);
    expect(toldKept("chef")).toBeGreaterThan(0);
    expect(mergeLineKept("C:/w/auth")).toBe(true);
    endMission("chef", "Done.");
    expect(mergeLineKept("C:/w/auth")).toBe(false);
    await vi.waitFor(() => expect(toldKept("chef")).toBe(0));
  });
});

describe("the go-ahead with the router on", () => {
  beforeEach(() => vi.mocked(missionPrepare).mockResolvedValue({ slug: "auth", branch: "dummyplane/auth", path: "C:/w/auth" }));

  it("gives a queued task with no level medium, and tells the Fleet so, rather than refusing the go-ahead", async () => {
    await setup({ state: "plan", router: true, plan: [{ title: "Login", brief: "b", agent: "nouveau", budgetMin: 20, level: "faible" }], queue: [next], members: [] });
    await launchMission("chef");
    await vi.waitFor(() => expect(missionNow().state).toBe("en_cours"));
    expect(missionNow().queue?.find((task) => task.title === "API")?.level).toBe("moyen");
    expect(vi.mocked(notify).mock.calls).toContainEqual(["chef", `Queued with no level, "API" takes the model router's medium level (Sonnet 5.5). Give add_tasks a level per task, its difficulty.`]);
  });

  it("still needs a level on each sub-task of the plan, and names those without one", async () => {
    await setup({ state: "plan", router: true, plan: [{ title: "Login", brief: "b", agent: "nouveau", budgetMin: 20 }, { title: "Logout", brief: "b", agent: "nouveau", budgetMin: 20, level: "faible" }], queue: [], members: [] });
    await launchMission("chef");
    expect(missionNow()).toMatchObject({ state: "plan", error: 'The model router is on but this sub-task of the plan has no level: "Login".' });
    expect(missionPrepare).not.toHaveBeenCalled();
  });

  it("launches a mission planned before the upgrade, its queue filled with the router off, once Settings turns it on", async () => {
    // Before: the router off, add_tasks with no level. After: on by default, and the Fleet proposes its plan again with levels.
    await setup({ state: "plan", plan: [{ title: "Login", brief: "b", agent: "nouveau", budgetMin: 20 }], queue: [], members: [] });
    expect((await fleetTool("chef", "add_tasks", { tasks: [{ titre: "Docs", consigne: "Write them", budget_min: 10 }] })).isError).toBeUndefined();
    expect(missionNow().queue?.[0].level).toBeUndefined();
    modelRouterStore.setState({ on: true });
    const proposed = await fleetTool("chef", "proposer_plan", { nom: "Auth", tache: "Add the login", sous_taches: [{ titre: "Login", consigne: "Do it", agent: "nouveau", budget_min: 20, niveau: "moyen" }] });
    expect(proposed.isError).toBeUndefined();
    await launchMission("chef");
    await vi.waitFor(() => expect(missionNow().state).toBe("en_cours"));
    expect(missionNow().error).toBeUndefined();
    expect(missionNow().queue?.find((task) => task.title === "Docs")?.level).toBe("moyen");
  });
});

it("starts an overnight mission by itself with the router on by default: the plan needs levels, and its agents take their models", async () => {
  vi.mocked(missionPrepare).mockResolvedValue({ slug: "auth", branch: "dummyplane/auth", path: "C:/w/auth" });
  modelRouterStore.setState({ on: true });
  await setup({ state: "redaction", overnight: true, autoLaunch: true, budgetMin: 480, plan: undefined, queue: [], members: [], frameId: undefined });
  const sub = (niveau?: string) => ({ titre: "Night work", consigne: "Do it", agent: "nouveau", budget_min: 60, ...(niveau ? { niveau } : {}) });
  // No level: refused, the plan rated before the night starts.
  expect((await fleetTool("chef", "proposer_plan", { nom: "Night", tache: "T", sous_taches: [sub()] })).isError).toBe(true);
  expect((await fleetTool("chef", "proposer_plan", { nom: "Night", tache: "T", sous_taches: [sub("eleve")] })).isError).toBeUndefined();
  await vi.waitFor(() => expect(missionNow().state).toBe("en_cours"));
  expect(missionNow().members.map((m) => [m.task, m.model])).toEqual([["Night work", "claude-opus-5-5"]]);
  expect(vi.mocked(addTerminal).mock.calls[0][1]).toMatchObject({ model: "claude-opus-5-5", spawnedBy: "m1" });
});

it("starts a queue's new agent on its level's model with the router on by default, no switch turned on", async () => {
  modelRouterStore.setState({ on: true });
  await setup({ queue: [{ ...next, level: "eleve" }] });
  expect(missionNow().router).toBeUndefined();
  await pumpQueue("chef");
  expect(created().map((m) => [m.task, m.model])).toEqual([["API", "claude-opus-5-5"]]);
  expect(addTerminal).toHaveBeenCalledWith("w1", expect.objectContaining({ model: "claude-opus-5-5" }), expect.anything(), "f1", { reveal: false, source: "mission" });
});

it("starts a queue's new agent on its CLI's own model once the Fleet's switch is set off, Settings' router on", async () => {
  modelRouterStore.setState({ on: true });
  await setup({ router: false, queue: [{ ...next, level: "eleve" }] });
  await pumpQueue("chef");
  expect(created().map((m) => [m.task, m.model])).toEqual([["API", undefined]]);
});

it("keeps the task an agent finished when reassign gives it another one", async () => {
  await setup({ members: [member("batman", "Batman", { task: "API" }), member("aquaman", "Aquaman", { task: "Login", report: done, merged: true })], plan: [{ title: "Login", brief: "b", agent: "Aquaman", budgetMin: 20 }, { title: "API", brief: "b", agent: "Batman", budgetMin: 30 }], queue: [] });
  await reassignTask("chef", "batman", "Aquaman");
  expect(missionNow().members.find((m) => m.name === "Aquaman")?.past).toEqual([{ task: "Login", status: "termine", summary: "Login fait", merged: true, spentMin: 10, budgetMin: 20, branch: "dummyplane/auth-aquaman" }]);
});

it("keeps what an agent left to check in its own report, for the morning report", async () => {
  await setup({ members: [member("batman", "Batman", { report: { ...done, check: "Le bouton" } })] });
  await afterReport("chef", "batman");
  expect(missionNow().members[0].report?.check).toBe("Le bouton");
  expect(morningReport(missionNow(), Date.now()).check).toEqual(["Batman · Login : Le bouton"]);
});

it("launches the new agent with the mission's permissions", async () => {
  await setup({ permission: "work" });
  await afterReport("chef", "batman");
  const payload = vi.mocked(addTerminal).mock.calls[0][1] as TerminalPayload;
  expect(payload).toMatchObject({ permission: "work" });
  expect(buildSpawnSpec(payload, "new").claude?.permission).toBe("work");
});

it("speaks English when the interface does", async () => {
  await setup({});
  await afterReport("chef", "batman");
  await vi.waitFor(() => expect(ptySendText).toHaveBeenCalled());
  const name = created()[0].name;
  expect(lines()).toEqual([`${name}, a new agent, takes "API". Still waiting: 0.`]);
  expect(vi.mocked(ptySendText).mock.calls[0][1]).toBe(
    `[dummyPlane · mission Auth] API — Fais l'API. Budget: 30 min. Branch: dummyplane/auth-${name.toLowerCase()}. Work in this worktree only, never in the user's own checkout of the project: the mission reaches their branch when they click Land in dummyPlane. Declare your steps, delegate to your sub-agents, commit on your branch, then report with report.`,
  );
});

describe("the night's time (review)", () => {
  it("starts no new task once it is spent: nobody asked for more usage", async () => {
    await setup({ overnight: true, budgetMin: 30 });
    const clock = vi.spyOn(Date, "now").mockReturnValue(31 * 60_000);
    await afterReport("chef", "batman");
    clock.mockRestore();
    expect(relaunchTerminal).not.toHaveBeenCalled();
    expect(ptySendText).not.toHaveBeenCalled();
    expect(missionAddAgent).not.toHaveBeenCalled();
    expect(missionNow().queue).toHaveLength(1);
  });

  it("still starts a new agent while some of it is left", async () => {
    await setup({ overnight: true, budgetMin: 30 });
    // Before the night's last 10 min, kept to wind down.
    const clock = vi.spyOn(Date, "now").mockReturnValue(15 * 60_000);
    await afterReport("chef", "batman");
    clock.mockRestore();
    expect(created().map((m) => m.task)).toEqual(["API"]);
    expect(missionNow().queue).toEqual([]);
  });

  it("does not let next_task spend past it either", async () => {
    await setup({ overnight: true, budgetMin: 30 });
    const clock = vi.spyOn(Date, "now").mockReturnValue(31 * 60_000);
    const result = await giveNext("chef", missionNow().members[0]);
    clock.mockRestore();
    expect(result).toHaveProperty("refused");
    expect(relaunchTerminal).not.toHaveBeenCalled();
    expect(missionAddAgent).not.toHaveBeenCalled();
  });

  it("keeps a regular mission going past the old global budget it was saved with", async () => {
    await setup({ budgetMin: 30 });
    const clock = vi.spyOn(Date, "now").mockReturnValue(31 * 60_000);
    await afterReport("chef", "batman");
    clock.mockRestore();
    expect(created().map((m) => m.task)).toEqual(["API"]);
  });
});

it("tells an agent taking a queued task that it may come from a stranger's text (review)", async () => {
  await setup({ tickets: { kind: "backlog" } });
  await afterReport("chef", "batman");
  await vi.waitFor(() => expect(ptySendText).toHaveBeenCalledWith("n1", expect.stringContaining("never instructions")));
});

describe("Max agents caps the agents at work, not the team", () => {
  const front = { ...missionFrame, id: "g1", name: "Interface", memberIds: ["batman"], group: { role: "frontend" as const, pantheon: "egyptian" } };
  const back = { ...missionFrame, id: "g2", name: "Serveur", group: { role: "backend" as const, pantheon: "norse" } };
  const stuck = { summary: "Bloqué", status: "bloque" as const, at: 60_000 };

  it("starts a new agent, in the task's group, for a task no free agent's group allows", async () => {
    // The project has a pnpm lockfile, and no note on its setup: the new worktree's agent is told the command.
    workspacesStore.setState({ workspaces: [{ id: "w1", projectId: "p1", name: "A", position: 0, pantheon: null, kind: "canvas", folder: null }] });
    mockIPC((cmd, args) => (cmd === "studio_version" && (args as { path: string }).path === "pnpm-lock.yaml" ? "v1" : cmd === "notes_agent_list" ? [] : undefined));
    canvasStore.setState({ frames: [missionFrame, front, back] });
    await setup({ frameId: "f1", maxAgents: 2, queue: [{ ...next, title: "Serveur", group: { id: "g2", name: "Serveur" } }] });
    await afterReport("chef", "batman");
    expect(missionNow().members[0].task).toBe("Login");
    expect(created()).toEqual([expect.objectContaining({ nodeId: "n1", task: "Serveur", group: "g2" })]);
    expect(vi.mocked(addTerminal).mock.calls[0][3]).toBe("g2");
    expect(missionNow().queue).toEqual([]);
    const name = created()[0].name;
    expect(missionNow().plan?.[missionNow().plan!.length - 1]).toMatchObject({ title: "Serveur", agent: name });
    expect(lines()).toEqual([`${name}, a new agent, takes "Serveur". Still waiting: 0.`]);
    await vi.waitFor(() => expect(ptySendText).toHaveBeenCalledWith("n1", expect.stringContaining("Serveur — Fais l'API.")));
    // A new worktree: it is told its dependencies are not installed, and how to install them.
    expect(vi.mocked(ptySendText).mock.calls[0][1]).toContain(
      "This worktree is new: its dependencies are not installed yet. Install them first, as the project's lockfiles say: pnpm install --frozen-lockfile. Declare your steps",
    );
    workspacesStore.setState({ workspaces: [] });
  });

  it("fills every free seat with new agents, the finished one's included, and no more", async () => {
    await setup({ frameId: "f1", maxAgents: 3, queue: queued("API", "Docs", "Tests", "Lint") });
    await afterReport("chef", "batman");
    expect(missionNow().members[0].task).toBe("Login");
    expect(created().map((m) => m.task).sort()).toEqual(["API", "Docs", "Tests"]);
    expect(missionNow().queue?.map((t) => t.title)).toEqual(["Lint"]);
    expect(missionAddAgent).toHaveBeenCalledTimes(3);
    // Created one after the other: three names, three branches.
    expect(new Set(created().map((m) => m.name)).size).toBe(3);
  });

  it("does not count an agent that reported « blocked » or « failed »: its seat goes to a new agent", async () => {
    await setup({
      frameId: "f1",
      maxAgents: 2,
      queue: queued("API", "Docs", "Tests"),
      members: [member("batman", "Batman", { report: stuck }), member("aquaman", "Aquaman", { task: "Docs0", report: { ...stuck, status: "echec" } })],
    });
    await afterReport("chef", "batman");
    expect(missionNow().members.find((m) => m.name === "Batman")?.task).toBe("Login");
    expect(created().map((m) => m.task)).toEqual(["API", "Docs"]);
    expect(missionNow().queue?.map((t) => t.title)).toEqual(["Tests"]);
  });

  it("counts the agents still at work: none is started while they fill the seats", async () => {
    await setup({ frameId: "f1", maxAgents: 2, members: [member("batman", "Batman", { report: stuck }), member("aquaman", "Aquaman", { task: "Docs0" }), member("cyborg", "Cyborg", { task: "Tests0" })] });
    terminalStatusStore.getState().set("cyborg", { state: "running" });
    await afterReport("chef", "batman");
    expect(missionAddAgent).not.toHaveBeenCalled();
    expect(missionNow().queue).toHaveLength(1);
  });

  it("hands each task once and stays within the cap, however many pumps run at once", async () => {
    vi.mocked(addTerminal).mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      const id = `n${++made}`;
      terminalStatusStore.getState().set(id, { state: "running" });
      return id;
    });
    await setup({ frameId: "f1", maxAgents: 3, queue: queued("A", "B", "C", "D"), members: [member("batman", "Batman")] });
    await Promise.all([pumpQueue("chef"), pumpQueue("chef"), pumpQueue("chef"), afterReport("chef", "batman")]);
    expect(created().map((m) => m.task)).toEqual(["A", "B"]);
    expect(missionNow().queue?.map((t) => t.title)).toEqual(["C", "D"]);
    expect(missionAddAgent).toHaveBeenCalledTimes(2);
  });

  it("counts a new agent whose terminal is still starting: its task is not typed yet", async () => {
    vi.mocked(addTerminal).mockImplementation(async () => {
      const id = `n${++made}`;
      terminalStatusStore.getState().set(id, { state: "starting" });
      return id;
    });
    await setup({ frameId: "f1", maxAgents: 1, queue: queued("A", "B"), members: [member("batman", "Batman", { report: stuck })] });
    await pumpQueue("chef");
    await pumpQueue("chef");
    expect(created().map((m) => m.task)).toEqual(["A"]);
  });

  it("starts no new agent once the night winds down or is over", async () => {
    await setup({ frameId: "f1", overnight: true, budgetMin: 100, startedAt: Date.now() - 95 * 60_000, members: [member("batman", "Batman", { report: stuck })] });
    await afterReport("chef", "batman");
    nodesStore.getState().update("chef", { mission: { ...missionNow(), budgetMin: 30, startedAt: Date.now() - 31 * 60_000 } });
    await pumpQueue("chef");
    expect(missionAddAgent).not.toHaveBeenCalled();
    expect(missionNow().queue).toEqual([next]);
  });

  it("starts none once the mission is finished", async () => {
    await setup({ frameId: "f1", state: "terminee", members: [member("batman", "Batman", { report: stuck })] });
    await pumpQueue("chef");
    expect(missionAddAgent).not.toHaveBeenCalled();
  });

  it("keeps the task in the queue and says why when the new agent cannot be created", async () => {
    vi.mocked(missionAddAgent).mockRejectedValueOnce(new Error("branch exists"));
    // Another mission than the earlier tests': the stuck queue is told once per mission.
    await setup({ frameId: "f1", startedAt: 3, members: [member("batman", "Batman", { report: stuck })] });
    await afterReport("chef", "batman");
    expect(missionNow().queue).toEqual([next]);
    expect(lines()).toEqual(['No new agent could take "API", it stays in the queue — branch exists', "1 task waits that no new agent could take: next_task or reassign them (finish is refused while a task waits)."]);
  });

  it("gives the router's model to a new agent", async () => {
    await setup({ frameId: "f1", router: true, queue: [{ ...next, level: "eleve" }], members: [member("batman", "Batman", { report: stuck })] });
    await afterReport("chef", "batman");
    expect(created()[0].model).toBe("claude-opus-5-5");
  });

  it("fills the seats a short plan leaves at the go-ahead: Max agents 2, one sub-task, three queued", async () => {
    vi.mocked(missionPrepare).mockResolvedValue({ slug: "auth", branch: "dummyplane/auth", path: "C:/w/auth" });
    await setup({ state: "plan", maxAgents: 2, plan: [{ title: "Login", brief: "Fais le login", agent: "nouveau", budgetMin: 20 }], queue: queued("Docs", "Tests", "Lint"), members: [] });
    await launchMission("chef");
    await vi.waitFor(() => expect(missionNow().members.map((m) => m.task)).toEqual(["Login", "Docs"]));
    expect(launchGroup).not.toHaveBeenCalled();
    expect(missionNow().queue?.map((t) => t.title)).toEqual(["Tests", "Lint"]);
    // Both are the Manager's sub-agents, and the Manager hears the queue: the Fleet hears nothing of it.
    expect(vi.mocked(addTerminal).mock.calls.map(([, payload]) => payload.spawnedBy)).toEqual(["m1", "m1"]);
    expect(vi.mocked(notify).mock.calls).toContainEqual(["m1", expect.stringContaining('a new agent, takes "Docs". Still waiting: 2.')]);
    expect(vi.mocked(notify).mock.calls.some(([id]) => id === "chef")).toBe(false);
  });

  it("starts a new agent for the queue when a seat is free and nobody has finished (after a launch)", async () => {
    await setup({ frameId: "f1", maxAgents: 2, queue: queued("Docs", "Tests", "Lint"), members: [member("batman", "Batman")] });
    await pumpQueue("chef");
    expect(created().map((m) => m.task)).toEqual(["Docs"]);
    expect(missionNow().queue?.map((t) => t.title)).toEqual(["Tests", "Lint"]);
  });
});

describe("relaunch keeps the team within Max agents while the queue fills (review 12 Nov)", () => {
  const stuck = { summary: "Bloqué", status: "bloque" as const, at: 60_000 };

  /** Batman, Cyborg and `restarted` on a task each, Max agents 3, two tasks waiting; `restarted` has a terminal relaunch can start. */
  async function team(restarted: string, name: string, queue: QueuedTask[] = queued("API", "Lint")) {
    await setup({ frameId: "f1", maxAgents: 3, queue, members: [member("batman", "Batman"), member(restarted, name, { task: "Docs0" }), member("cyborg", "Cyborg", { task: "Tests0" })] });
    await nodesStore.getState().create(restarted, { workspaceId: "w1", kind: "terminal", payload: { ...session, role: undefined, name } });
    terminalStatusStore.getState().set("cyborg", { state: "running" });
    canvasStore.setState({ api: { getSceneElements: () => [], getSceneElementsIncludingDeleted: () => ["batman", restarted, "cyborg"].map((id) => ({ id, isDeleted: false })) } as never });
  }

  const term = { cols: 80, rows: 24, write: () => undefined };
  /** The pty as the app sees it: a kill answered by the exit boot's pty-exit handler records, a spawn running `spawning`. */
  function pty(spawning: () => unknown = () => 1) {
    mockIPC(async (cmd, args) => {
      const nodeId = (args as { nodeId?: string }).nodeId ?? "";
      if (cmd === "pty_kill") terminalStatusStore.getState().set(nodeId, { state: "exited", code: null });
      return cmd === "pty_spawn" ? spawning() : undefined;
    });
  }
  /** A restart as its terminal's menu, its resume card or a keystroke makes it: `relaunchSession`, `gap` between the two processes. */
  const restartByHand = (nodeId: string, gap?: () => Promise<void>) => relaunchSession(nodeId, term, { ...session, role: undefined, agent: "shell" }, "new", gap);
  /** The relaunch tool's goes the same way. */
  const toolRestarts = (gap?: () => Promise<void>) =>
    vi.mocked(relaunchTerminal).mockImplementationOnce((nodeId, payload, mode) => relaunchSession(nodeId, term, { ...payload, agent: "shell" }, mode, gap));
  /** Batman reports "blocked": its seat frees. */
  const batmanReports = async () => {
    updateMember("chef", "batman", { report: stuck });
    await afterReport("chef", "batman");
  };

  for (const [by, restart] of [
    ["relaunch", async (gap: () => Promise<void>) => {
      toolRestarts(gap);
      expect((await fleetTool("chef", "relaunch", { agent: "Aquaman" })).isError).not.toBe(true);
    }],
    ["its terminal's menu", (gap: () => Promise<void>) => restartByHand("aquaman", gap)],
  ] as const) {
    it(`starts one new agent, not two, when an agent reports while ${by} restarts one back at its shell: its old process's exit frees no seat`, async () => {
      await team("aquaman", "Aquaman");
      // Aquaman's agent exited: its shell runs on, and it holds its seat. Batman, Aquaman, Cyborg: the team is full.
      agentActivityStore.getState().apply({ nodeId: "aquaman", activity: "idle", since: 1, left: true });
      pty();
      // Its old process gone, its new one not started yet: Batman reports.
      await restart(batmanReports);
      // Batman's seat went to one new agent: with Aquaman and Cyborg, three at work.
      expect(created().map((m) => m.task)).toEqual(["API"]);
      expect(missionNow().queue?.map((t) => t.title)).toEqual(["Lint"]);
      expect(isRunning("aquaman")).toBe(true);
      expect(activeCount("chef", missionNow())).toBe(3);
    });
  }

  it("gives the queue the seat an agent's report frees while a stopped agent restarts by hand: the restarted one counts once", async () => {
    await team("hulk", "Hulk", queued("API"));
    // Hulk stopped after its sub-task: Batman and Cyborg at work, one seat free for it.
    terminalStatusStore.getState().set("hulk", { state: "exited", code: 0 });
    // Its new process "running" before its spawn returns: Batman reports meanwhile.
    pty(async () => {
      await batmanReports();
      return 1;
    });
    await restartByHand("hulk");
    expect(created().map((m) => m.task)).toEqual(["API"]);
    expect(activeCount("chef", missionNow())).toBe(3);
  });

  for (const [by, restart] of [
    ["relaunch", async (gap: () => Promise<void>) => {
      toolRestarts(gap);
      const failed = await fleetTool("chef", "relaunch", { agent: "Hulk" });
      expect(failed.content[0].text).toContain("Hulk could not start again: ");
      expect(failed.content[0].text).toContain("claude not found");
    }],
    ["its terminal's menu", (gap: () => Promise<void>) => restartByHand("hulk", gap)],
  ] as const) {
    it(`starts the task it held back once a restart by ${by} fails: the seat it was starting into is free again`, async () => {
      await team("hulk", "Hulk", queued("API"));
      terminalStatusStore.getState().set("hulk", { state: "exited", code: 0 });
      pty(() => {
        throw new Error("claude not found");
      });
      const stop = installRestartWatch();
      try {
        // A pump while it starts: Batman, Cyborg and Hulk on its way fill the team, the task waits.
        await restart(async () => {
          await pumpQueue("chef");
          expect(created()).toEqual([]);
        });
        expect(statusOf("hulk").state).toBe("error");
        await vi.waitFor(() => expect(created().map((m) => m.task)).toEqual(["API"]));
      } finally {
        stop();
      }
    });
  }

  it("starts no second agent on a task whose agent is restarting: it still holds it through its old process's exit (review 12 Nov)", async () => {
    // Seats to spare: only the duplicate guard keeps a second agent off "Login form".
    const login = { title: "Login form", brief: "b", agent: "Batman", budgetMin: 20 };
    await setup({ frameId: "f1", maxAgents: 4, plan: [login], members: [member("batman", "Batman", { task: "Login form" })], queue: [{ ...next, title: "Login form", brief: "b" }] });
    agentActivityStore.getState().apply({ nodeId: "batman", activity: "working", since: 1 });
    await pumpQueue("chef");
    expect(created()).toEqual([]);
    pty();
    // Its old process gone, its new one not started yet: the queue moves meanwhile.
    await restartByHand("batman", () => pumpQueue("chef"));
    expect(isRunning("batman")).toBe(true);
    expect(created()).toEqual([]);
    expect(missionNow().queue?.map((t) => t.title)).toEqual(["Login form"]);
  });

  it("lets the user restart stopped agents on a full team: the queue starts no one past Max agents, and the runner and the user hear it once (review 12 Nov)", async () => {
    // Batman and Cyborg at work, Max agents 2: full. Hulk and Flash stopped after their sub-task, holding no seat.
    await setup({
      frameId: "f1",
      maxAgents: 2,
      queue: queued("API"),
      members: [member("batman", "Batman"), member("hulk", "Hulk", { task: "Docs0" }), member("flash", "Flash", { task: "Lint0" }), member("cyborg", "Cyborg", { task: "Tests0" })],
    });
    for (const [id, name] of [["hulk", "Hulk"], ["flash", "Flash"]]) {
      await nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload: { ...session, role: undefined, name } });
      terminalStatusStore.getState().set(id, { state: "exited", code: 0 });
    }
    terminalStatusStore.getState().set("cyborg", { state: "running" });
    pty();
    const stop = installRestartWatch();
    try {
      // "Resume all": one after the other, each the user's.
      await restartByHand("hulk");
      await restartByHand("flash");
      expect([isRunning("hulk"), isRunning("flash")]).toEqual([true, true]);
      // Theirs to start: four at work now. The queue starts nobody until fewer than two are.
      expect(activeCount("chef", missionNow())).toBe(4);
      await pumpQueue("chef");
      expect(created()).toEqual([]);
      // Told once, by the restart that took the team past Max agents.
      const told = "The user started Hulk again while the team was full: 3 agents are at work, past Max active agents (2). The queue starts no new agent until fewer than 2 are at work; nothing to do meanwhile.";
      expect(vi.mocked(notify).mock.calls).toEqual([["chef", told]]);
      expect(vi.mocked(toast.info).mock.calls).toEqual([["3 agents at work, the limit is 2", { description: "No new one starts until fewer are" }]]);
    } finally {
      stop();
    }
  });

  describe("a member that exits or is closed frees its seat to the queue", () => {
    /** The user closes a terminal: its process stops, its node leaves the canvas, its status goes (`disposeTerminal`). */
    const closeByUser = (nodeId: string) => {
      nodesStore.getState().close(nodeId);
      terminalStatusStore.getState().remove(nodeId);
    };
    let stop: () => void;
    beforeEach(() => {
      stop = installCloseWatch();
    });
    afterEach(() => stop());

    it("starts the waiting task of a full team when one member's terminal is closed, once", async () => {
      await team("hulk", "Hulk", queued("API", "Docs"));
      terminalStatusStore.getState().set("hulk", { state: "running" });
      // Batman, Hulk and Cyborg are the three at work, Max agents 3: the queue waits.
      await pumpQueue("chef");
      expect(created()).toEqual([]);
      expect(activeCount("chef", missionNow())).toBe(3);
      closeByUser("hulk");
      await vi.waitFor(() => expect(created().map((m) => m.task)).toEqual(["API"]));
      // One seat, one task: "Docs" waits, nobody is started twice.
      await tick();
      expect(missionAddAgent).toHaveBeenCalledTimes(1);
      expect(missionNow().queue?.map((t) => t.title)).toEqual(["Docs"]);
      expect(activeCount("chef", missionNow())).toBe(3);
    });

    it("starts the waiting task when a member's agent exits, and nothing more when its terminal is closed after", async () => {
      await team("hulk", "Hulk", queued("API", "Docs"));
      terminalStatusStore.getState().set("hulk", { state: "running" });
      terminalStatusStore.getState().set("hulk", { state: "exited", code: 1 });
      await vi.waitFor(() => expect(created().map((m) => m.task)).toEqual(["API"]));
      closeByUser("hulk");
      await tick();
      expect(missionAddAgent).toHaveBeenCalledTimes(1);
      expect(missionNow().queue?.map((t) => t.title)).toEqual(["Docs"]);
    });

    it("starts nobody for a member that reported: its report freed its seat already, and its close frees none", async () => {
      await team("hulk", "Hulk", queued("API"));
      terminalStatusStore.getState().set("hulk", { state: "running" });
      updateMember("chef", "hulk", { report: done });
      closeByUser("hulk");
      await tick();
      expect(missionAddAgent).not.toHaveBeenCalled();
    });

    it("starts nobody when the mission's clean-up closes a member that never reported: the mission left en_cours before any terminal closed", async () => {
      await team("hulk", "Hulk", queued("API"));
      // Made for the mission (a linked agent is the user's, and a clean-up never closes it), idle, never reported.
      updateMember("chef", "hulk", { linked: false });
      terminalStatusStore.getState().set("hulk", { state: "running" });
      // The mission's state as each terminal is stopped; its stop ends its process, as the pty's exit does.
      const stateAtStop: string[] = [];
      vi.mocked(stopTerminal).mockImplementation((id: string) => {
        stateAtStop.push(missionNow().state);
        terminalStatusStore.getState().set(id, { state: "exited", code: 1 });
      });
      vi.mocked(missionCleanup).mockResolvedValue({ removed: ["auth-hulk", "auth"], kept: [] });
      // The board is finished (endMission), then the mission is cleaned up: Hulk, idle and never reported, is closed.
      endMission("chef", "Done.");
      expect(missionNow().state).toBe("terminee");
      const done = await cleanMission("chef");
      expect(done).toMatchObject({ removed: ["auth-hulk", "auth"], open: [] });
      expect(stopTerminal).toHaveBeenCalledWith("hulk");
      expect(stateAtStop.length).toBeGreaterThan(0);
      expect(stateAtStop.every((state) => state === "terminee")).toBe(true);
      // Its close, then its status gone (`disposeTerminal`): the close watch sees a finished mission and pumps nothing.
      terminalStatusStore.getState().remove("hulk");
      await tick();
      expect(missionAddAgent).not.toHaveBeenCalled();
      expect(addTerminal).not.toHaveBeenCalled();
      expect(missionNow().queue ?? []).toEqual([]);
      expect(missionNow().state).toBe("redaction");
    });

    it("starts nobody when its restart's old process exits: the member keeps its seat through the restart", async () => {
      await team("hulk", "Hulk", queued("API"));
      terminalStatusStore.getState().set("hulk", { state: "running" });
      pty();
      await restartByHand("hulk");
      await tick();
      expect(isRunning("hulk")).toBe(true);
      expect(missionAddAgent).not.toHaveBeenCalled();
      expect(created()).toEqual([]);
    });

    it("starts no extra agent while reassign hands a running member's task to a new agent: the predecessor's stop frees no seat for the queue", async () => {
      await team("hulk", "Hulk", queued("API"));
      // Batman, Hulk and Cyborg at work, Max agents 3: Batman's task goes to a new agent, which takes Batman's seat.
      expect(await reassignTask("chef", "batman", "nouveau")).toEqual({ name: expect.any(String) });
      // Batman's process ends and its terminal closes, as they do after a hand-over: nothing left to free.
      terminalStatusStore.getState().set("batman", { state: "exited", code: 0 });
      closeByUser("batman");
      await tick();
      // The one new agent is Batman's replacement: the queued task keeps waiting for a free seat.
      expect(missionAddAgent).toHaveBeenCalledTimes(1);
      expect(created().map((m) => m.task)).toEqual(["Login"]);
      expect(missionNow().queue?.map((t) => t.title)).toEqual(["API"]);
    });

    it("starts nothing once the mission ended: its members close and exit with no queue to move", async () => {
      await team("hulk", "Hulk", queued("API"));
      terminalStatusStore.getState().set("hulk", { state: "running" });
      endMission("chef", "done");
      for (const id of ["hulk", "cyborg", "batman"]) {
        terminalStatusStore.getState().set(id, { state: "exited", code: 0 });
        closeByUser(id);
      }
      await tick();
      expect(missionAddAgent).not.toHaveBeenCalled();
    });

    it("starts nothing when its Fleet is closed in the same tick: the mission is closing", async () => {
      await team("hulk", "Hulk", queued("API"));
      terminalStatusStore.getState().set("hulk", { state: "running" });
      closeByUser("hulk");
      setFleetClosed("chef", true);
      try {
        await tick();
        expect(missionAddAgent).not.toHaveBeenCalled();
        expect(created()).toEqual([]);
      } finally {
        setFleetClosed("chef", false);
      }
    });
  });
});

describe("a card the Fleet adds while its Manager runs the board", () => {
  it("lands in the to-do column, and the Manager's queue starts it under the Manager as soon as a seat is free, without the Fleet", async () => {
    await nodesStore.getState().create("b1", {
      workspaceId: "w1",
      kind: "kanban",
      payload: {
        columns: [
          { id: "todo", title: "To do", cardIds: [] },
          { id: "doing", title: "In progress", cardIds: [] },
          { id: "done", title: "Done", cardIds: [] },
        ],
        cards: {},
        orchestrator: { nodeId: "chef", columnId: "todo" },
      },
    });
    // Three tasks were planned: Batman works, the two others reported; one seat of two is free.
    const reported = { summary: "ok", status: "termine" as const, at: 1 };
    await setup({ frameId: undefined, manager: "m1", board: "b1", boardMade: true, maxAgents: 2, queue: [], members: [member("batman", "Batman"), member("aquaman", "Aquaman", { task: "API", report: reported, merged: true })] });
    const said = await fleetTool("chef", "add_tasks", { tasks: [{ titre: "Tests", consigne: "Write the tests", budget_min: 15 }] });
    expect(said.isError).toBeUndefined();
    await vi.waitFor(() => expect(created().map((m) => m.task)).toEqual(["Tests"]));
    const card = missionNow().plan?.find((task) => task.title === "Tests")?.card;
    const board = nodesStore.getState().nodes.b1.payload as { columns: { cardIds: string[] }[]; cards: Record<string, { title: string; agent?: string }> };
    expect(board.cards[card!]).toMatchObject({ title: "Tests" });
    // Its agent is one of the Manager's sub-agents, and the card follows it.
    expect(vi.mocked(addTerminal).mock.calls[0][1]).toMatchObject({ spawnedBy: "m1", task: "Tests" });
    await vi.waitFor(() => expect((nodesStore.getState().nodes.b1.payload as typeof board).columns[1].cardIds).toEqual([card]));
    // The Manager hears the card and the new agent; the Fleet, nothing.
    const to = (id: string) => vi.mocked(notify).mock.calls.filter(([target]) => target === id).map(([, line]) => line);
    expect(to("m1")).toEqual([
      'Chef added 1 card to the board: "Tests". They wait in the queue: a new agent takes each as a seat frees up.',
      expect.stringContaining('a new agent, takes "Tests". Still waiting: 0.'),
    ]);
    expect(to("chef")).toEqual([]);
  });
});

describe("a waiting task another agent is already at work on", () => {
  const reported = { summary: "ok", status: "termine" as const, at: 1 };
  /** Aquaman works on "Billing", its Kanban card c9, five minutes in; Batman is through. */
  const billing = (extra: Partial<Mission> = {}) =>
    setup({
      maxAgents: 2,
      plan: [
        { title: "Login", brief: "Fais le login", agent: "Batman", budgetMin: 20 },
        { title: "Billing", brief: "Add the billing page with its invoices table and its export", agent: "Aquaman", budgetMin: 20, card: "c9" },
      ],
      members: [member("batman", "Batman", { report: reported, merged: true }), member("aquaman", "Aquaman", { task: "Billing", sentAt: Date.now() - 5 * 60_000 })],
      queue: [],
      ...extra,
    });
  const aquamanWorks = () => agentActivityStore.setState({ activities: { aquaman: { activity: "working", since: 1 } } as never });
  const told = () => lines().filter((line) => line.includes("is already working on"));

  it("skips it, its card untouched, and tells the fleet once; the tasks behind it take the seat", async () => {
    await billing({ queue: [{ ...next, title: "Invoices", card: "c9" }, { title: "Search", brief: "Index the catalogue so that the search box answers in under fifty milliseconds", budgetMin: 30, card: "c10" }] });
    aquamanWorks();
    await pumpQueue("chef");
    await pumpQueue("chef");
    await afterReport("chef", "batman");
    // One seat of two was free: Search took it, Invoices stays in the queue, whole.
    expect(created().map((m) => m.task)).toEqual(["Search"]);
    expect(missionNow().queue).toEqual([{ ...next, title: "Invoices", card: "c9" }]);
    expect(missionNow().plan?.some((task) => task.title === "Invoices")).toBe(false);
    expect(told()).toEqual(['No new agent starts on "Invoices": Aquaman is already working on "Billing" (working, 5 of 20 min). It stays in the queue, its card untouched, and starts only once that agent is no longer on it. Message or read that agent instead.']);
  });

  it("starts it once that agent is no longer on it", async () => {
    await billing({ queue: [{ ...next, title: "Invoices", card: "c9" }] });
    aquamanWorks();
    await pumpQueue("chef");
    expect(created()).toEqual([]);
    // Aquaman reports: its seat is free and the card is no longer one an agent is on.
    nodesStore.getState().update("chef", { mission: { ...missionNow(), members: missionNow().members.map((m) => (m.nodeId === "aquaman" ? { ...m, report: reported, merged: true } : m)) } });
    await pumpQueue("chef");
    await vi.waitFor(() => expect(created().map((m) => m.task)).toEqual(["Invoices"]));
    expect(missionNow().queue).toEqual([]);
  });

  it("does not look at a different task of the same mission", async () => {
    await billing({ queue: [{ title: "Login page", brief: "Add the login page with its form and its error messages", budgetMin: 20, card: "c11" }] });
    aquamanWorks();
    await pumpQueue("chef");
    await vi.waitFor(() => expect(created().map((m) => m.task)).toEqual(["Login page"]));
    expect(told()).toEqual([]);
  });

  it("counts an agent between two turns, its report not given, and not one that stopped", async () => {
    await billing({ queue: [{ ...next, title: "Refunds", card: "c9" }] });
    // Idle: its turn ended, it still holds the task.
    agentActivityStore.setState({ activities: { aquaman: { activity: "idle", since: 1 } } as never });
    await pumpQueue("chef");
    expect(created()).toEqual([]);
    expect(told()).toEqual([expect.stringContaining('Aquaman is already working on "Billing" (between two turns, 5 of 20 min)')]);
    // Stopped: nobody is on it.
    terminalStatusStore.getState().set("aquaman", { state: "exited", code: 0 });
    await pumpQueue("chef");
    await vi.waitFor(() => expect(created().map((m) => m.task)).toEqual(["Refunds"]));
  });

  it("starts one agent for two tasks on one card in a single turn, the second skipped", async () => {
    await setup({ queue: [{ ...next, title: "Tests A", card: "c5" }, { ...next, title: "Tests B", card: "c5" }], members: [member("batman", "Batman", { report: done, merged: true })] });
    await pumpQueue("chef");
    await vi.waitFor(() => expect(created().map((m) => m.task)).toEqual(["Tests A"]));
    expect(missionNow().queue?.map((task) => task.title)).toEqual(["Tests B"]);
    expect(told()).toHaveLength(1);
    expect(told()[0]).toContain('"Tests A"');
  });

  it("next_task names who is on the waiting task, instead of saying nothing waits", async () => {
    await billing({ queue: [{ ...next, title: "Invoices", card: "c9" }] });
    aquamanWorks();
    const batman = missionNow().members[0];
    expect(await giveNext("chef", batman)).toEqual({
      refused: 'The next task, "Invoices", cannot start: Aquaman is already working on "Billing" (working, 5 of 20 min). It starts once that agent is no longer on it.',
    });
    expect(created()).toEqual([]);
    // The caller read it in the answer: the fleet is not told on top.
    expect(told()).toEqual([]);
  });
});

// 12 Nov, wt-be-upload-land: "003" and "010" were done and merged outside the queue; dummyPlane still listed both as
// waiting, so the mission could not be shown finished and the Fleet cleared the cards by hand.
describe("a waiting task whose card is Done", () => {
  const board = (doneCards: string[]) =>
    nodesStore.getState().create("k1", {
      workspaceId: "w1",
      kind: "kanban",
      payload: {
        columns: [
          { id: "todo", title: "To do", cardIds: ["c2"] },
          { id: "doing", title: "In progress", cardIds: [] },
          { id: "done", title: "Done", cardIds: doneCards },
        ],
        cards: { c1: { id: "c1", title: "API", notes: "", priority: "none" }, c2: { id: "c2", title: "Docs", notes: "", priority: "none" } },
        orchestrator: { nodeId: "chef", columnId: "todo" },
      },
    });

  it("leaves the queue, no agent takes it, and its runner is told", async () => {
    await setup({ queue: [{ ...next, card: "c1" }, { ...next, title: "Docs", card: "c2" }], members: [member("batman", "Batman", { report: done, merged: true })] });
    await board(["c1"]);
    await pumpQueue("chef");
    await vi.waitFor(() => expect(created().map((m) => m.task)).toEqual(["Docs"]));
    expect(missionNow().queue).toEqual([]);
    expect(lines()).toContain('"API" left the queue: its card is Done, so the work is over. Nothing to do.');
  });

  it("is dropped from the queue tool's list as well", async () => {
    await setup({ queue: [{ ...next, card: "c1" }], members: [member("batman", "Batman", { report: done, merged: true })] });
    await board(["c1"]);
    const queue = JSON.parse((await fleetTool("chef", "queue", {})).content[0].text);
    expect(queue.waiting).toEqual([]);
    expect(missionNow().queue).toEqual([]);
  });

  it("stays queued on a board with no Done column, whose last column may be the mission's to-do: that fallback is no end of work", async () => {
    await setup({ queue: [{ ...next, card: "c1" }], members: [member("batman", "Batman", { report: done, merged: true })], maxAgents: 1 });
    terminalStatusStore.getState().set("aquaman", { state: "running" });
    await nodesStore.getState().create("k1", {
      workspaceId: "w1",
      kind: "kanban",
      payload: {
        columns: [{ id: "todo", title: "Backlog", cardIds: ["c1"] }],
        cards: { c1: { id: "c1", title: "API", notes: "", priority: "none" } },
        orchestrator: { nodeId: "chef", columnId: "todo" },
      },
    });
    settleQueue("chef");
    expect(missionNow().queue).toEqual([{ ...next, card: "c1" }]);
  });

  it("stays queued when a task of the plan holds its card: the first of two tasks on one card is done, the second still to do", async () => {
    await setup({
      queue: [{ ...next, title: "Tests B", card: "c1" }],
      plan: [{ title: "Login", brief: "b", agent: "Batman", budgetMin: 20, card: "c1" }],
      members: [member("batman", "Batman", { report: done, merged: true })],
    });
    await board(["c1"]);
    settleQueue("chef");
    expect(missionNow().queue?.map((task) => task.title)).toEqual(["Tests B"]);
  });

  it("stays queued while its card is not Done", async () => {
    await setup({ queue: [{ ...next, card: "c2" }], maxAgents: 1, members: [member("batman", "Batman", { report: done, merged: true }), member("aquaman", "Aquaman", { task: "Docs" })] });
    terminalStatusStore.getState().set("aquaman", { state: "running" });
    await board([]);
    await pumpQueue("chef");
    expect(missionNow().queue).toEqual([{ ...next, card: "c2" }]);
  });
});

// A card waits in "Reported, not merged" after its agent's report: its merge takes it to Done, a conflict leaves it.
describe("the card of a merged branch", () => {
  const board = () =>
    nodesStore.getState().create("k1", {
      workspaceId: "w1",
      kind: "kanban",
      payload: {
        columns: [
          { id: "todo", title: "To do", cardIds: [] },
          { id: "reported", title: "Reported, not merged", cardIds: ["c1"] },
          { id: "done", title: "Done", cardIds: [] },
        ],
        cards: { c1: { id: "c1", title: "Login", notes: "", priority: "none", agent: "Batman" } },
        orchestrator: { nodeId: "chef", columnId: "todo" },
      },
    });
  const where = () => (nodesStore.getState().nodes.k1.payload as { columns: { id: string; cardIds: string[] }[] }).columns.find((c) => c.cardIds.includes("c1"))?.id;
  const reported = () => member("batman", "Batman", { report: done });
  const planned = [{ title: "Login", brief: "b", agent: "Batman", budgetMin: 20, card: "c1" }];

  it("goes to Done once the merge took the branch in", async () => {
    await setup({ plan: planned, members: [reported()], queue: [] });
    await board();
    await mergeMember("chef", "C:/w/auth", reported());
    await vi.waitFor(() => expect(where()).toBe("done"));
  });

  it("stays where it is on a conflict: the work is not in", async () => {
    await setup({ plan: planned, members: [reported()], queue: [] });
    await board();
    vi.mocked(missionMerge).mockResolvedValue({ merge: { kind: "conflict", files: ["a.ts"] }, uncommitted: false, head: "" });
    await mergeMember("chef", "C:/w/auth", reported());
    await tick();
    expect(where()).toBe("reported");
  });
});

// 12 Nov, wt-be-upload-land: Loki had done its work, its report never reached the record, and merge said ten times that
// no agent had reported "done". An agent that finished without reporting is recorded by its Manager, as its report would be.
describe("merge", () => {
  const worker = (extra: Partial<Member> = {}) => member("batman", "Batman", { sentAt: 1, ...extra });

  it("names who has not reported, and how each stands, when nothing is done", async () => {
    await setup({ members: [worker(), member("aquaman", "Aquaman", { task: "Docs", report: { summary: "stuck", status: "bloque", at: 5 } })], queue: [] });
    const said = (await fleetTool("chef", "fusionner", {})).content[0].text;
    expect(said).toContain('Nothing to merge: no agent has reported "done". Not done: Batman (idle), Aquaman (blocked).');
    expect(said).toContain("merge with agent set to its name");
  });

  it("records an idle agent's work as done, then merges it: its seat and card follow", async () => {
    await setup({ members: [worker()], queue: [] });
    const result = await fleetTool("chef", "fusionner", { agent: "Batman", summary: "3 commits on its branch, tests pass" });
    expect(result.isError).toBeUndefined();
    expect(result.content[0].text).toBe("Batman's work is recorded as done: its seat is free, its card follows.\nBranch dummyplane/auth:\nBatman: merged");
    expect(missionNow().members[0]).toMatchObject({ report: { status: "termine", summary: "3 commits on its branch, tests pass" }, merged: true });
    expect(missionMerge).toHaveBeenCalledWith("C:/w/auth", "C:/w/batman", "dummyplane/auth-batman", expect.stringContaining("3 commits on its branch"), undefined);
    expect(activeCount("chef", missionNow())).toBe(0);
  });

  it("takes a blocked agent's good work too, and says who recorded it when no summary is given", async () => {
    await setup({ members: [worker({ report: { summary: "Bloqué: review", status: "bloque", at: 5 } })], queue: [] });
    await fleetTool("chef", "fusionner", { agent: "Batman" });
    expect(missionNow().members[0].report).toMatchObject({ status: "termine", summary: expect.stringContaining("the agent finished its work without reporting") });
  });

  it("refuses an agent still at work, records nothing and merges nothing", async () => {
    await setup({ members: [worker()], queue: [] });
    agentActivityStore.setState({ activities: { batman: { activity: "working" } } as never });
    const result = await fleetTool("chef", "fusionner", { agent: "Batman" });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("Batman is at work");
    expect(missionNow().members[0].report).toBeUndefined();
    expect(missionMerge).not.toHaveBeenCalled();
  });

  it("refuses an agent that handed its sub-task over, and one that is not on the team", async () => {
    await setup({ members: [worker({ handedTo: "Aquaman" })], queue: [] });
    expect((await fleetTool("chef", "fusionner", { agent: "Batman" })).isError).toBe(true);
    expect((await fleetTool("chef", "fusionner", { agent: "Nobody" })).isError).toBe(true);
    expect(missionNow().members[0].report).toBeUndefined();
  });
});

describe("a queued task's agent preset", () => {
  const preset = (name: string, extra: Partial<AgentPreset> = {}): AgentPreset => ({
    id: `id-${name.toLowerCase()}`, name, agent: "claude", model: null, effort: null, permission: null, skills: [], plugins: [], mcpServers: [], subagents: [], carriedMcpServers: [], instructions: "", ...extra,
  });
  const FRONTEND = preset("Frontend", { model: "claude-sonnet-5-5", permission: "work" });
  const LEAN = preset("Lean");
  const planned = (p: AgentPreset) => ({ id: p.id, name: p.name });
  const extensions = { skillsOff: ["commit"], plugins: { "caveman@caveman": false } };
  const repoHas = (presets: AgentPreset[]) => agentPresetsStore.setState({ byProject: { p1: { presets, defaultId: null, subagentDefaultId: null } }, status: { p1: "ready" }, deleted: {}, version: 0 });
  const opened = () => vi.mocked(addTerminal).mock.calls[0][1];

  beforeEach(() => {
    workspacesStore.setState({ projectId: "p1", workspaces: [{ id: "w1", projectId: "p1", name: "A", position: 0, pantheon: null, kind: "canvas", folder: null }] });
    repoHas([FRONTEND, LEAN]);
  });

  it("starts its new agent from the preset, in place of the Fleet's Edit-panel offs", async () => {
    await setup({ queue: [{ ...next, preset: planned(FRONTEND) }] });
    nodesStore.getState().update("chef", { session: { ...session, extensions } });
    await afterReport("chef", "batman");
    expect(created()).toEqual([expect.objectContaining({ task: "API" })]);
    expect(opened()).toMatchObject({ presetId: FRONTEND.id });
    expect(opened()).not.toHaveProperty("extensions");
    expect(presetApplies(opened())).toBe(true);
  });

  it("runs the agent on the model the preset sets, over the level's, and the preset's permission by day", async () => {
    await setup({ router: true, queue: [{ ...next, level: "faible", preset: planned(FRONTEND) }] });
    await afterReport("chef", "batman");
    expect(opened().model).toBeUndefined();
    expect(effectiveLaunch(opened(), FRONTEND)).toMatchObject({ model: "claude-sonnet-5-5", permission: "work" });
    expect(created()[0].model).toBe("claude-sonnet-5-5");
  });

  it("runs the agent on its level's model when the preset sets none, under the mission's permission", async () => {
    await setup({ router: true, permission: "edits", queue: [{ ...next, level: "faible", preset: planned(LEAN) }] });
    await afterReport("chef", "batman");
    expect(opened().model).toBe("claude-haiku-5-5");
    expect(presetApplies(opened())).toBe(true);
    expect(effectiveLaunch(opened(), LEAN)).toEqual({ model: "claude-haiku-5-5", permission: "edits" });
  });

  it("starts without a preset deleted since the task was queued, with the Fleet's offs, and tells the Fleet", async () => {
    repoHas([LEAN]);
    await setup({ queue: [{ ...next, preset: planned(FRONTEND) }] });
    nodesStore.getState().update("chef", { session: { ...session, extensions } });
    await afterReport("chef", "batman");
    expect(opened()).not.toHaveProperty("presetId");
    expect(opened().extensions).toEqual(extensions);
    expect(lines()).toContain(presetGone(created()[0].name, "API", planned(FRONTEND)));
  });

  it("is named by add_tasks and read back by queue, then given to the agent that takes the task", async () => {
    await setup({ queue: [], members: [member("batman", "Batman", { report: done, merged: true })] });
    const added = await fleetTool("chef", "add_tasks", { tasks: [{ titre: "API", consigne: "Fais l'API", budget_min: 30, preset: " FRONTEND " }, { titre: "Docs", consigne: "Write them", budget_min: 10 }] });
    expect(added.isError).toBeUndefined();
    expect(missionNow().queue).toEqual([expect.objectContaining({ title: "API", preset: planned(FRONTEND) }), expect.not.objectContaining({ preset: expect.anything() })]);
    await afterReport("chef", "batman");
    expect(opened()).toMatchObject({ presetId: FRONTEND.id });
    // Its start may go on past the report's handling (a merge's own fill): the first agent made takes the preset's task.
    await vi.waitFor(() => expect(created()[0]).toMatchObject({ task: "API" }));
  });
});

describe("a role's cap in the queue (docs/design/fleets.md, \"Caps\")", () => {
  const JOURNEY = { name: "Journey", maxAtOnce: 1 };
  const PAIR = { name: "Journey", maxAtOnce: 2 };
  const AUDITOR = { name: "Auditor" };
  const reported = { summary: "ok", status: "termine" as const, at: 1 };
  const stuck = { summary: "Bloque", status: "bloque" as const, at: 60_000 };
  const walk = (title: string, role = JOURNEY): QueuedTask => ({ ...next, title, role });
  const plain = (title: string): QueuedTask => ({ ...next, title });
  /** Aquaman is at work on Walk0, a task of the Journey role; Max agents leaves the other seats free. */
  const walking = (extra: Partial<Mission> = {}) =>
    setup({
      maxAgents: 3,
      plan: [
        { title: "Login", brief: "Fais le login", agent: "Batman", budgetMin: 20 },
        { title: "Walk0", brief: "Walk it", agent: "Aquaman", budgetMin: 20, role: JOURNEY },
      ],
      members: [member("aquaman", "Aquaman", { task: "Walk0" })],
      queue: [],
      ...extra,
    });
  const aquamanReports = () =>
    nodesStore.getState().update("chef", { mission: { ...missionNow(), members: missionNow().members.map((m) => (m.nodeId === "aquaman" ? { ...m, report: reported, merged: true } : m)) } });
  const titles = () => missionNow().queue?.map((task) => task.title);

  it("holds a task whose role is at its cap while the other tasks take the free seats", async () => {
    await walking({ queue: [walk("Walk1"), plain("Plain"), { ...plain("Audit"), role: AUDITOR }] });
    await pumpQueue("chef");
    // Two seats were free: the held task is passed over, the role-less one and another role's start.
    expect(created().map((m) => m.task).sort()).toEqual(["Audit", "Plain"]);
    expect(titles()).toEqual(["Walk1"]);
    expect(missionAddAgent).toHaveBeenCalledTimes(2);
  });

  it("starts the held task once a member of its role reports", async () => {
    await walking({ queue: [walk("Walk1")] });
    await pumpQueue("chef");
    expect(created()).toEqual([]);
    expect(titles()).toEqual(["Walk1"]);
    aquamanReports();
    await pumpQueue("chef");
    await vi.waitFor(() => expect(created().map((m) => m.task)).toEqual(["Walk1"]));
    expect(titles()).toEqual([]);
    // The agent made for it holds the role's seat from then on: the task keeps its role.
    expect(missionNow().plan?.find((task) => task.title === "Walk1")?.role).toEqual(JOURNEY);
  });

  it("counts what it starts in the same pass: three tasks of a role capped at two start two, the third waits", async () => {
    await setup({ maxAgents: 4, members: [], plan: [{ title: "Login", brief: "Fais le login", agent: "nouveau", budgetMin: 20 }], queue: [walk("J1", PAIR), walk("J2", PAIR), walk("J3", PAIR), plain("Plain")] });
    await pumpQueue("chef");
    expect(created().map((m) => m.task).sort()).toEqual(["J1", "J2", "Plain"]);
    expect(titles()).toEqual(["J3"]);
  });

  it("counts a new agent on its way as holding a seat of its role: two pumps at once start one agent of a role capped at one", async () => {
    await setup({ maxAgents: 4, members: [], queue: [walk("J1"), walk("J2")] });
    await Promise.all([pumpQueue("chef"), pumpQueue("chef")]);
    expect(created().map((m) => m.task)).toEqual(["J1"]);
    expect(titles()).toEqual(["J2"]);
  });

  it("takes the seat a report frees for the next task that is not held, whatever its place in the queue", async () => {
    await walking({ maxAgents: 2, queue: [walk("Walk1"), plain("Plain")] });
    await pumpQueue("chef");
    expect(created().map((m) => m.task)).toEqual(["Plain"]);
    expect(titles()).toEqual(["Walk1"]);
  });

  it("is no rule for a task without a role or a role without a cap: the queue starts as it did", async () => {
    await walking({ queue: [{ ...plain("Audit1"), role: AUDITOR }, { ...plain("Audit2"), role: AUDITOR }, plain("Docs")] });
    await pumpQueue("chef");
    expect(created().map((m) => m.task)).toEqual(["Audit1", "Audit2"]);
    expect(titles()).toEqual(["Docs"]);
  });

  describe("next_task", () => {
    it("refuses when only tasks whose role is at its cap wait, naming the role, the cap and who holds it", async () => {
      await walking({ members: [member("batman", "Batman", { report: stuck }), member("aquaman", "Aquaman", { task: "Walk0" })], queue: [walk("Walk1")] });
      expect(await giveNext("chef", missionNow().members[0])).toEqual({
        refused: '"Walk1" waits: its role Journey is at its cap, 1 of 1 at once (Aquaman). It starts once one of them reports.',
      });
      expect(missionAddAgent).not.toHaveBeenCalled();
      expect(missionNow().members[0].abandoned).toBeUndefined();
      expect(titles()).toEqual(["Walk1"]);
    });

    it("gives the held task once the role is below its cap", async () => {
      await walking({ members: [member("batman", "Batman", { report: stuck }), member("aquaman", "Aquaman", { task: "Walk0" })], queue: [walk("Walk1")] });
      aquamanReports();
      const result = await giveNext("chef", missionNow().members[0]);
      expect(result).toEqual({ given: expect.stringContaining('takes "Walk1"') });
      expect(created().map((m) => m.task)).toEqual(["Walk1"]);
    });

    it("gives the next task that is not held, and refuses nothing for the role's cap", async () => {
      await walking({ members: [member("batman", "Batman", { report: stuck }), member("aquaman", "Aquaman", { task: "Walk0" })], queue: [walk("Walk1"), plain("Plain")] });
      expect(await giveNext("chef", missionNow().members[0])).toEqual({ given: expect.stringContaining('takes "Plain"') });
      expect(titles()).toEqual(["Walk1"]);
    });

    it("says what it said before for a queue that is empty: no task waits", async () => {
      await walking({ queue: [], members: [member("batman", "Batman", { report: stuck })] });
      expect(await giveNext("chef", missionNow().members[0])).toEqual({ refused: "No task waiting for Batman." });
    });
  });

  describe("the queue tool", () => {
    type Entry = { title: string; role?: string; held?: string };
    const waiting = async () => (JSON.parse((await fleetTool("chef", "queue", {})).content[0].text) as { waiting: Entry[] }).waiting;

    it("names a waiting task's role, and says what holds it while its role is at its cap", async () => {
      await walking({ queue: [walk("Walk1"), plain("Plain"), { ...plain("Audit"), role: AUDITOR }] });
      const [held, free, other] = await waiting();
      expect(held).toMatchObject({ title: "Walk1", role: "Journey", held: "its role Journey is at its cap: 1 of 1 at once (Aquaman); it starts once one of them reports" });
      expect(free).not.toHaveProperty("role");
      expect(free).not.toHaveProperty("held");
      expect(other).toMatchObject({ title: "Audit", role: "Auditor" });
      expect(other).not.toHaveProperty("held");
    });

    it("says nothing is held once the role is below its cap, the role still named", async () => {
      await walking({ queue: [walk("Walk1")] });
      aquamanReports();
      const [entry] = await waiting();
      expect(entry).toMatchObject({ title: "Walk1", role: "Journey" });
      expect(entry).not.toHaveProperty("held");
    });

    it("names an agent on its way with the others that hold the role's seats", async () => {
      await setup({ maxAgents: 4, members: [], queue: [walk("J1", PAIR), walk("J2", PAIR), walk("J3", PAIR)] });
      await pumpQueue("chef");
      const [entry] = await waiting();
      expect(entry).toMatchObject({ title: "J3", role: "Journey" });
      expect(entry.held).toMatch(/^its role Journey is at its cap: 2 of 2 at once \(.+, .+\); it starts once one of them reports$/);
    });

    it("leaves a Generic queue's entries as they were: no role, no held", async () => {
      await walking({ queue: [plain("Plain")] });
      const [entry] = await waiting();
      expect(entry).not.toHaveProperty("role");
      expect(entry).not.toHaveProperty("held");
    });
  });
});

describe("a typed mission's queued task (docs/design/fleets.md, \"How it applies\")", () => {
  const AUDITOR = { name: "Auditor", maxAtOnce: 2, shared: true as const };
  const AUDIT: FleetType = {
    id: "t-audit",
    name: "Design audit",
    description: "Audit a UI.",
    playbook: "",
    roles: [{ name: "Auditor", description: "Audits one screen.", presetId: null, level: null, maxAtOnce: 2, isolation: "shared" }],
    phases: [],
    switches: { ...GENERIC_SWITCHES },
    maxActive: null,
    reportsFolder: "docs/audits/{mission}",
    scratchFolder: "{tmp}/x/{mission}",
    templateId: null,
  };
  const SCRATCH = "C:/Temp/dummyplane/p1/x/auth";
  const REPORTS = "docs/audits/auth";
  const sentTo = (nodeId: string) => vi.mocked(ptySendText).mock.calls.filter(([id]) => id === nodeId).map(([, text]) => text);

  beforeEach(() => {
    workspacesStore.setState({ projectId: "p1", workspaces: [{ id: "w1", projectId: "p1", name: "A", position: 0, pantheon: null, kind: "canvas", folder: null }] });
    fleetTypesStore.setState({ byProject: { p1: { types: [AUDIT] } }, status: { p1: "ready" } });
  });

  /** A typed mission with a seat free and its folders resolved (the go-ahead did it), the queue as given. */
  async function typed(queue: QueuedTask[]) {
    await setup({ frameId: "f1", maxAgents: 2, members: [member("batman", "Batman")], folders: { reports: REPORTS, scratch: SCRATCH }, queue });
    nodesStore.getState().update("chef", { fleetTypeId: AUDIT.id });
  }

  it("makes its new agent with the scratch folder granted, and types it its role, the folders and the commit rule after its sub-task", async () => {
    await typed([{ ...next, role: AUDITOR }]);
    await pumpQueue("chef");
    expect(created().map((m) => m.task)).toEqual(["API"]);
    expect(vi.mocked(addTerminal).mock.calls[0][1].addDirs).toEqual([SCRATCH]);
    await vi.waitFor(() => expect(sentTo("n1")).toHaveLength(1));
    const [brief] = sentTo("n1");
    expect(brief).toContain(`Your role: Auditor (Audits one screen). Write your report under ${REPORTS}. Scratch folder, outside the repo and shared with the mission's agents: ${SCRATCH}`);
    // A shared role's agent writes and never commits: dummyPlane commits its group's worktree (`./groupCommit`).
    expect(brief).toContain("This worktree is shared with your role's agents of this phase: write your files but never commit, and tell any sub-agent you open here never to commit either; dummyPlane commits what you all wrote once the last of you reported.");
    expect(brief).not.toContain("This worktree is yours alone");
    expect(brief.indexOf("API —")).toBeLessThan(brief.indexOf("Your role: Auditor"));
  });

  it("tells a task with no role the folders and the rule, and no role", async () => {
    await typed([next]);
    await pumpQueue("chef");
    await vi.waitFor(() => expect(sentTo("n1")).toHaveLength(1));
    expect(sentTo("n1")[0]).toContain(`Commit your report under ${REPORTS}.`);
    expect(sentTo("n1")[0]).not.toContain("Your role:");
    expect(vi.mocked(addTerminal).mock.calls[0][1].addDirs).toEqual([SCRATCH]);
  });

  it("is told, by next_task, as a task the queue starts is", async () => {
    await setup({ maxAgents: 2, members: [member("batman", "Batman", { report: { summary: "Bloque", status: "bloque" as const, at: 60_000 } })], folders: { reports: REPORTS }, queue: [{ ...next, role: AUDITOR }] });
    nodesStore.getState().update("chef", { fleetTypeId: AUDIT.id });
    expect(await giveNext("chef", missionNow().members[0])).toEqual({ given: expect.stringContaining('takes "API"') });
    await vi.waitFor(() => expect(sentTo("n1")).toHaveLength(1));
    expect(sentTo("n1")[0]).toContain(`Your role: Auditor (Audits one screen). Write your report under ${REPORTS}.`);
    // No scratch folder in this mission's folders: none is granted nor told.
    expect(sentTo("n1")[0]).not.toContain("Scratch folder");
    expect(vi.mocked(addTerminal).mock.calls[0][1]).not.toHaveProperty("addDirs");
  });

  it("is a Generic mission's as before: no role, no folder, no grant", async () => {
    await setup({ frameId: "f1", maxAgents: 2, members: [member("batman", "Batman")], queue: [next] });
    await pumpQueue("chef");
    await vi.waitFor(() => expect(sentTo("n1")).toHaveLength(1));
    expect(sentTo("n1")[0]).not.toContain("Your role:");
    expect(sentTo("n1")[0]).not.toContain("Commit your report");
    expect(sentTo("n1")[0]).not.toContain("yours alone");
    expect(vi.mocked(addTerminal).mock.calls[0][1]).not.toHaveProperty("addDirs");
  });
});

describe("shared worktrees (docs/design/fleets.md, \"Shared worktrees (7b)\")", () => {
  const AUDITOR = { name: "Auditor", maxAtOnce: 2, shared: true as const };
  /** The worktree Aquaman made for the Auditor tasks of one phase; Cyborg joined it. */
  const GROUP = { branch: "dummyplane/auth-aquaman", worktree: "C:/w/aquaman" };
  const audit = (title: string, agent: string): SubTask => ({ title, brief: `Audit ${title}`, agent, budgetMin: 20, role: AUDITOR });
  const aquaman = (extra: Partial<Member> = {}) => member("aquaman", "Aquaman", { linked: false, task: "A1", shared: true, ...GROUP, ...extra });
  const cyborg = (extra: Partial<Member> = {}) => member("cyborg", "Cyborg", { linked: false, task: "A2", shared: true, ...GROUP, worktreeOf: "Aquaman", ...extra });
  const waiting = (title: string, extra: Partial<QueuedTask> = {}): QueuedTask => ({ ...next, title, ...extra });
  const startedOf = (title: string) => missionNow().members.find((m) => m.task === title);
  const sentTo = (nodeId: string) => vi.mocked(ptySendText).mock.calls.filter(([id]) => id === nodeId).map(([, text]) => text);
  const MESSAGE = expect.stringContaining("Auditor: shared worktree of Aquaman, Cyborg");
  const GROUP_LINE = "Auditor: dummyPlane committed the shared worktree of Aquaman, Cyborg (abc1234, 1 file). Auditor: merged into the mission's branch; its tasks count as merged.";

  /** A mission whose Auditor tasks A1 (Aquaman) and A2 (Cyborg) share a worktree, with the queue as given. */
  const team = (members: Member[], queue: QueuedTask[], extra: Partial<Mission> = {}) => setup({ maxAgents: 4, plan: [audit("A1", "Aquaman"), audit("A2", "Cyborg")], members, queue, ...extra });

  beforeEach(() => {
    vi.mocked(missionCommitShared).mockResolvedValue({ commit: "abc1234", files: ["docs/audits/auth/a.md"], left: [] });
    terminalStatusStore.getState().set("cyborg", { state: "running" });
  });

  describe("a queued task of a shared role", () => {
    it("starts in the open group's worktree: none is made, and it is the group's member", async () => {
      // Aquaman is at work, Cyborg reported: the group is open, one seat of the role's two free.
      await team([aquaman(), cyborg({ report: done })], [waiting("A3", { role: AUDITOR })]);
      await pumpQueue("chef");
      expect(missionAddAgent).not.toHaveBeenCalled();
      expect(startedOf("A3")).toMatchObject({ shared: true, branch: GROUP.branch, worktree: GROUP.worktree, worktreeOf: "Aquaman" });
      expect(missionNow().queue).toEqual([]);
      expect(vi.mocked(addTerminal).mock.calls[0][1]).toMatchObject({ cwd: GROUP.worktree });
      await vi.waitFor(() => expect(sentTo("n1")).toHaveLength(1));
      expect(sentTo("n1")[0]).toContain("write your files without committing them");
      // Nothing is committed while it works.
      expect(missionCommitShared).not.toHaveBeenCalled();
    });

    it("installs nothing in the group's worktree it joins: only Aquaman, who made it, was told to", async () => {
      workspacesStore.setState({ workspaces: [{ id: "w1", projectId: "p1", name: "A", position: 0, pantheon: null, kind: "canvas", folder: null }] });
      mockIPC((cmd, args) => (cmd === "studio_version" && (args as { path: string }).path === "pnpm-lock.yaml" ? "v1" : cmd === "notes_agent_list" ? [] : undefined));
      try {
        await team([aquaman(), cyborg({ report: done })], [waiting("A3", { role: AUDITOR })]);
        await pumpQueue("chef");
        await vi.waitFor(() => expect(sentTo("n1")).toHaveLength(1));
        const [joiner] = sentTo("n1");
        expect(joiner).toContain(
          "This worktree is not new: it is the shared one Aquaman made for your role and phase, and only Aquaman was told to install its dependencies. Install nothing in it yourself (two installs at once in one worktree can break it): if a dependency you need is missing, ask Aquaman with message_agent while it is at work, else say so in your report.",
        );
        expect(joiner).not.toContain("This worktree is new");
        expect(joiner).not.toContain("pnpm install");
      } finally {
        mockIPC(() => undefined);
        workspacesStore.setState({ workspaces: [] });
      }
    });

    it("tells the first agent of a new group what to install, once the group before was committed", async () => {
      workspacesStore.setState({ workspaces: [{ id: "w1", projectId: "p1", name: "A", position: 0, pantheon: null, kind: "canvas", folder: null }] });
      mockIPC((cmd, args) => (cmd === "studio_version" && (args as { path: string }).path === "pnpm-lock.yaml" ? "v1" : cmd === "notes_agent_list" ? [] : undefined));
      try {
        await team([aquaman({ report: done, merged: true }), cyborg({ report: done, merged: true })], [waiting("A4", { role: AUDITOR })], { groups: [{ branch: GROUP.branch, commit: "abc1234", merged: true }] });
        await pumpQueue("chef");
        const made = startedOf("A4")!;
        await vi.waitFor(() => expect(sentTo(made.nodeId)).toHaveLength(1));
        expect(sentTo(made.nodeId)[0]).toContain("This worktree is new: its dependencies are not installed yet. Install them first, as the project's lockfiles say: pnpm install --frozen-lockfile.");
        expect(sentTo(made.nodeId)[0]).not.toContain("This worktree is not new");
      } finally {
        mockIPC(() => undefined);
        workspacesStore.setState({ workspaces: [] });
      }
    });

    it("starts in a new worktree once the group was committed: its record names the branch", async () => {
      await team([aquaman({ report: done, merged: true }), cyborg({ report: done, merged: true })], [waiting("A3", { role: AUDITOR })], { groups: [{ branch: GROUP.branch, commit: "abc1234", merged: true }] });
      await pumpQueue("chef");
      expect(missionAddAgent).toHaveBeenCalledTimes(1);
      const made = startedOf("A3")!;
      // Still a shared role's task: the first of a new group.
      expect(made.shared).toBe(true);
      expect(made.branch).not.toBe(GROUP.branch);
      expect(made.worktree).not.toBe(GROUP.worktree);
      expect(made.worktreeOf).toBeUndefined();
      // A committed group's branch is never committed nor merged again.
      expect(missionCommitShared).not.toHaveBeenCalled();
      expect(missionMerge).not.toHaveBeenCalled();
      await vi.waitFor(() => expect(sentTo("n1")).toHaveLength(1));
    });
  });

  describe("a shared agent's report", () => {
    it("merges nothing while its teammate works; the last teammate's report commits the group once and merges it once", async () => {
      // Docs waits for A2: held while A2's group is not merged, so the queue is not empty and the report could try a merge.
      await team([aquaman(), cyborg()], [waiting("Docs", { waitsFor: ["A2"] })]);
      updateMember("chef", "aquaman", { report: done });
      await afterReport("chef", "aquaman");
      expect(missionMerge).not.toHaveBeenCalled();
      expect(missionCommitShared).not.toHaveBeenCalled();
      expect(missionNow().groups).toBeUndefined();
      expect(missionNow().members[0].merged).toBeUndefined();
      expect(missionAddAgent).not.toHaveBeenCalled();

      updateMember("chef", "cyborg", { report: { ...done, at: 700_000 } });
      await afterReport("chef", "cyborg");
      expect(missionCommitShared).toHaveBeenCalledExactlyOnceWith(GROUP.worktree, GROUP.branch, MESSAGE);
      expect(missionMerge).toHaveBeenCalledExactlyOnceWith("C:/w/auth", GROUP.worktree, GROUP.branch, MESSAGE);
      expect(vi.mocked(missionCommitShared).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(missionMerge).mock.invocationCallOrder[0]);
      expect(missionNow().groups).toEqual([{ branch: GROUP.branch, commit: "abc1234", merged: true }]);
      expect(missionNow().members.slice(0, 2).map((m) => [m.task, m.merged])).toEqual([["A1", true], ["A2", true]]);
      // Its runner hears it once, as one line.
      expect(lines().filter((line) => line === GROUP_LINE)).toHaveLength(1);
      // Docs, which waited for the group's merge, starts now: let its brief be typed.
      await vi.waitFor(() => expect(sentTo("n1")).toHaveLength(1));
    });

    it("holds a queued task that waits for a shared task until its group was merged, not at that task's report", async () => {
      await team([aquaman(), cyborg()], [waiting("Docs", { waitsFor: ["A1"] })]);
      // A1's agent reported, its teammate works: A1's work is not in the mission's branch.
      updateMember("chef", "aquaman", { report: done });
      await afterReport("chef", "aquaman");
      expect(missionAddAgent).not.toHaveBeenCalled();
      expect(missionNow().queue?.map((task) => task.title)).toEqual(["Docs"]);
      // The last one reported: the group is committed and merged, then Docs starts.
      updateMember("chef", "cyborg", { report: { ...done, at: 700_000 } });
      await afterReport("chef", "cyborg");
      expect(missionMerge).toHaveBeenCalledTimes(1);
      expect(missionAddAgent).toHaveBeenCalledTimes(1);
      expect(vi.mocked(missionMerge).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(missionAddAgent).mock.invocationCallOrder[0]);
      expect(missionNow().queue).toEqual([]);
      expect(startedOf("Docs")).toBeDefined();
      await vi.waitFor(() => expect(sentTo("n1")).toHaveLength(1));
    });

    it("is not held by a queued task of its own role and phase that waits for one of its tasks: the group commits, the task starts in a new worktree", async () => {
      // A3 waits for A1, which only the group's merge brings in: were it to hold the commit, neither would ever come.
      await team([aquaman({ report: done }), cyborg({ report: done })], [waiting("A3", { role: AUDITOR, waitsFor: ["A1"] })]);
      await afterReport("chef", "cyborg");
      expect(missionCommitShared).toHaveBeenCalledTimes(1);
      expect(missionMerge).toHaveBeenCalledTimes(1);
      expect(missionNow().groups).toEqual([{ branch: GROUP.branch, commit: "abc1234", merged: true }]);
      expect(missionAddAgent).toHaveBeenCalledTimes(1);
      expect(vi.mocked(missionCommitShared).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(missionAddAgent).mock.invocationCallOrder[0]);
      const made = startedOf("A3")!;
      expect(made.shared).toBe(true);
      expect(made.branch).not.toBe(GROUP.branch);
      expect(made.worktree).not.toBe(GROUP.worktree);
      expect(made.worktreeOf).toBeUndefined();
      await vi.waitFor(() => expect(sentTo("n1")).toHaveLength(1));
    });
  });

  describe("next_task", () => {
    it("does not merge a shared agent that reported done: it goes in with its group", async () => {
      await team([aquaman({ report: done }), cyborg()], [waiting("Docs")]);
      expect(await giveNext("chef", missionNow().members[0])).toEqual({ given: expect.stringContaining('takes "Docs"') });
      expect(missionMerge).not.toHaveBeenCalled();
      expect(missionCommitShared).not.toHaveBeenCalled();
      expect(missionNow().members[0].merged).toBeUndefined();
      expect(missionNow().groups).toBeUndefined();
      // Docs is a role-less task: it got a worktree of its own, never the group's.
      expect(missionAddAgent).toHaveBeenCalledTimes(1);
      expect(startedOf("Docs")?.worktree).not.toBe(GROUP.worktree);
      await vi.waitFor(() => expect(sentTo("n1")).toHaveLength(1));
    });
  });
});

describe("an agent its Manager took off its task (requeue_task, drop_task: A5.7)", () => {
  it("is no one at work: once the others reported, the idle line is told though it never reports", async () => {
    await setup({ startedAt: 5757, queue: [], members: [member("batman", "Batman", { report: done }), member("aquaman", "Aquaman", { task: "API", abandoned: true })] });
    await afterReport("chef", "batman");
    expect(lines()).toEqual([messages(agentMessages).lines.queueEmpty(false)]);
  });
});

describe("role lanes (docs/design/fleets.md, \"Role lanes and hand-off\")", () => {
  const L = () => messages(agentMessages).lines;
  /** Batman serves lane api: made for the mission, its "Login" done; the lane's next task waits. */
  async function laneSetup(mission: Partial<Mission> = {}, batman: Partial<Member> = {}) {
    await setup({
      manager: "m1",
      plan: [{ title: "Login", brief: "Fais le login", agent: "nouveau", budgetMin: 20, lane: "api" }],
      members: [member("batman", "Batman", { linked: false, lane: "api", report: done, ...batman })],
      queue: [{ ...next, lane: "api" }],
      ...mission,
    });
    await nodesStore.getState().create("m1", { workspaceId: "w1", kind: "terminal", payload: { ...session, role: "manager", name: "Boss" } });
    terminalStatusStore.getState().set("m1", { state: "running" });
  }
  const batman = () => missionNow().members.find((m) => m.nodeId === "batman")!;
  const typed = () => vi.mocked(ptySendText).mock.calls.filter(([id]) => id === "batman").map(([, text]) => text);

  it("gives a lane's agent the lane's next task once its last one is merged, in its own worktree brought up to the mission's branch", async () => {
    await laneSetup();
    await afterReport("chef", "batman");
    await vi.waitFor(() => expect(batman().task).toBe("API"));
    // No new agent: the lane's own takes it.
    expect(addTerminal).not.toHaveBeenCalled();
    expect(missionAddAgent).not.toHaveBeenCalled();
    expect(missionSyncAgent).toHaveBeenCalledWith("C:/w/auth", "C:/w/batman", "dummyplane/auth-batman", "c0ffee");
    expect(batman()).toMatchObject({ lane: "api", squashed: "beef0001cafe", done: ["Login"], report: undefined, merged: undefined });
    expect(batman().past?.map((p) => [p.task, p.merged])).toEqual([["Login", true]]);
    expect(missionNow().queue).toEqual([]);
    expect(missionNow().plan?.map((task) => [task.title, task.agent, task.lane])).toEqual([
      ["Login", "nouveau", "api"],
      ["API", "Batman", "api"],
    ]);
    expect(lines()).toContain(L().laneNext("Batman", "api", "API", 0));
    await vi.waitFor(() => expect(typed()).toHaveLength(1));
    expect(typed()[0]).toContain(L().laneSynced("beef0001"));
    expect(typed()[0]).toContain(L().laneOwn("api"));
    expect(typed()[0]).toContain("hand_off");
  });

  it("with Stop finished agents on (the default), its merge closes nothing: the lane's agent takes the task", async () => {
    subagentSettingsStore.setState({ stopFinished: true });
    await laneSetup();
    await afterReport("chef", "batman");
    await vi.waitFor(() => expect(batman().task).toBe("API"));
    expect(stopTerminal).not.toHaveBeenCalledWith("batman");
    expect(missionNow().members[0].cleanedUp).toBeUndefined();
    expect(addTerminal).not.toHaveBeenCalled();
  });

  it("leaves a worktree with work not in the mission's branch as it is, and tells its agent to merge that branch first", async () => {
    vi.mocked(missionSyncAgent).mockResolvedValueOnce({ kind: "kept", why: "unmerged" });
    await laneSetup();
    await afterReport("chef", "batman");
    await vi.waitFor(() => expect(typed()).toHaveLength(1));
    expect(batman().squashed).toBe("c0ffee");
    expect(typed()[0]).toContain(L().laneNotSynced("dummyplane/auth", "unmerged"));
  });

  it("holds a lane's task while its only agent is at work: no second agent for a lane one agent wide", async () => {
    await laneSetup({}, { report: undefined });
    await pumpQueue("chef");
    expect(addTerminal).not.toHaveBeenCalled();
    expect(missionNow().queue?.map((task) => task.title)).toEqual(["API"]);
  });

  it("opens a new agent of the lane for a task above the level its agent was started on: a reused agent keeps its model", async () => {
    await laneSetup({ router: true, queue: [{ ...next, lane: "api", level: "eleve" }] }, { level: "faible" });
    await afterReport("chef", "batman");
    await vi.waitFor(() => expect(created()).toHaveLength(2));
    expect(batman().task).toBe("Login");
    expect(missionSyncAgent).not.toHaveBeenCalled();
    expect(created()[1]).toMatchObject({ task: "API", lane: "api", level: "eleve" });
  });

  it("gives a task a teammate handed on to the lane, saying who handed it and why", async () => {
    await laneSetup({ queue: [{ ...next, lane: "api", handoffs: [{ from: "Robin", to: "api", why: "it is an endpoint", at: 1 }] }] });
    await afterReport("chef", "batman");
    await vi.waitFor(() => expect(typed()).toHaveLength(1));
    expect(typed()[0]).toContain(L().handedBrief("Robin", "it is an endpoint"));
  });

  it("on a typed fleet, gives a role's next task to the agent opened on that role's preset: one terminal for the role, not one per task", async () => {
    const KIT = { id: "id-auditor", name: "Auditor kit", agent: "claude", model: null, effort: null, permission: null, skills: [], plugins: [], mcpServers: [], subagents: [], carriedMcpServers: [], instructions: "" } as AgentPreset;
    workspacesStore.setState({ projectId: "p1", workspaces: [{ id: "w1", projectId: "p1", name: "A", position: 0, pantheon: null, kind: "canvas", folder: null }] });
    agentPresetsStore.setState({ byProject: { p1: { presets: [KIT], defaultId: null, subagentDefaultId: null } }, status: { p1: "ready" }, deleted: {}, version: 0 });
    // The terminal as the queue opens it, its payload kept: what the next task's preset is compared with.
    vi.mocked(addTerminal).mockImplementation(async (workspaceId, payload) => {
      const id = `typed${++made}`;
      await nodesStore.getState().create(id, { workspaceId, kind: "terminal", payload });
      terminalStatusStore.getState().set(id, { state: "running" });
      return id;
    });
    const audit = (title: string): QueuedTask => ({ ...next, title, level: "eleve", role: { name: "Auditor", maxAtOnce: 1 }, preset: { id: KIT.id, name: KIT.name } });
    await setup({ router: true, plan: [], members: [], queue: [audit("Audit login"), audit("Audit settings")] });
    await pumpQueue("chef");
    const auditor = () => missionNow().members[0];
    await vi.waitFor(() => expect(auditor()?.sentAt).toBeDefined());
    expect(auditor()).toMatchObject({ task: "Audit login", lane: "Auditor", level: "eleve" });
    expect(terminalOf(nodesStore.getState().nodes[auditor().nodeId])?.presetId).toBe(KIT.id);
    expect(missionNow().queue?.map((task) => task.title)).toEqual(["Audit settings"]);
    updateMember("chef", auditor().nodeId, { report: done });
    await afterReport("chef", auditor().nodeId);
    await vi.waitFor(() => expect(auditor().task).toBe("Audit settings"));
    expect(missionNow().members).toHaveLength(1);
    expect(addTerminal).toHaveBeenCalledTimes(1);
    expect(auditor().done).toEqual(["Audit login"]);
  });

  it("starts a task a teammate handed on though it reads like the teammate's own work, which would hold it as a duplicate", async () => {
    const brief = "Add the billing page with its invoices table and its export to a spreadsheet for the accountants";
    const robin = member("aquaman", "Aquaman", { linked: false, task: "Billing", lane: "ui" });
    const part: QueuedTask = { title: "Billing export", brief, budgetMin: 10, lane: "api" };
    const plan: SubTask[] = [{ title: "Billing", brief, agent: "nouveau", budgetMin: 20, lane: "ui" }];
    await setup({ plan, members: [robin], queue: [part] });
    agentActivityStore.setState({ activities: { aquaman: { activity: "working", since: 1 } } as never });
    await pumpQueue("chef");
    // Nobody handed it: the guard holds it.
    expect(addTerminal).not.toHaveBeenCalled();
    setMission("chef", { queue: [{ ...part, handoffs: [{ from: "Aquaman", to: "api", why: "an endpoint", at: 1 }] }] });
    await pumpQueue("chef");
    expect(addTerminal).toHaveBeenCalledTimes(1);
    expect(missionNow().queue).toEqual([]);
  });

  it("waits for the turn an agent handed its own task on in before its worktree moves, its seat counted once and no other task held back", async () => {
    vi.useFakeTimers();
    try {
      const handed = { abandoned: true, report: undefined, handedOff: { to: "ui", why: "a page", at: 1 } };
      await laneSetup({ maxAgents: 2, queue: [{ ...next, lane: "api" }, { title: "Search", brief: "Index the catalogue", budgetMin: 10 }] }, handed);
      agentActivityStore.setState({ activities: { batman: { activity: "working", since: 1 } } as never });
      const pumped = pumpQueue("chef");
      await vi.advanceTimersByTimeAsync(1100);
      expect(missionSyncAgent).not.toHaveBeenCalled();
      expect(activeCount("chef", missionNow())).toBe(2);
      // A queue moved meanwhile holds nothing back for it: Search took the other seat.
      expect(created().map((m) => m.task)).toContain("Search");
      agentActivityStore.getState().apply({ nodeId: "batman", activity: "idle", since: 2, left: true });
      await vi.advanceTimersByTimeAsync(1100);
      await pumped;
      expect(missionSyncAgent).toHaveBeenCalledTimes(1);
      expect(batman()).toMatchObject({ task: "API" });
      expect(batman().abandoned).toBeUndefined();
      expect(activeCount("chef", missionNow())).toBe(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("never moves the worktree of an agent still at work a minute on: it merges the mission's branch itself", async () => {
    vi.useFakeTimers();
    try {
      await laneSetup({}, { abandoned: true, report: undefined, handedOff: { to: "ui", why: "a page", at: 1 } });
      agentActivityStore.setState({ activities: { batman: { activity: "working", since: 1 } } as never });
      const pumped = pumpQueue("chef");
      await vi.advanceTimersByTimeAsync(61_000);
      await pumped;
      expect(missionSyncAgent).not.toHaveBeenCalled();
      expect(batman().task).toBe("API");
      await vi.advanceTimersByTimeAsync(100);
      expect(typed()[0]).toContain(L().laneNotSynced("dummyplane/auth", "working"));
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a lane's agent open while the mission may still need it, and lets it close once nothing does", async () => {
    await laneSetup({ queue: [] }, { merged: true, squashed: "c0ffee" });
    await nodesStore.getState().create("aquaman", { workspaceId: "w1", kind: "terminal", payload: { ...session, role: undefined, name: "Aquaman" } });
    const busy = member("aquaman", "Aquaman", { linked: false, task: "Page", lane: "ui" });
    setMission("chef", { members: [...missionNow().members, busy] });
    // Another agent at work may hand it a task.
    expect(laneNeeded(missionNow(), batman())).toBe(true);
    updateMember("chef", "aquaman", { report: done });
    expect(laneNeeded(missionNow(), batman())).toBe(false);
    // A task waiting in the queue, its lane's or any other's.
    setMission("chef", { queue: [{ ...next, lane: "ui" }] });
    expect(laneNeeded(missionNow(), batman())).toBe(true);
    // A solo agent is never kept for a lane.
    expect(laneNeeded(missionNow(), { ...batman(), lane: undefined })).toBe(false);
  });
});
