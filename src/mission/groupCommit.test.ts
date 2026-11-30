// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { missionCommitShared, missionMerge } from "@/ipc/mission";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { freeSeat, holdSeat } from "./active";
import { notify } from "./events";
import { groupsLeft, mergeGroups, settleGroups } from "./groupCommit";
import type { Member, Mission, PlanRole, QueuedTask, SubTask } from "./mission";
import { countsMerged, groupMessage, groupsOf } from "./sharedGroups";
import { missionOf, setMission } from "./store";
import { taskIn } from "./waits";

/**
 * A shared worktree's commit and merge (docs/design/fleets.md, "The switches, as built", 7b): once nothing holds a
 * group, dummyPlane commits what its worktree holds and merges it like any branch, once; what it tells the runner;
 * what a conflict or a failure leaves for a `merge`.
 */

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/ipc/mission", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/ipc/mission")>()),
  missionCommitShared: vi.fn(),
  missionMerge: vi.fn(),
}));
vi.mock("./events", () => ({ notify: vi.fn() }));

const AUDITOR: PlanRole = { name: "Auditor", shared: true };
const MISSION_WORKTREE = "C:/w/audit";
const report = (summary = "Done", extra: Partial<NonNullable<Member["report"]>> = {}): NonNullable<Member["report"]> => ({ summary, status: "termine", at: 100, ...extra });
const queued = (title: string, extra: Partial<QueuedTask> = {}): QueuedTask => ({ title, brief: `Do ${title}`, budgetMin: 10, role: AUDITOR, phase: "Audit", ...extra });
const sub = (title: string, extra: Partial<SubTask> = {}): SubTask => ({ title, brief: `Do ${title}`, budgetMin: 10, agent: "nouveau", role: AUDITOR, phase: "Audit", ...extra });

/** A new group's worktree and branch for each test: what a group left stuck (kept in memory) never reaches the next. */
let made = 0;
let branch = "";
let worktree = "";

const shared = (name: string, task: string, extra: Partial<Member> = {}): Member => ({
  nodeId: `n-${name.toLowerCase()}`, name, task, budgetMin: 10, linked: false, branch, worktree, shared: true, sentAt: 0, report: report(), ...extra,
});

/** A running mission with Ares and Zeus auditing in one shared worktree, both done: its group is ready to commit. */
async function setup(extra: Partial<Mission> = {}, ares: Partial<Member> = {}, zeus: Partial<Member> = {}) {
  branch = `dummyplane/audit-ares-${++made}`;
  worktree = `C:/w/ares-${made}`;
  await nodesStore.getState().create("chef", {
    workspaceId: "w1",
    kind: "fleet",
    payload: {
      name: "Chef",
      mission: {
        state: "en_cours", maxAgents: 4, name: "Audit", project: "C:/code/proj", slug: "audit", branch: "dummyplane/audit", worktree: MISSION_WORKTREE, startedAt: 0,
        plan: [sub("Audit auth"), sub("Audit api")],
        members: [shared("Ares", "Audit auth", ares), shared("Zeus", "Audit api", zeus)],
        ...extra,
      },
    },
  });
}

const missionNow = () => missionOf(nodesStore.getState().nodes.chef)!;
const message = () => groupMessage(groupsOf(missionNow())[0]);
const lines = () => vi.mocked(notify).mock.calls.map(([to, line]) => [to, line]);
const noGit = () => {
  expect(missionCommitShared).not.toHaveBeenCalled();
  expect(missionMerge).not.toHaveBeenCalled();
};
const merged = { merge: { kind: "merged" }, uncommitted: false, head: "c0ffee" } as const;
const committed = { commit: "abc1234", files: ["docs/audits/auth.md", "docs/audits/api.md"], left: [] as string[] };

const seats: string[] = [];
const hold = (title: string) => {
  holdSeat("chef", title);
  seats.push(title);
};

beforeEach(() => {
  mockIPC(() => undefined);
  vi.clearAllMocks();
  terminalStatusStore.setState({ statuses: {}, restarts: {} });
  agentActivityStore.setState({ activities: {} });
  vi.mocked(missionCommitShared).mockResolvedValue(committed);
  vi.mocked(missionMerge).mockResolvedValue(merged);
});

afterEach(() => {
  for (const title of seats.splice(0)) freeSeat("chef", title);
  vi.useRealTimers();
});

describe("a shared group whose last agent reported", () => {
  it("is committed, then merged into the mission's branch, its tasks counting as merged", async () => {
    await setup({ manager: "m1" });
    const told = await settleGroups("chef");
    expect(message().split("\n")[0]).toBe("Auditor (Audit): shared worktree of Ares, Zeus");
    expect(missionCommitShared).toHaveBeenCalledTimes(1);
    expect(missionCommitShared).toHaveBeenCalledWith(worktree, branch, message());
    expect(missionMerge).toHaveBeenCalledTimes(1);
    expect(missionMerge).toHaveBeenCalledWith(MISSION_WORKTREE, worktree, branch, message());
    expect(vi.mocked(missionCommitShared).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(missionMerge).mock.invocationCallOrder[0]);
    expect(missionNow().groups).toEqual([{ branch, commit: "abc1234", merged: true }]);
    expect(missionNow().members.map((m) => [m.name, m.merged, m.squashed])).toEqual([["Ares", true, "c0ffee"], ["Zeus", true, "c0ffee"]]);
    expect(missionNow().members.every((m) => countsMerged(missionNow(), m))).toBe(true);
    expect(told).toEqual(["Auditor (Audit): dummyPlane committed the shared worktree of Ares, Zeus (abc1234, 2 files). Auditor (Audit): merged into the mission's branch; its tasks count as merged."]);
  });

  it("is told to the mission's runner, its Manager, and to the Fleet that runs the mission itself otherwise", async () => {
    await setup({ manager: "m1" });
    await settleGroups("chef");
    expect(lines()).toEqual([["m1", expect.stringContaining("dummyPlane committed the shared worktree of Ares, Zeus (abc1234, 2 files).")]]);
    expect(lines()[0][1]).toContain("merged into the mission's branch");
    vi.mocked(notify).mockClear();
    await setup();
    await settleGroups("chef");
    expect(lines().map(([to]) => to)).toEqual(["chef"]);
  });

  it("is not told when its caller tells for itself (the merge tool's lines are its answer)", async () => {
    await setup();
    const told = await settleGroups("chef", { tell: false });
    expect(told).toHaveLength(1);
    expect(notify).not.toHaveBeenCalled();
  });

  it("is never committed again once recorded: no task joins it, nothing commits it twice", async () => {
    await setup();
    await settleGroups("chef");
    vi.clearAllMocks();
    expect(await settleGroups("chef")).toEqual([]);
    expect(await settleGroups("chef")).toEqual([]);
    noGit();
  });

  it("is committed once when two callers settle at once", async () => {
    await setup();
    const [first, second] = await Promise.all([settleGroups("chef"), settleGroups("chef")]);
    expect(missionCommitShared).toHaveBeenCalledTimes(1);
    expect(missionMerge).toHaveBeenCalledTimes(1);
    expect([...first, ...second]).toHaveLength(1);
    expect(notify).toHaveBeenCalledTimes(1);
  });
});

describe("a group something still holds", () => {
  it("is left alone while one of its agents has not reported", async () => {
    await setup({}, {}, { report: undefined });
    expect(await settleGroups("chef")).toEqual([]);
    noGit();
    expect(notify).not.toHaveBeenCalled();
    expect(missionNow().groups).toBeUndefined();
  });

  it("is left alone while a task of its role and phase waits in the queue, and committed once none does", async () => {
    await setup({ queue: [queued("Audit docs")] });
    expect(await settleGroups("chef")).toEqual([]);
    noGit();
    // The queue's task started in another group, or was dropped: nothing holds this one any more.
    await setup({ queue: [queued("Audit docs", { phase: "Review" })] });
    expect(await settleGroups("chef")).toHaveLength(1);
    expect(missionCommitShared).toHaveBeenCalledTimes(1);
  });

  it("is left alone while a seat is held for a new agent of its role and phase, a reassign's included", async () => {
    await setup();
    hold("reassign:Audit api");
    expect(await settleGroups("chef")).toEqual([]);
    noGit();
    freeSeat("chef", "reassign:Audit api");
    expect(await settleGroups("chef")).toHaveLength(1);
    expect(missionCommitShared).toHaveBeenCalledTimes(1);
  });

  it("is committed though a queued task of its key waits, once the night winds down: no new work starts", async () => {
    // A 60 min night, 55 min in: its last 10 minutes keep the time to merge, and the queue starts nothing.
    await setup({ overnight: true, budgetMin: 60, startedAt: Date.now() - 55 * 60_000, queue: [queued("Audit docs")] });
    expect(await settleGroups("chef")).toHaveLength(1);
    expect(missionCommitShared).toHaveBeenCalledTimes(1);
    expect(missionMerge).toHaveBeenCalledTimes(1);
  });

  it("is held by a queued task of its key in the middle of a night, as by day", async () => {
    await setup({ overnight: true, budgetMin: 600, startedAt: Date.now() - 10 * 60_000, queue: [queued("Audit docs")] });
    expect(await settleGroups("chef")).toEqual([]);
    noGit();
  });
});

describe("a group that held nothing to commit", () => {
  it("is merged all the same, empty, and its tasks count as merged", async () => {
    vi.mocked(missionCommitShared).mockResolvedValue({ files: [], left: [] });
    vi.mocked(missionMerge).mockResolvedValue({ merge: { kind: "empty" }, uncommitted: false, head: "c0ffee" });
    await setup();
    const told = await settleGroups("chef");
    expect(missionMerge).toHaveBeenCalledTimes(1);
    expect(told).toEqual(["Auditor (Audit): the shared worktree of Ares, Zeus held nothing to commit. Auditor (Audit): nothing new to merge; its tasks count as merged."]);
    expect(missionNow().groups).toEqual([{ branch, commit: "", merged: true }]);
    expect(missionNow().members.map((m) => countsMerged(missionNow(), m))).toEqual([true, true]);
    expect(taskIn(missionNow(), "Audit auth")).toBe(true);
    expect(taskIn(missionNow(), "Audit api")).toBe(true);
  });
});

describe("what a group's commit says of the files it took", () => {
  const written = (files: string[], left: string[] = []) => vi.mocked(missionCommitShared).mockResolvedValue({ commit: "abc1234", files, left });

  it("names the files written outside the mission's reports folder to the runner", async () => {
    written(["docs/audits/auth/a.md", "src/app.ts", "notes.txt", "docs/audits/authx/b.md"]);
    await setup({ folders: { reports: "docs/audits/auth" } });
    const [line] = await settleGroups("chef");
    expect(line).toContain("(abc1234, 4 files)");
    expect(line).toContain("Written outside the reports folder docs/audits/auth: src/app.ts, notes.txt, docs/audits/authx/b.md: check they belong in the mission.");
    expect(line).not.toContain("auth/a.md");
  });

  it("says nothing of them when every file lies inside the reports folder", async () => {
    written(["docs/audits/auth/a.md", "./docs/audits/auth/deep/b.md", "docs\\audits\\auth\\c.md"]);
    await setup({ folders: { reports: "docs/audits/auth" } });
    const [line] = await settleGroups("chef");
    expect(line).toContain("(abc1234, 3 files)");
    expect(line).not.toContain("Written outside");
  });

  it("says nothing of them when the mission has no reports folder", async () => {
    written(["src/app.ts", "notes.txt"]);
    await setup({ folders: { scratch: "C:/scratch" } });
    expect((await settleGroups("chef"))[0]).not.toContain("Written outside");
    await setup();
    expect((await settleGroups("chef"))[0]).not.toContain("Written outside");
  });

  it("tells what the commit left out though it is in the worktree", async () => {
    written(["docs/audits/auth/a.md"], [".env.local", "vendor/nested"]);
    await setup({ folders: { reports: "docs/audits/auth" } });
    const [line] = await settleGroups("chef");
    expect(line).toContain("Left out of the commit, still in the worktree: .env.local, vendor/nested");
    expect(line).toContain("(abc1234, 1 file)");
  });
});

describe("a group whose merge conflicted", () => {
  const conflicting = () => vi.mocked(missionMerge).mockResolvedValue({ merge: { kind: "conflict", files: ["docs/a.md", "docs/b.md"] }, uncommitted: false, head: "c0ffee" });

  it("records the conflict and not the merge, and tells the files, the worktree and the agent to name", async () => {
    conflicting();
    await setup();
    const [line] = await settleGroups("chef");
    expect(line).toContain("dummyPlane committed the shared worktree of Ares, Zeus (abc1234, 2 files).");
    expect(line).toContain("Auditor (Audit): conflict, merge undone — docs/a.md, docs/b.md.");
    expect(line).toContain(`into the shared worktree ${worktree}`);
    expect(line).toContain("call merge with agent set to Ares.");
    expect(missionNow().groups).toEqual([{ branch, commit: "abc1234", conflictAt: expect.any(Number) }]);
    expect(missionNow().groups?.[0].merged).toBeUndefined();
    expect(missionNow().members.map((m) => m.merged)).toEqual([undefined, undefined]);
    expect(missionNow().members.some((m) => countsMerged(missionNow(), m))).toBe(false);
  });

  it("is not merged again by a later settle: nothing retries it by itself", async () => {
    conflicting();
    await setup();
    await settleGroups("chef");
    vi.clearAllMocks();
    expect(await settleGroups("chef")).toEqual([]);
    expect(await settleGroups("chef")).toEqual([]);
    noGit();
  });

  it("is merged again by a merge that names one of its agents, and the conflict is cleared", async () => {
    conflicting();
    await setup();
    await settleGroups("chef");
    vi.clearAllMocks();
    vi.mocked(missionMerge).mockResolvedValue(merged);
    const { lines: done, left } = await mergeGroups("chef", "n-zeus");
    expect(missionMerge).toHaveBeenCalledTimes(1);
    expect(missionMerge).toHaveBeenCalledWith(MISSION_WORKTREE, worktree, branch, message());
    expect(missionCommitShared).not.toHaveBeenCalled();
    expect(done).toEqual(["Auditor (Audit): merged into the mission's branch; its tasks count as merged."]);
    expect(left).toEqual([]);
    expect(missionNow().groups).toEqual([{ branch, commit: "abc1234", merged: true }]);
    expect(missionNow().members.map((m) => [m.merged, m.squashed])).toEqual([[true, "c0ffee"], [true, "c0ffee"]]);
  });

  it("is not merged again by a merge that names no one, nor an agent of another group, and is named among those left out", async () => {
    conflicting();
    await setup();
    await settleGroups("chef");
    vi.clearAllMocks();
    for (const named of [undefined, "n-someone-else"]) {
      const { lines: done, left } = await mergeGroups("chef", named);
      expect(done).toEqual([]);
      expect(left).toEqual([
        { name: "Ares", how: "in the shared worktree of Auditor (Audit), whose merge conflicted: merged again with merge and agent set to one of its agents" },
        { name: "Zeus", how: "in the shared worktree of Auditor (Audit), whose merge conflicted: merged again with merge and agent set to one of its agents" },
      ]);
    }
    noGit();
  });
});

describe("a group whose commit or merge failed", () => {
  it("tells a failed commit once: a later settle does not try again", async () => {
    vi.mocked(missionCommitShared).mockRejectedValue(new Error("index.lock exists"));
    await setup();
    const [line] = await settleGroups("chef");
    expect(line).toBe("Auditor (Audit): the commit of its shared worktree failed — index.lock exists. Not retried by itself: call merge once it is fixed.");
    expect(notify).toHaveBeenCalledTimes(1);
    expect(missionMerge).not.toHaveBeenCalled();
    expect(missionNow().groups).toBeUndefined();
    expect(await settleGroups("chef")).toEqual([]);
    expect(await settleGroups("chef")).toEqual([]);
    expect(missionCommitShared).toHaveBeenCalledTimes(1);
    expect(notify).toHaveBeenCalledTimes(1);
  });

  it("is committed and merged again by a merge, which names its agents among those left out until then", async () => {
    vi.mocked(missionCommitShared).mockRejectedValue(new Error("index.lock exists"));
    await setup();
    await settleGroups("chef");
    expect(groupsLeft("chef", missionNow()).map((left) => left.name)).toEqual(["Ares", "Zeus"]);
    expect(groupsLeft("chef", missionNow())[0].how).toBe("in the shared worktree of Auditor (Audit), whose commit or merge failed: this merge took it again");
    vi.mocked(missionCommitShared).mockResolvedValue(committed);
    const { lines: done, left } = await mergeGroups("chef");
    expect(missionCommitShared).toHaveBeenCalledTimes(2);
    expect(missionMerge).toHaveBeenCalledTimes(1);
    expect(done).toHaveLength(1);
    expect(done[0]).toContain("committed the shared worktree");
    expect(left).toEqual([]);
    expect(missionNow().groups).toEqual([{ branch, commit: "abc1234", merged: true }]);
  });

  it("keeps its commit when the merge failed: a merge takes the merge again, not the commit", async () => {
    vi.mocked(missionMerge).mockRejectedValue(new Error("the mission's branch is checked out elsewhere"));
    await setup();
    const [line] = await settleGroups("chef");
    expect(line).toContain("dummyPlane committed the shared worktree of Ares, Zeus (abc1234, 2 files).");
    expect(line).toContain("merge failed — the mission's branch is checked out elsewhere.");
    expect(missionNow().groups).toEqual([{ branch, commit: "abc1234" }]);
    expect(await settleGroups("chef")).toEqual([]);
    vi.mocked(missionMerge).mockResolvedValue(merged);
    await mergeGroups("chef");
    expect(missionCommitShared).toHaveBeenCalledTimes(1);
    expect(missionMerge).toHaveBeenCalledTimes(2);
    expect(missionNow().groups).toEqual([{ branch, commit: "abc1234", merged: true }]);
  });
});

describe("a group that has a record", () => {
  it("is never committed again, nor merged again once merged", async () => {
    await setup();
    setMission("chef", { groups: [{ branch, commit: "abc1234", merged: true }] });
    expect(await settleGroups("chef")).toEqual([]);
    noGit();
  });

  it("is merged without a new commit when its commit is recorded but not its merge: a restart came between the two", async () => {
    await setup();
    setMission("chef", { groups: [{ branch, commit: "abc1234" }] });
    const [line] = await settleGroups("chef");
    expect(missionCommitShared).not.toHaveBeenCalled();
    expect(missionMerge).toHaveBeenCalledTimes(1);
    expect(missionMerge).toHaveBeenCalledWith(MISSION_WORKTREE, worktree, branch, message());
    expect(line).toBe("Auditor (Audit): merged into the mission's branch; its tasks count as merged.");
    expect(missionNow().groups).toEqual([{ branch, commit: "abc1234", merged: true }]);
    expect(missionNow().members.map((m) => m.merged)).toEqual([true, true]);
  });
});

describe("a mission with no shared worktree, or not running", () => {
  it("calls no git for a Generic mission: its agents merge as before", async () => {
    await setup({ plan: [sub("Audit auth", { role: undefined, phase: undefined })], members: [{ ...shared("Ares", "Audit auth"), shared: undefined }] });
    expect(await settleGroups("chef")).toEqual([]);
    expect(await mergeGroups("chef")).toEqual({ lines: [], left: [] });
    noGit();
    expect(notify).not.toHaveBeenCalled();
  });

  it.each(["redaction", "plan", "terminee"] as const)("calls no git for a mission in the state %s", async (state) => {
    await setup({ state });
    expect(await settleGroups("chef")).toEqual([]);
    noGit();
    expect(notify).not.toHaveBeenCalled();
  });
});

describe("a group whose agent's turn is not over", () => {
  /** Zeus reported, but its terminal still reads as working: `report` comes mid-turn, a last file may follow it. */
  const working = () => {
    terminalStatusStore.getState().set("n-zeus", { state: "running" });
    agentActivityStore.setState({ activities: { "n-zeus": { activity: "working", since: 0 } } });
  };
  const turnOver = () => agentActivityStore.setState({ activities: { "n-zeus": { activity: "idle", since: 1 } } });

  it("is committed once that turn ends, not before, for a caller that tells the runner itself", async () => {
    vi.useFakeTimers();
    await setup();
    working();
    let settled = false;
    const done = settleGroups("chef").then((told) => {
      settled = true;
      return told;
    });
    await vi.advanceTimersByTimeAsync(3000);
    expect(settled).toBe(false);
    noGit();
    turnOver();
    await vi.advanceTimersByTimeAsync(1000);
    const told = await done;
    expect(missionCommitShared).toHaveBeenCalledTimes(1);
    expect(told).toHaveLength(1);
    expect(lines()).toEqual([["chef", told[0]]]);
  });

  it("is not awaited by merge: the commit goes on, its line reaches the runner as it ends, and its agents are named as under way", async () => {
    vi.useFakeTimers();
    await setup({ manager: "m1" });
    working();
    const { lines: done, left } = await mergeGroups("chef");
    expect(done).toEqual([]);
    noGit();
    expect(notify).not.toHaveBeenCalled();
    expect(left).toEqual([
      { name: "Ares", how: "in the shared worktree of Auditor (Audit), its commit and merge under way" },
      { name: "Zeus", how: "in the shared worktree of Auditor (Audit), its commit and merge under way" },
    ]);
    // Another settle meanwhile does not start a second commit.
    expect(await settleGroups("chef")).toEqual([]);
    turnOver();
    await vi.advanceTimersByTimeAsync(1000);
    // What is left of the commit needs no timer: real ones again, so that waitFor does not race the fake clock.
    vi.useRealTimers();
    await vi.waitFor(() => expect(notify).toHaveBeenCalledTimes(1));
    expect(missionCommitShared).toHaveBeenCalledTimes(1);
    expect(missionMerge).toHaveBeenCalledTimes(1);
    expect(lines()).toEqual([["m1", expect.stringContaining("dummyPlane committed the shared worktree of Ares, Zeus (abc1234, 2 files).")]]);
    expect(lines()[0][1]).toContain("merged into the mission's branch");
    expect(missionNow().groups).toEqual([{ branch, commit: "abc1234", merged: true }]);
  });
});

describe("the shared agents a merge leaves out", () => {
  it("names a done agent whose teammate is still at work, with what holds the group", async () => {
    await setup({}, {}, { report: undefined });
    expect(groupsLeft("chef", missionNow())).toEqual([{ name: "Ares", how: "in the shared worktree of Auditor (Audit), committed and merged once Zeus reported" }]);
  });

  it("names the tasks that wait for the group's role and phase, whether queued or on their way", async () => {
    await setup({ queue: [queued("Audit docs")] });
    const how = "in the shared worktree of Auditor (Audit), committed and merged once its tasks waiting (\"Audit docs\") are done";
    expect(groupsLeft("chef", missionNow())).toEqual([{ name: "Ares", how }, { name: "Zeus", how }]);
    await setup({}, {}, { report: undefined, handedTo: undefined });
    hold("reassign:Audit api");
    expect(groupsLeft("chef", missionNow())[0].how).toBe("in the shared worktree of Auditor (Audit), committed and merged once Zeus reported and its tasks waiting (\"Audit api\") are done");
  });

  it("names the agents of a group whose merge conflicted with that reason, and none of one that was merged", async () => {
    await setup();
    setMission("chef", { groups: [{ branch, commit: "abc1234", conflictAt: 5 }] });
    expect(groupsLeft("chef", missionNow())).toEqual([
      { name: "Ares", how: "in the shared worktree of Auditor (Audit), whose merge conflicted: merged again with merge and agent set to one of its agents" },
      { name: "Zeus", how: "in the shared worktree of Auditor (Audit), whose merge conflicted: merged again with merge and agent set to one of its agents" },
    ]);
    setMission("chef", { groups: [{ branch, commit: "abc1234", merged: true }] });
    expect(groupsLeft("chef", missionNow())).toEqual([]);
  });

  it("names no agent of a group nothing holds, nor the blocked one itself, which is not done", async () => {
    await setup();
    expect(groupsLeft("chef", missionNow())).toEqual([]);
    await setup({}, {}, { report: report("Cannot go on", { status: "bloque" }) });
    // Ares, done, waits for Zeus to be decided on; Zeus, blocked, is no done agent to name.
    expect(groupsLeft("chef", missionNow())).toEqual([
      { name: "Ares", how: "in the shared worktree of Auditor (Audit), committed and merged once Zeus, blocked or failed, is decided (merge with agent set to it once its work is good, reassign or next_task)" },
    ]);
  });

  it("is held by an agent that reported blocked or failed until it is decided on: recorded done, handed over or left", async () => {
    for (const status of ["bloque", "echec"] as const) {
      vi.mocked(missionCommitShared).mockClear();
      await setup({}, {}, { report: report("Cannot go on", { status }) });
      await settleGroups("chef");
      expect(missionCommitShared).not.toHaveBeenCalled();
    }
    for (const decided of [{ report: report("Recorded by the Manager") }, { handedTo: "Hera" }, { abandoned: true }] satisfies Partial<Member>[]) {
      vi.mocked(missionCommitShared).mockClear();
      vi.mocked(missionCommitShared).mockResolvedValue(committed);
      vi.mocked(missionMerge).mockResolvedValue(merged);
      await setup({}, {}, { report: report("Cannot go on", { status: "bloque" }), ...decided });
      await settleGroups("chef");
      expect(missionCommitShared).toHaveBeenCalledTimes(1);
    }
  });
});
