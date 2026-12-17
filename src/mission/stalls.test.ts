// @vitest-environment happy-dom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { toast } from "sonner";
import { messages } from "@/i18n";
import { agentMessages } from "@/mcp/messages";
import { recordNotification } from "@/notifications/capture";
import { alertStuck } from "@/shell/waitingAlert";
import { freshText } from "@/nodes/terminal/registry";
import { agentActivityStore } from "@/store/agentActivity";
import { LIMIT_SCREEN, LIMIT_SCREEN_NARROW, SPEND_LIMIT } from "@/usage/limit.fixture";
import { limitHeld, limitHold } from "@/usage/limit";
import { usageStore } from "@/usage/usageStore";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { terminalStatusStore } from "@/store/terminalStatus";
import { installMissionClock } from "./clock";
import { pumpQueue } from "./queue";
import { notify } from "./events";
import type { MissionFlow } from "./flow";
import type { Member, Mission } from "./mission";
import { phasesLeft } from "./phases";
import { HELD_MS, LOGIN_MS, MEMBER_IDLE_MS, RUNNER_IDLE_MS, UNHEARD_MS, checkStalls, closedByParent, forgetStalls, openWork, trackChildReport } from "./stalls";
import { setMission, updateMember } from "./store";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { warning: vi.fn(), dismiss: vi.fn() }) }));
vi.mock("./events", () => ({ notify: vi.fn() }));
vi.mock("@/agents/talkWires", () => ({ talk: vi.fn() }));
vi.mock("@/nodes/terminal/registry", () => ({ freshText: vi.fn(() => "") }));
vi.mock("@/notifications/capture", () => ({ recordNotification: vi.fn() }));
vi.mock("@/shell/waitingAlert", () => ({ alertStuck: vi.fn() }));
vi.mock("./queue", async (importOriginal) => ({ ...(await importOriginal<typeof import("./queue")>()), pumpQueue: vi.fn(() => Promise.resolve()) }));

const min = 60_000;
const member = (nodeId: string, name: string): Member => ({ nodeId, name, task: `${name}'s task`, budgetMin: 600, linked: false, branch: `b-${nodeId}`, worktree: "w", sentAt: 0 });
const act = (nodeId: string, activity: "idle" | "working" | "waiting", since: number, message?: string) =>
  agentActivityStore.getState().apply({ nodeId, activity, since, ...(message ? { message } : {}) });
const lines = () => vi.mocked(notify).mock.calls.map(([to, line]) => [to, line]);

beforeAll(async () => {
  mockIPC(() => undefined);
  for (const [id, name] of [["batman", "Batman"], ["aquaman", "Aquaman"], ["boss", "Boss"], ["parent", "Parent"]]) {
    await nodesStore.getState().create(id, {
      workspaceId: "w1",
      kind: "terminal",
      payload: { title: name, name, agent: "claude", cwd: "C:/w", shell: "default", command: "" },
    });
  }
  // The old way: the Fleet runs the mission itself. The other fleet has a Manager.
  await nodesStore.getState().create("chef", { workspaceId: "w1", kind: "fleet", payload: { name: "Chef", mission: { state: "en_cours", maxAgents: 4, members: [member("batman", "Batman")] } } });
  await nodesStore.getState().create("sitter", {
    workspaceId: "w1",
    kind: "fleet",
    payload: { name: "Sitter", mission: { state: "en_cours", maxAgents: 4, manager: "boss", members: [member("aquaman", "Aquaman")] } },
  });
});

beforeEach(() => {
  forgetStalls();
  vi.clearAllMocks();
  vi.mocked(freshText).mockReturnValue("");
  for (const id of ["batman", "aquaman", "boss", "chef", "sitter", "parent"]) terminalStatusStore.getState().set(id, { state: "running" });
  for (const id of ["batman", "aquaman", "boss", "chef", "sitter", "parent"]) {
    agentActivityStore.getState().remove(id);
    act(id, "working", 0);
  }
  setMission("chef", { members: [member("batman", "Batman")], queue: undefined });
  setMission("sitter", { members: [member("aquaman", "Aquaman")], queue: undefined });
});

describe("a team agent idle without having reported", () => {
  it("tells its runner once, with what to do, after the threshold and not before", () => {
    act("batman", "idle", 0);
    checkStalls(MEMBER_IDLE_MS - 1);
    expect(notify).not.toHaveBeenCalled();
    checkStalls(MEMBER_IDLE_MS);
    expect(lines()).toEqual([
      ["chef", expect.stringContaining("Batman (Batman's task) has been idle for 10 min without reporting, and no dialog waits for the user.")],
    ]);
    expect(lines()[0][1]).toContain("read_output");
    // The same stall is not told again, however long it lasts.
    checkStalls(MEMBER_IDLE_MS + 30 * min);
    checkStalls(MEMBER_IDLE_MS + 60 * min);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("tells a Manager's team agent's stall to the Manager, not to the Fleet", () => {
    act("aquaman", "idle", 0);
    checkStalls(MEMBER_IDLE_MS);
    expect(lines().map(([to]) => to)).toEqual(["boss"]);
  });

  it("tells again when the agent worked in between: a new stall", () => {
    act("batman", "idle", 0);
    checkStalls(MEMBER_IDLE_MS);
    act("batman", "working", MEMBER_IDLE_MS + 1000);
    checkStalls(MEMBER_IDLE_MS + 2000);
    act("batman", "idle", MEMBER_IDLE_MS + 3000);
    checkStalls(2 * MEMBER_IDLE_MS + 3000);
    expect(notify).toHaveBeenCalledTimes(2);
  });

  it("leaves alone an agent at work, one that reported, one waiting on its own sub-agents and one that is stopped", async () => {
    act("batman", "working", 0);
    checkStalls(5 * MEMBER_IDLE_MS);
    act("batman", "idle", 0);
    updateMember("chef", "batman", { report: { summary: "ok", status: "termine", at: 1 } });
    checkStalls(5 * MEMBER_IDLE_MS);
    updateMember("chef", "batman", { report: undefined });
    terminalStatusStore.getState().set("batman", { state: "stopped" });
    checkStalls(5 * MEMBER_IDLE_MS);
    terminalStatusStore.getState().set("batman", { state: "running" });
    await nodesStore.getState().create("kid", {
      workspaceId: "w1",
      kind: "terminal",
      payload: { title: "Kid", name: "Kid", agent: "claude", cwd: "C:/w", shell: "default", command: "", spawnedBy: "batman" },
    });
    terminalStatusStore.getState().set("kid", { state: "running" });
    checkStalls(5 * MEMBER_IDLE_MS);
    expect(notify).not.toHaveBeenCalled();
    // Its sub-agent reported: nothing keeps Batman's turn open now, and it is stalled.
    nodesStore.getState().update("kid", { lastReport: { status: "done", summary: "ok" } });
    checkStalls(5 * MEMBER_IDLE_MS);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("is checked by the clock itself, once however many looks", () => {
    vi.useFakeTimers();
    try {
      updateMember("chef", "batman", { sentAt: Date.now() });
      act("batman", "idle", Date.now());
      const stop = installMissionClock();
      vi.advanceTimersByTime(MEMBER_IDLE_MS + 5 * min);
      stop();
      expect(vi.mocked(notify).mock.calls.filter(([to]) => to === "chef").map(([, l]) => l)).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("a sub-agent outside any mission", () => {
  let born = 0;
  /** A fresh sub-agent of Parent, at work: a closed one stays closed, so each test has its own. */
  const spawn = async (spawnedBy = "parent") => {
    const id = `sub${++born}`;
    await nodesStore.getState().create(id, {
      workspaceId: "w1",
      kind: "terminal",
      payload: { title: "Luke", name: "Luke", agent: "claude", cwd: "C:/w", shell: "default", command: "", spawnedBy },
    });
    terminalStatusStore.getState().set(id, { state: "running" });
    act(id, "working", 0);
    return id;
  };
  afterEach(() => {
    for (let i = 1; i <= born; i++) nodesStore.getState().update(`sub${i}`, { lastReport: { status: "done", summary: "ok" } });
  });

  it("tells its parent once that it has been idle with no report, after the threshold and not before", async () => {
    const id = await spawn();
    act(id, "idle", 0);
    checkStalls(MEMBER_IDLE_MS - 1);
    expect(notify).not.toHaveBeenCalled();
    checkStalls(MEMBER_IDLE_MS);
    checkStalls(MEMBER_IDLE_MS + 60 * min);
    expect(lines()).toEqual([["parent", expect.stringContaining("Your sub-agent Luke has been idle for 10 min with no report.")]]);
    expect(lines()[0][1]).toContain("read_agent");
    expect(lines()[0][1]).toContain("message_agent");
    // A parent stopped for a while has heard it already.
    terminalStatusStore.getState().set("parent", { state: "stopped" });
    checkStalls(MEMBER_IDLE_MS + 61 * min);
    terminalStatusStore.getState().set("parent", { state: "running" });
    checkStalls(MEMBER_IDLE_MS + 62 * min);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("tells it once that it stopped, its process ended or its agent back to the shell", async () => {
    const exited = await spawn();
    const left = await spawn();
    checkStalls(1000);
    terminalStatusStore.getState().set(exited, { state: "exited", code: 1 });
    agentActivityStore.getState().apply({ nodeId: left, activity: "idle", since: 2000, left: true });
    checkStalls(3000);
    checkStalls(MEMBER_IDLE_MS * 3);
    const stopped = ["parent", expect.stringContaining("Your sub-agent Luke stopped with no report")];
    expect(lines()).toEqual([stopped, stopped]);
  });

  it("tells it once that it was closed, running or stopped before", async () => {
    const id = await spawn();
    checkStalls(1000);
    nodesStore.getState().close(id);
    terminalStatusStore.getState().remove(id);
    checkStalls(2000);
    checkStalls(3000);
    expect(lines()).toEqual([["parent", expect.stringContaining("Your sub-agent Luke was closed with no report")]]);
  });

  it("names the card it leaves in progress, stopped or closed: nobody is on it", async () => {
    const id = await spawn();
    const columns = [{ id: "doing", title: "In progress", cardIds: ["c1"] }, { id: "done", title: "Done", cardIds: [] }];
    await nodesStore.getState().create("board", { workspaceId: "w1", kind: "kanban", payload: { columns, cards: { c1: { id: "c1", title: "Login", notes: "", priority: "none", agent: "Luke" } } } });
    nodesStore.getState().update(id, { forCards: [{ board: "board", card: "c1" }] });
    checkStalls(1000);
    terminalStatusStore.getState().set(id, { state: "exited", code: 1 });
    checkStalls(2000);
    expect(lines()).toEqual([["parent", expect.stringMatching(/stopped with no report.* Its card "Login" still stands in In progress: give it to another agent with card, or move it\.$/)]]);
    // Moved meanwhile: nothing is left to say of it.
    nodesStore.getState().update("board", { columns: [{ ...columns[0], cardIds: [] }, { ...columns[1], cardIds: ["c1"] }] });
    nodesStore.getState().close(id);
    checkStalls(3000);
    expect(lines()[1][1]).not.toContain("Login");
  });

  it("says nothing of a sub-agent its own parent closes itself (close_agent), though it never reported", async () => {
    const id = await spawn();
    checkStalls(1000);
    terminalStatusStore.getState().set(id, { state: "stopped" });
    checkStalls(2000);
    // Its stop was told, as ever; the close its parent asked for is not.
    vi.mocked(notify).mockClear();
    closedByParent([id]);
    nodesStore.getState().close(id);
    terminalStatusStore.getState().remove(id);
    checkStalls(3000);
    checkStalls(4000);
    expect(notify).not.toHaveBeenCalled();
  });

  it("says nothing of one that reported: idle, stopped or closed", async () => {
    const id = await spawn();
    act(id, "idle", 0);
    checkStalls(1000);
    nodesStore.getState().update(id, { lastReport: { status: "done", summary: "ok" } });
    checkStalls(MEMBER_IDLE_MS);
    terminalStatusStore.getState().set(id, { state: "stopped" });
    checkStalls(MEMBER_IDLE_MS + 1000);
    nodesStore.getState().close(id);
    checkStalls(MEMBER_IDLE_MS + 2000);
    expect(notify).not.toHaveBeenCalled();
  });

  it("says nothing of what was stopped before the first look, nor to a parent that is stopped", async () => {
    const old = await spawn();
    terminalStatusStore.getState().set(old, { state: "stopped" });
    checkStalls(1000);
    const id = await spawn();
    checkStalls(2000);
    terminalStatusStore.getState().set("parent", { state: "stopped" });
    terminalStatusStore.getState().set(id, { state: "stopped" });
    checkStalls(MEMBER_IDLE_MS);
    expect(notify).not.toHaveBeenCalled();
  });

  it("leaves a mission's team agent to its mission, the mission over or not", async () => {
    const id = await spawn("boss");
    setMission("sitter", { members: [member(id, "Luke")] });
    checkStalls(1000);
    setMission("sitter", { state: "terminee" });
    terminalStatusStore.getState().set(id, { state: "stopped" });
    checkStalls(2000);
    setMission("sitter", { state: "en_cours" });
    expect(notify).not.toHaveBeenCalled();
  });

  it("is watched by the clock with no mission running", async () => {
    vi.useFakeTimers();
    setMission("chef", { state: "terminee" });
    setMission("sitter", { state: "terminee" });
    try {
      const id = await spawn();
      act(id, "idle", Date.now());
      const stop = installMissionClock();
      vi.advanceTimersByTime(MEMBER_IDLE_MS + 5 * min);
      stop();
      expect(lines()).toEqual([["parent", expect.stringContaining("idle for 10 min")]]);
    } finally {
      vi.useRealTimers();
      setMission("chef", { state: "en_cours" });
      setMission("sitter", { state: "en_cours" });
    }
  });
});

describe("an agent held by a dialog or an expired login", () => {
  it("tells the runner and the user once, when a dialog has waited long, and names the dialog", () => {
    act("batman", "waiting", 0, "Claude needs your permission to use Bash");
    checkStalls(HELD_MS - 1);
    expect(notify).not.toHaveBeenCalled();
    checkStalls(HELD_MS);
    checkStalls(HELD_MS + 5 * min);
    expect(lines()).toEqual([["chef", expect.stringContaining("Batman has waited for the user for 10 min")]]);
    expect(lines()[0][1]).toContain("need_user");
    expect(toast).toHaveBeenCalledTimes(1);
    expect(recordNotification).toHaveBeenCalledWith(expect.objectContaining({ type: "question", kind: "warning", context: { nodeId: "batman", workspaceId: "w1" } }));
  });

  it("keeps the user's toast until the agent no longer waits, in the agent's own words, with Show", () => {
    workspacesStore.setState({ workspaces: [{ id: "w1", projectId: "p1", name: "Main", position: 0, pantheon: null, kind: "canvas", folder: null }] });
    act("batman", "waiting", 0, "Claude needs your permission to use Bash");
    checkStalls(HELD_MS);
    const [title, options] = vi.mocked(toast).mock.calls[0];
    // Since when, not for how long: it stands for as long as the wait does.
    expect(title).toMatch(/^Batman · Waiting since /);
    expect(options).toMatchObject({ description: "Claude needs your permission to use Bash", duration: Infinity, closeButton: true, action: { label: "Show" } });
    // Another agent's news does not end it: its own wait does.
    vi.mocked(toast.dismiss).mockClear();
    act("aquaman", "idle", HELD_MS);
    expect(toast.dismiss).not.toHaveBeenCalledWith(options!.id);
    act("batman", "working", HELD_MS + 1);
    expect(toast.dismiss).toHaveBeenCalledWith(options!.id);
  });

  it("never sends the question to the system's notification, which can show on the lock screen", async () => {
    act("batman", "waiting", 0, "Claude needs your permission to use Bash");
    checkStalls(HELD_MS);
    await vi.waitFor(() => expect(alertStuck).toHaveBeenCalledWith("batman", expect.stringMatching(/^Batman · Waiting since /), "Has a question for you"));
  });

  it("tells an idle agent whose screen says its login expired, long before an ordinary stall", () => {
    act("batman", "idle", 0);
    vi.mocked(freshText).mockReturnValue("> work\n  Login expired · Please run /login");
    checkStalls(LOGIN_MS - 1);
    expect(notify).not.toHaveBeenCalled();
    checkStalls(LOGIN_MS);
    checkStalls(LOGIN_MS + 30 * min);
    expect(lines()).toEqual([["chef", expect.stringContaining("Batman has been held for 3 min by an expired login")]]);
    expect(toast).toHaveBeenCalledTimes(1);
    expect(vi.mocked(recordNotification).mock.calls[0][0].description).toContain("run /login");
  });

  it("tells the user, and the Fleet, that a Manager's login expired", () => {
    act("boss", "idle", 0);
    vi.mocked(freshText).mockImplementation((id) => (id === "boss" ? "Login expired · Please run /login" : ""));
    checkStalls(LOGIN_MS);
    expect(lines()).toEqual([["sitter", expect.stringContaining("Boss (the Manager) has been held for 3 min by an expired login")]]);
    expect(toast).toHaveBeenCalledTimes(1);
  });
});

describe("a runner idle while its mission has open work", () => {
  it("tells a Fleet that runs the mission itself, once, until the work changes", () => {
    updateMember("chef", "batman", { report: { summary: "ok", status: "termine", at: 1 } });
    act("chef", "idle", 0);
    checkStalls(RUNNER_IDLE_MS - 1);
    expect(notify).not.toHaveBeenCalled();
    checkStalls(RUNNER_IDLE_MS);
    expect(lines()).toEqual([["chef", "You have been idle for 5 min while the mission has open work: done, not merged: Batman. Look at team, then act on it: merge, write, reassign or finish."]]);
    // The notice made it work; it idles again with the same left: not told twice.
    act("chef", "working", RUNNER_IDLE_MS + 1000);
    checkStalls(RUNNER_IDLE_MS + 2000);
    act("chef", "idle", RUNNER_IDLE_MS + 3000);
    checkStalls(3 * RUNNER_IDLE_MS);
    expect(notify).toHaveBeenCalledTimes(1);
    // New work left (a second agent blocked): told again.
    setMission("chef", { members: [member("batman", "Batman"), { ...member("aquaman", "Aquaman"), report: { summary: "?", status: "bloque", at: 2 } }] });
    updateMember("chef", "batman", { report: { summary: "ok", status: "termine", at: 1 } });
    checkStalls(4 * RUNNER_IDLE_MS);
    expect(notify).toHaveBeenCalledTimes(2);
    expect(lines()[1][1]).toContain("blocked or failed, waiting for a decision: Aquaman");
  });

  it("tells the Fleet when its Manager is the one idle", () => {
    updateMember("sitter", "aquaman", { report: { summary: "ok", status: "termine", at: 1 } });
    act("boss", "idle", 0);
    checkStalls(RUNNER_IDLE_MS);
    expect(lines()).toEqual([["sitter", expect.stringContaining("Boss (the Manager) has been idle for 5 min while the mission has open work: done, not merged: Aquaman.")]]);
    expect(lines()[0][1]).toContain("message_manager");
  });

  it("lets a Manager rest while a teammate works, though a report waits to be merged; not once nobody works, nor with a task queued", () => {
    updateMember("sitter", "aquaman", { report: { summary: "ok", status: "termine", at: 1 } });
    setMission("sitter", { members: [{ ...member("aquaman", "Aquaman"), report: { summary: "ok", status: "termine", at: 1 } }, member("robin", "Robin")] });
    act("boss", "idle", 0);
    // Aquaman done, Robin at work: the Manager is where it should be.
    checkStalls(10 * RUNNER_IDLE_MS);
    expect(notify).not.toHaveBeenCalled();
    // A task waits in the queue behind the merge: it is the Manager's to move.
    setMission("sitter", { queue: [{ title: "Next", brief: "b", budgetMin: 10 }] });
    checkStalls(10 * RUNNER_IDLE_MS);
    expect(lines()).toEqual([["sitter", expect.stringContaining("done, not merged: Aquaman")]]);
    // Nobody left at work, the queue empty: it is its to merge too.
    vi.mocked(notify).mockClear();
    forgetStalls();
    setMission("sitter", { queue: undefined, members: [{ ...member("aquaman", "Aquaman"), report: { summary: "ok", status: "termine", at: 1 } }, { ...member("robin", "Robin"), report: { summary: "ok", status: "termine", at: 2 } }] });
    checkStalls(10 * RUNNER_IDLE_MS);
    expect(lines()).toEqual([["sitter", expect.stringContaining("done, not merged: Aquaman, Robin")]]);
  });

  it("says nothing while the team's own work is under way, or the runner works", () => {
    act("chef", "idle", 0);
    // Batman is at work: nothing for the runner to act on.
    checkStalls(10 * RUNNER_IDLE_MS);
    expect(notify).not.toHaveBeenCalled();
    updateMember("chef", "batman", { report: { summary: "ok", status: "termine", at: 1 }, merged: true });
    // Everyone reported and merged, the mission still open: the finish is left.
    checkStalls(10 * RUNNER_IDLE_MS);
    expect(lines()[0][1]).toContain("every agent reported and the queue is empty, the mission is not finished");
    vi.mocked(notify).mockClear();
    forgetStalls();
    act("chef", "working", 0);
    checkStalls(10 * RUNNER_IDLE_MS);
    expect(notify).not.toHaveBeenCalled();
  });
});

describe("a runner idle while a shared worktree's agents report", () => {
  const AUDITOR = { name: "Auditor", shared: true as const };
  const task = (title: string) => ({ title, brief: `Do ${title}`, budgetMin: 10, agent: "nouveau", role: AUDITOR });
  const ready = { summary: "ok", status: "termine" as const, at: 1 };
  /** Batman and Aquaman audit in one worktree, on one branch: their group is committed and merged as one. */
  const sharing = (batman: Partial<Member>, aquaman: Partial<Member>): Member[] => [
    { ...member("batman", "Batman"), shared: true, branch: "b-shared", ...batman },
    { ...member("aquaman", "Aquaman"), shared: true, branch: "b-shared", ...aquaman },
  ];
  const next = { title: "Next", brief: "b", budgetMin: 10 };
  afterEach(() => setMission("chef", { plan: undefined, groups: undefined }));

  it("lets it rest while a teammate of the group works, though a report waits and a task is queued: no merge is due for it", () => {
    setMission("chef", { plan: [task("Batman's task"), task("Aquaman's task")], members: sharing({ report: ready }, {}), queue: [next] });
    act("chef", "idle", 0);
    checkStalls(10 * RUNNER_IDLE_MS);
    expect(notify).not.toHaveBeenCalled();
    // An agent on its own worktree in the same state is the runner's to merge: the queued task waits behind it.
    setMission("chef", { members: [{ ...member("batman", "Batman"), report: ready }, member("aquaman", "Aquaman")], queue: [next] });
    checkStalls(10 * RUNNER_IDLE_MS);
    expect(lines()).toEqual([["chef", expect.stringContaining("done, not merged: Batman")]]);
  });

  it("tells it once every agent of the group reported and its commit is recorded but not merged", () => {
    setMission("chef", { plan: [task("Batman's task"), task("Aquaman's task")], members: sharing({ report: ready }, { report: ready }), groups: [{ branch: "b-shared", commit: "abc1234" }] });
    act("chef", "idle", 0);
    checkStalls(RUNNER_IDLE_MS);
    expect(lines()).toEqual([["chef", expect.stringContaining("done, not merged: Batman, Aquaman")]]);
  });

  it("lists no agent of a group that was merged: only the mission's finish is left", () => {
    setMission("chef", { plan: [task("Batman's task"), task("Aquaman's task")], members: sharing({ report: ready }, { report: ready }), groups: [{ branch: "b-shared", commit: "abc1234", merged: true }] });
    act("chef", "idle", 0);
    checkStalls(RUNNER_IDLE_MS);
    expect(lines()).toHaveLength(1);
    expect(lines()[0][1]).not.toContain("not merged");
    expect(lines()[0][1]).toContain("every agent reported and the queue is empty, the mission is not finished");
  });
});

describe("a report typed into a parent that never took it up", () => {
  const typedAt = 1000;
  afterEach(() => forgetStalls());

  it("is typed again once, after the wait, while the parent stays idle", () => {
    act("parent", "idle", 0);
    trackChildReport("parent", "Kid", "done", "T6 done", typedAt);
    checkStalls(typedAt + UNHEARD_MS - 1);
    expect(notify).not.toHaveBeenCalled();
    checkStalls(typedAt + UNHEARD_MS);
    checkStalls(typedAt + 2 * UNHEARD_MS);
    expect(lines()).toEqual([["parent", "Reminder, the line below went unanswered: Kid reported (done): T6 done"]]);
  });

  it("is let go when the parent works on it", () => {
    act("parent", "idle", 0);
    trackChildReport("parent", "Kid", "done", "T6 done", typedAt);
    act("parent", "working", typedAt + 800);
    checkStalls(typedAt + 5 * UNHEARD_MS);
    expect(notify).not.toHaveBeenCalled();
  });

  it("is let go when the parent took it up and was idle again at the next look: it moved, however briefly", () => {
    act("parent", "idle", 0);
    trackChildReport("parent", "Kid", "done", "T6 done", typedAt);
    // Its turn on the report was over in seconds.
    act("parent", "working", typedAt + 300);
    act("parent", "idle", typedAt + 2000);
    checkStalls(typedAt + 5 * UNHEARD_MS);
    expect(notify).not.toHaveBeenCalled();
  });
});

describe("the open work of a mission with phases", () => {
  const phases = [
    { title: "Explore", gate: "", roles: [] },
    { title: "Build", gate: "Build it?", roles: [] },
  ];
  const flow = (extra: Partial<MissionFlow> = {}): MissionFlow => ({ phases, approval: "phase", opened: ["Explore"], planned: ["Explore"], ...extra });
  const through = (nodeId: string, task: string): Member => ({ ...member(nodeId, nodeId), task, report: { summary: "ok", status: "termine", at: 1 }, merged: true });
  /** Every agent reported and merged, the queue empty: where a mission with no phase is finished. */
  const done = (extra: Partial<Mission> = {}): Mission => ({ state: "en_cours", maxAgents: 4, members: [through("Thor", "Scout it")], flow: flow(), ...extra });
  const l = () => messages(agentMessages).lines;

  it("is as it was on Generic: the finish when all is reported and merged, the work left otherwise", () => {
    const generic = done({ flow: undefined });
    expect(openWork(generic)).toEqual([l().openFinish]);
    const unmerged = { ...generic, members: [{ ...through("Thor", "Scout it"), merged: false }] };
    expect(openWork(unmerged)).toEqual([l().openUnmerged("Thor")]);
  });

  it("never says to finish while a phase waits at its gate", () => {
    const m = done();
    expect(phasesLeft(m)).toMatchObject({ phase: "Build", why: "gate" });
    expect(openWork(m)).toEqual([]);
    expect(openWork(m)).not.toContain(l().openFinish);
    // The same team without the flow is through.
    expect(openWork({ ...m, flow: undefined })).toEqual([l().openFinish]);
  });

  it("never says to finish while a phase is still to come: everyone reported and merged, a task of the phase held by nobody", () => {
    const plan = [
      { title: "Scout it", brief: "b", budgetMin: 10, agent: "nouveau", phase: "Explore" },
      { title: "Scout more", brief: "b", budgetMin: 10, agent: "nouveau", phase: "Explore" },
    ];
    const before = done({ plan });
    expect(phasesLeft(before)).toEqual({ phase: "Build", why: "before", after: "Explore" });
    expect(openWork(before)).toEqual([]);
    // The same team and queue on Generic: nothing more to wait for, the finish.
    expect(openWork({ ...before, flow: undefined })).toEqual([l().openFinish]);
  });

  it("never says to finish while a whole plan's next phase is about to open", () => {
    const opening = done({ flow: flow({ approval: "whole", opened: ["Explore"], planned: ["Explore", "Build"] }) });
    expect(phasesLeft(opening)).toMatchObject({ why: "open" });
    expect(openWork(opening)).toEqual([]);
    expect(openWork({ ...opening, flow: undefined })).toEqual([l().openFinish]);
  });

  it("says nothing of a phase to plan: the Fleet was told to plan it, the Manager is not to be woken for it", () => {
    const m = done({ flow: flow({ opened: ["Explore", "Build"], planned: ["Explore"] }), members: [through("Thor", "Scout it"), through("Loki", "Make")] });
    expect(phasesLeft(m)).toEqual({ phase: "Build", why: "plan" });
    expect(openWork(m)).toEqual([]);
    expect(openWork({ ...m, flow: undefined })).toEqual([l().openFinish]);
  });

  it("lists the work left rather than the phase to plan, when a report waits to be merged or decided", () => {
    const unmerged = done({ flow: flow({ opened: ["Explore", "Build"], planned: ["Explore"] }), members: [{ ...through("Thor", "Scout it"), merged: false }] });
    expect(openWork(unmerged)).toEqual([l().openUnmerged("Thor")]);
    const blocked = done({ flow: flow({ opened: ["Explore", "Build"], planned: ["Explore"] }), members: [{ ...through("Thor", "Scout it"), report: { summary: "?", status: "bloque", at: 1 }, merged: undefined }] });
    expect(openWork(blocked)).toEqual([l().openUndecided("Thor")]);
    // The same work is listed at a gate, with no phase named.
    expect(openWork(done({ members: [{ ...through("Thor", "Scout it"), merged: false }] }))).toEqual([l().openUnmerged("Thor")]);
  });

  it("says the finish again for the same mission once its last phase is open, planned and all is merged", () => {
    const m = done({ flow: flow({ opened: ["Explore", "Build"], planned: ["Explore", "Build"] }), members: [through("Thor", "Scout it"), through("Loki", "Make")] });
    expect(phasesLeft(m)).toBeNull();
    expect(openWork(m)).toEqual([l().openFinish]);
  });

  it("says the finish for a type without phases, whatever its other switches", () => {
    const m = done({ flow: { phases: [], approval: "whole", targets: true, opened: [], planned: [] } });
    expect(openWork(m)).toEqual([l().openFinish]);
  });

  it("is held back by the queue as before: a task waiting for a new agent is no finish", () => {
    const m = done({ flow: flow({ opened: ["Explore", "Build"], planned: ["Explore", "Build"] }), members: [through("Thor", "Scout it")], queue: [{ title: "Make", brief: "b", budgetMin: 10, phase: "Build" }] });
    expect(phasesLeft(m)).toBeNull();
    expect(openWork(m)).toEqual([]);
  });
});

describe("an agent that hit its usage limit", () => {
  // 19 Nov 07:44 IST, a 5-hour limit that resets at 10:20am IST: the hit and the reset of the real session.
  const hit = Date.parse("2026-11-19T02:14:05.361Z");
  const reset = 1795063800_000;
  const AFTER = reset + 2 * min;
  const screens = (map: Record<string, string>) => vi.mocked(freshText).mockImplementation((id) => map[id] ?? "");
  const limitLine = (to: string) => lines().filter(([target]) => target === to).map(([, line]) => line as string);
  let born = 0;
  const spawn = async (spawnedBy = "parent") => {
    const id = `lim${++born}`;
    await nodesStore.getState().create(id, {
      workspaceId: "w1",
      kind: "terminal",
      payload: { title: "Luke", name: "Luke", agent: "claude", cwd: "C:/w", shell: "default", command: "", spawnedBy },
    });
    terminalStatusStore.getState().set(id, { state: "running" });
    act(id, "working", 0);
    return id;
  };
  afterEach(() => {
    for (let i = 1; i <= born; i++) nodesStore.getState().update(`lim${i}`, { lastReport: { status: "done", summary: "ok" } });
  });

  it("tells its runner one line, the user once, and holds the queues; its idleness is no stall meanwhile", () => {
    act("batman", "idle", hit);
    screens({ batman: LIMIT_SCREEN });
    checkStalls(hit + 15_000);
    checkStalls(hit + 30_000);
    checkStalls(hit + 10 * min);
    checkStalls(hit + 60 * min);
    expect(lines()).toEqual([["chef", expect.stringContaining("Batman stopped at the usage limit (the 5-hour limit). It resets at 10:20am (Asia/Kolkata)")]]);
    expect(toast).toHaveBeenCalledTimes(1);
    expect(toast).toHaveBeenCalledWith("Usage limit reached · resets 10:20am (Asia/Kolkata)", expect.objectContaining({ description: "Batman stopped. Missions resume then", duration: Infinity, closeButton: true }));
    expect(recordNotification).toHaveBeenCalledTimes(1);
    expect(limitHold()).toEqual({ until: reset, resets: "10:20am (Asia/Kolkata)" });
  });

  it("is told by a Manager's team agent to the Manager and the Fleet, once the user", () => {
    act("aquaman", "idle", hit);
    screens({ aquaman: LIMIT_SCREEN });
    checkStalls(hit + 15_000);
    expect(lines().map(([to]) => to).sort()).toEqual(["boss", "sitter"]);
    expect(toast).toHaveBeenCalledTimes(1);
  });

  it("is told to a sub-agent's parent, who hears no 'idle' line from it for the hours it waits", async () => {
    const id = await spawn();
    act(id, "idle", hit);
    screens({ [id]: LIMIT_SCREEN });
    checkStalls(hit + 15_000);
    checkStalls(hit + 2 * 60 * min);
    expect(lines()).toEqual([["parent", expect.stringContaining("Luke stopped at the usage limit")]]);
  });

  it("is one notification and one line each for agents that hit it together, the runner told of each", () => {
    act("batman", "idle", hit);
    act("aquaman", "idle", hit + 1000);
    screens({ batman: LIMIT_SCREEN, aquaman: LIMIT_SCREEN });
    checkStalls(hit + 15_000);
    expect(toast).toHaveBeenCalledTimes(1);
    // A third agent hitting the same limit later is the same one: no second notification.
    act("boss", "idle", hit + 2000);
    screens({ batman: LIMIT_SCREEN, aquaman: LIMIT_SCREEN, boss: LIMIT_SCREEN });
    checkStalls(hit + 30_000);
    expect(toast).toHaveBeenCalledTimes(1);
    expect(limitLine("chef")).toHaveLength(1);
  });

  it("types nothing into a runner at the limit too: its line would bounce, and end its own wait", () => {
    act("aquaman", "idle", hit);
    act("boss", "idle", hit);
    screens({ aquaman: LIMIT_SCREEN, boss: LIMIT_SCREEN });
    checkStalls(hit + 15_000);
    expect(limitLine("boss")).toEqual([]);
    // Its Fleet hears of both, in one line: the Manager is a team agent's runner and an agent at the limit itself.
    expect(limitLine("sitter")).toEqual([expect.stringContaining("Aquaman, Boss stopped at the usage limit")]);
  });

  it("holds until the reset, then tells the runner to resume, the queues move, and nothing is held", async () => {
    act("batman", "idle", hit);
    screens({ batman: LIMIT_SCREEN });
    checkStalls(hit + 15_000);
    vi.mocked(notify).mockClear();
    checkStalls(reset - 1000);
    checkStalls(reset + 30_000);
    expect(notify).not.toHaveBeenCalled();
    expect(limitHeld()).toBe(true);
    checkStalls(AFTER);
    checkStalls(AFTER + 15_000);
    expect(lines()).toEqual([["chef", "The usage limit has reset: resume Batman. It stopped at the limit and is still idle: tell it to carry on from where it stopped."]]);
    expect(limitHeld()).toBe(false);
    await vi.waitFor(() => expect(pumpQueue).toHaveBeenCalledWith("chef"));
    // The screen still shows it, long after: not held again, nor "idle for 5 h" at once: that counts from the reset.
    checkStalls(AFTER + 5 * min);
    expect(limitHeld()).toBe(false);
    expect(notify).toHaveBeenCalledTimes(1);
    checkStalls(AFTER + MEMBER_IDLE_MS);
    expect(lines()[1]).toEqual(["chef", expect.stringContaining("Batman (Batman's task) has been idle for 10 min without reporting")]);
  });

  it("says nothing to resume when Claude continued by itself, and lets the queues go", async () => {
    act("batman", "idle", hit);
    screens({ batman: LIMIT_SCREEN });
    checkStalls(hit + 15_000);
    vi.mocked(notify).mockClear();
    // At the reset it picks the task up on its own: at work again.
    act("batman", "working", reset + 1000);
    checkStalls(AFTER);
    expect(notify).not.toHaveBeenCalled();
    expect(limitHeld()).toBe(false);
    await vi.waitFor(() => expect(pumpQueue).toHaveBeenCalled());
  });

  it("is let go when the agent went on past it (a /login to another account), its screen answered", () => {
    act("batman", "idle", hit);
    screens({ batman: LIMIT_SCREEN });
    checkStalls(hit + 15_000);
    expect(limitHeld()).toBe(true);
    act("batman", "working", hit + 5 * min);
    screens({ batman: LIMIT_SCREEN + "\n\n● Back on it: reading the file again." });
    act("batman", "idle", hit + 6 * min);
    checkStalls(hit + 7 * min);
    expect(limitHeld()).toBe(false);
  });

  it("holds on while the agent works at the limit a moment (a line typed in bounced), told once", () => {
    act("batman", "idle", hit);
    screens({ batman: LIMIT_SCREEN });
    checkStalls(hit + 15_000);
    act("batman", "working", hit + 20_000);
    checkStalls(hit + 25_000);
    act("batman", "idle", hit + 30_000);
    checkStalls(hit + 45_000);
    expect(limitHeld()).toBe(true);
    expect(toast).toHaveBeenCalledTimes(1);
    expect(limitLine("chef")).toHaveLength(1);
  });

  it("is told to resume, with no hold, when its reset passed before dummyPlane looked", () => {
    act("batman", "idle", hit);
    screens({ batman: LIMIT_SCREEN_NARROW });
    checkStalls(AFTER);
    expect(limitHeld()).toBe(false);
    expect(toast).not.toHaveBeenCalled();
    expect(lines()).toEqual([["chef", expect.stringContaining("The usage limit has reset: resume Batman")]]);
    checkStalls(AFTER + 15_000);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("takes the reset from the status line when its screen gives a time it cannot read: a weekly limit days away", () => {
    const week = Date.parse("2026-11-25T13:55:07Z");
    const weekReset = 1795640400_000 + 3 * 24 * 3_600_000;
    act("batman", "idle", week);
    screens({ batman: "  ⎿  You've hit your weekly limit · resets on the 28th (Asia/Kolkata)\n\n❯ " });
    // Its account's window is not full, or resets in the past: no time to wait for.
    usageStore.setState({ accountLimits: { "": { models: [], at: week, sevenDay: { usedPercent: 60, resetsAt: weekReset } } }, nodeAccounts: { batman: { account: "", at: week, last: null } } });
    checkStalls(week + 15_000);
    expect(limitHeld()).toBe(false);
    forgetStalls();
    vi.clearAllMocks();
    usageStore.setState({ accountLimits: { "": { models: [], at: week, sevenDay: { usedPercent: 100, resetsAt: weekReset } } } });
    checkStalls(week + 30_000);
    expect(limitHold()).toEqual({ until: weekReset, resets: expect.any(String) });
    expect(lines()).toEqual([["chef", expect.stringContaining("Batman stopped at the usage limit (the weekly limit). It resets at")]]);
    usageStore.setState({ accountLimits: {}, nodeAccounts: {} });
  });

  it("tells a limit with no reset time to its runner and the user, and holds nothing", () => {
    act("batman", "idle", hit);
    screens({ batman: `  ⎿  ${SPEND_LIMIT}\n\n❯ ` });
    checkStalls(hit + 15_000);
    expect(limitHeld()).toBe(false);
    expect(lines()).toEqual([["chef", expect.stringContaining("Its screen gives no reset time, so only the user can lift it")]]);
    expect(toast).toHaveBeenCalledWith("Usage limit reached", expect.objectContaining({ id: "usage-limit", duration: Infinity }));
    // With no time to wait for, it stays all the same, until the agent went on past the limit.
    vi.mocked(toast.dismiss).mockClear();
    act("aquaman", "idle", hit + 20_000);
    expect(toast.dismiss).not.toHaveBeenCalledWith("usage-limit");
  });

  it("is not a quote: a screen that mentions it, or went on past it, tells and holds nothing", () => {
    act("batman", "idle", hit);
    screens({ batman: "● Claude said:\n  You've hit your 5-hour limit · resets 10:20am (Asia/Kolkata)\n\n❯ " });
    checkStalls(hit + 15_000);
    screens({ batman: LIMIT_SCREEN + "\n● Read(src/a.ts)" });
    checkStalls(hit + 30_000);
    expect(notify).not.toHaveBeenCalled();
    expect(limitHeld()).toBe(false);
  });

  it("leaves a plain stop to the stall lines as before: idle too long, and stopped with no limit text", async () => {
    // The plain idle of a team agent: told at 10 min, the screen carrying no limit.
    act("batman", "idle", hit);
    screens({ batman: "● Done with the first part.\n\n❯ " });
    checkStalls(hit + MEMBER_IDLE_MS);
    expect(lines()).toEqual([["chef", expect.stringContaining("has been idle for 10 min without reporting")]]);
    // A sub-agent whose agent stopped: A2's "stopped" line, whatever its screen said.
    vi.mocked(notify).mockClear();
    const id = await spawn();
    checkStalls(hit);
    terminalStatusStore.getState().set(id, { state: "exited", code: 1 });
    checkStalls(hit + 15_000);
    expect(lines()).toEqual([["parent", expect.stringContaining("Your sub-agent Luke stopped with no report")]]);
  });

  it("is watched by the clock itself", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(hit);
      // Its budget runs from now: no overrun line from the same look.
      updateMember("chef", "batman", { sentAt: hit });
      act("batman", "idle", hit);
      screens({ batman: LIMIT_SCREEN });
      const stop = installMissionClock();
      vi.advanceTimersByTime(30_000);
      stop();
      expect(limitHeld()).toBe(true);
      expect(limitLine("chef")).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
