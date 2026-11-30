// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { missionCommitShared, missionMerge } from "@/ipc/mission";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { freeSeat, holdSeat } from "./active";
import { notify } from "./events";
import { groupState, groupsLeft, mergeGroups, settleGroups } from "./groupCommit";
import { missionLiveChanged } from "./liveSignal";
import { GROUP_FILES, type Member, type Mission, type PlanRole, type QueuedTask, type SubTask } from "./mission";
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
// What the panel re-reads when a group's commit starts or ends, or fails or is taken back: counted here, rendered in `liveSignal.test.ts`.
vi.mock("./liveSignal", () => ({ missionLiveChanged: vi.fn(), useMissionLive: vi.fn() }));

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
    // The files are kept with the conflict, for the mission panel's group row.
    expect(missionNow().groups).toEqual([{ branch, commit: "abc1234", conflictAt: expect.any(Number), conflicts: ["docs/a.md", "docs/b.md"] }]);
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

describe("the files a group's record keeps", () => {
  const files = (count: number, folder: string) => Array.from({ length: count }, (_, i) => `${folder}/file-${i + 1}.md`);
  const written = (list: string[]) => vi.mocked(missionCommitShared).mockResolvedValue({ commit: "abc1234", files: list, left: [] });
  const conflictingOn = (list: string[]) => vi.mocked(missionMerge).mockResolvedValue({ merge: { kind: "conflict", files: list }, uncommitted: false, head: "c0ffee" });

  it("keeps the files its merge conflicted on, as git named them, while the conflict stands", async () => {
    conflictingOn(["docs/a.md", "docs/b.md"]);
    await setup();
    await settleGroups("chef");
    expect(missionNow().groups).toEqual([{ branch, commit: "abc1234", conflictAt: expect.any(Number), conflicts: ["docs/a.md", "docs/b.md"] }]);
  });

  it("keeps at most GROUP_FILES of them, the first ones, though the line it tells names eight", async () => {
    const many = files(GROUP_FILES + 5, "docs");
    conflictingOn(many);
    await setup();
    const [line] = await settleGroups("chef");
    expect(GROUP_FILES).toBe(20);
    expect(missionNow().groups?.[0].conflicts).toEqual(many.slice(0, GROUP_FILES));
    expect(line).toContain(many.slice(0, 8).join(", "));
    expect(line).not.toContain(many[8]);
  });

  it("clears them with the conflict once a later merge goes through", async () => {
    conflictingOn(["docs/a.md"]);
    await setup();
    await settleGroups("chef");
    expect(missionNow().groups?.[0].conflicts).toEqual(["docs/a.md"]);
    vi.mocked(missionMerge).mockResolvedValue(merged);
    await mergeGroups("chef", "n-ares");
    expect(missionNow().groups).toEqual([{ branch, commit: "abc1234", merged: true }]);
    expect(missionNow().groups?.[0]).not.toHaveProperty("conflicts");
    expect(missionNow().groups?.[0]).not.toHaveProperty("conflictAt");
  });

  it("clears them too when the later merge finds nothing to merge", async () => {
    conflictingOn(["docs/a.md"]);
    await setup();
    await settleGroups("chef");
    vi.mocked(missionMerge).mockResolvedValue({ merge: { kind: "empty" }, uncommitted: false, head: "c0ffee" });
    await mergeGroups("chef", "n-ares");
    expect(missionNow().groups).toEqual([{ branch, commit: "abc1234", merged: true }]);
  });

  it("replaces them when the merge taken again conflicts on other files", async () => {
    conflictingOn(["docs/a.md", "docs/b.md"]);
    await setup();
    await settleGroups("chef");
    conflictingOn(["docs/c.md"]);
    await mergeGroups("chef", "n-ares");
    expect(missionNow().groups).toEqual([{ branch, commit: "abc1234", conflictAt: expect.any(Number), conflicts: ["docs/c.md"] }]);
  });

  it("keeps them when the merge taken again fails outright: the conflict still stands", async () => {
    conflictingOn(["docs/a.md"]);
    await setup();
    await settleGroups("chef");
    vi.mocked(missionMerge).mockRejectedValue(new Error("the mission's branch is checked out elsewhere"));
    await mergeGroups("chef", "n-ares");
    expect(missionNow().groups).toEqual([{ branch, commit: "abc1234", conflictAt: expect.any(Number), conflicts: ["docs/a.md"] }]);
  });

  it("keeps no conflicts key for a merge that did not conflict", async () => {
    await setup();
    await settleGroups("chef");
    expect(missionNow().groups?.[0]).not.toHaveProperty("conflicts");
  });

  it("records the files its commit took in outside the mission's reports folder", async () => {
    written(["docs/audits/auth/a.md", "src/app.ts", "notes.txt", "docs/audits/authx/b.md"]);
    await setup({ folders: { reports: "docs/audits/auth" } });
    await settleGroups("chef");
    expect(missionNow().groups).toEqual([{ branch, commit: "abc1234", outside: ["src/app.ts", "notes.txt", "docs/audits/authx/b.md"], merged: true }]);
  });

  it("keeps them after the merge, whatever it did, as the Manager was told of them once", async () => {
    written(["docs/audits/auth/a.md", "src/app.ts"]);
    conflictingOn(["docs/a.md"]);
    await setup({ folders: { reports: "docs/audits/auth" } });
    await settleGroups("chef");
    expect(missionNow().groups).toEqual([{ branch, commit: "abc1234", outside: ["src/app.ts"], conflictAt: expect.any(Number), conflicts: ["docs/a.md"] }]);
    vi.mocked(missionMerge).mockResolvedValue(merged);
    await mergeGroups("chef", "n-ares");
    expect(missionNow().groups).toEqual([{ branch, commit: "abc1234", outside: ["src/app.ts"], merged: true }]);
  });

  it("keeps at most GROUP_FILES of them", async () => {
    const many = files(GROUP_FILES + 7, "src");
    written(["docs/audits/auth/a.md", ...many]);
    await setup({ folders: { reports: "docs/audits/auth" } });
    await settleGroups("chef");
    expect(missionNow().groups?.[0].outside).toEqual(many.slice(0, GROUP_FILES));
  });

  it("records none when every file lies inside the reports folder, when the mission has no reports folder, or when nothing was committed", async () => {
    written(["docs/audits/auth/a.md", "./docs/audits/auth/deep/b.md"]);
    await setup({ folders: { reports: "docs/audits/auth" } });
    await settleGroups("chef");
    expect(missionNow().groups?.[0]).not.toHaveProperty("outside");
    written(["src/app.ts", "notes.txt"]);
    await setup();
    await settleGroups("chef");
    expect(missionNow().groups?.[0]).not.toHaveProperty("outside");
    vi.mocked(missionCommitShared).mockResolvedValue({ files: [], left: [] });
    await setup({ folders: { reports: "docs/audits/auth" } });
    await settleGroups("chef");
    expect(missionNow().groups).toEqual([{ branch, commit: "", merged: true }]);
  });

  it("records them once a failed commit is taken again by a merge", async () => {
    vi.mocked(missionCommitShared).mockRejectedValue(new Error("index.lock exists"));
    await setup({ folders: { reports: "docs/audits/auth" } });
    await settleGroups("chef");
    expect(missionNow().groups).toBeUndefined();
    written(["docs/audits/auth/a.md", "src/app.ts"]);
    await mergeGroups("chef");
    expect(missionNow().groups).toEqual([{ branch, commit: "abc1234", outside: ["src/app.ts"], merged: true }]);
  });
});

describe("where a group stands", () => {
  const state = () => groupState("chef", missionNow(), groupsOf(missionNow())[0]);

  it("is due when nothing holds it: its agents reported, no task of its key to come", async () => {
    await setup();
    expect(state()).toEqual({ kind: "due" });
  });

  it("is due at night once no new work starts, though a task of its key waits in the queue", async () => {
    await setup({ overnight: true, budgetMin: 60, startedAt: Date.now() - 55 * 60_000, queue: [queued("Audit docs")] });
    expect(state()).toEqual({ kind: "due" });
  });

  it("is held while an agent of it is at work, and says who", async () => {
    await setup({}, {}, { report: undefined });
    expect(state()).toEqual({ kind: "held", hold: { atWork: ["Zeus"], undecided: [], coming: [] } });
  });

  it("is held while an agent that reported blocked or failed is undecided on", async () => {
    await setup({}, {}, { report: report("Cannot go on", { status: "bloque" }) });
    expect(state()).toEqual({ kind: "held", hold: { atWork: [], undecided: ["Zeus"], coming: [] } });
  });

  it("is held while tasks of its key wait in the queue or for a seat, and says which", async () => {
    await setup({ queue: [queued("Audit docs")] });
    expect(state()).toEqual({ kind: "held", hold: { atWork: [], undecided: [], coming: ["Audit docs"] } });
    await setup();
    hold("reassign:Audit api");
    expect(state()).toEqual({ kind: "held", hold: { atWork: [], undecided: [], coming: ["Audit api"] } });
  });

  it("is committing while its commit is under way", async () => {
    await setup();
    let finish!: (commit: typeof committed) => void;
    vi.mocked(missionCommitShared).mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const done = settleGroups("chef");
    await vi.waitFor(() => expect(missionCommitShared).toHaveBeenCalledTimes(1));
    expect(state()).toEqual({ kind: "committing" });
    finish(committed);
    await done;
    expect(state()).toEqual({ kind: "merged", commit: "abc1234" });
  });

  it("is committing, not due, from the moment its commit is marked under way: before its agents' turns ended", async () => {
    await setup();
    expect(state().kind).toBe("due");
    let finish!: (commit: typeof committed) => void;
    vi.mocked(missionCommitShared).mockReturnValue(new Promise((resolve) => (finish = resolve)));
    const done = settleGroups("chef");
    // Nothing awaited since the call: the commit is marked under way at once, so no second caller starts it again.
    expect(state()).toEqual({ kind: "committing" });
    finish(committed);
    await done;
    expect(missionCommitShared).toHaveBeenCalledTimes(1);
  });

  it("is committed once its commit is recorded, its merge to come: a restart came between the two", async () => {
    await setup();
    setMission("chef", { groups: [{ branch, commit: "abc1234" }] });
    expect(state()).toEqual({ kind: "committed", commit: "abc1234" });
    setMission("chef", { groups: [{ branch, commit: "" }] });
    expect(state()).toEqual({ kind: "committed", commit: "" });
  });

  it("is merged once its merge is recorded, with its commit, or with none when it held nothing to commit", async () => {
    await setup();
    setMission("chef", { groups: [{ branch, commit: "abc1234", merged: true }] });
    expect(state()).toEqual({ kind: "merged", commit: "abc1234" });
    setMission("chef", { groups: [{ branch, commit: "", merged: true }] });
    expect(state()).toEqual({ kind: "merged", commit: "" });
    // Whatever else it holds: merged says it all.
    setMission("chef", { members: missionNow().members.map((m) => ({ ...m, report: undefined })) });
    expect(state()).toEqual({ kind: "merged", commit: "" });
  });

  it("is in conflict after its merge conflicted, with the files git named", async () => {
    vi.mocked(missionMerge).mockResolvedValue({ merge: { kind: "conflict", files: ["docs/a.md", "docs/b.md"] }, uncommitted: false, head: "c0ffee" });
    await setup();
    await settleGroups("chef");
    expect(state()).toEqual({ kind: "conflict", files: ["docs/a.md", "docs/b.md"] });
  });

  it("is in conflict with no file when the record was saved before the files were kept", async () => {
    await setup();
    setMission("chef", { groups: [{ branch, commit: "abc1234", conflictAt: 5 }] });
    expect(state()).toEqual({ kind: "conflict", files: [] });
  });

  it("is stuck at its commit when the commit failed: no record of it yet", async () => {
    vi.mocked(missionCommitShared).mockRejectedValue(new Error("index.lock exists"));
    await setup();
    await settleGroups("chef");
    expect(state()).toEqual({ kind: "stuck", step: "commit" });
  });

  it("is stuck at its merge when the merge failed: its commit is recorded", async () => {
    vi.mocked(missionMerge).mockRejectedValue(new Error("the mission's branch is checked out elsewhere"));
    await setup();
    await settleGroups("chef");
    expect(missionNow().groups).toEqual([{ branch, commit: "abc1234" }]);
    expect(state()).toEqual({ kind: "stuck", step: "merge" });
  });

  it("is merged once a merge took the failed commit or merge again", async () => {
    vi.mocked(missionCommitShared).mockRejectedValue(new Error("index.lock exists"));
    await setup();
    await settleGroups("chef");
    vi.mocked(missionCommitShared).mockResolvedValue(committed);
    vi.mocked(missionMerge).mockRejectedValue(new Error("the mission's branch is checked out elsewhere"));
    await mergeGroups("chef");
    expect(state()).toEqual({ kind: "stuck", step: "merge" });
    vi.mocked(missionMerge).mockResolvedValue(merged);
    await mergeGroups("chef");
    expect(state()).toEqual({ kind: "merged", commit: "abc1234" });
  });

  it("is in conflict, not stuck, when the merge taken again failed on a conflict that stands", async () => {
    vi.mocked(missionMerge).mockResolvedValue({ merge: { kind: "conflict", files: ["docs/a.md"] }, uncommitted: false, head: "c0ffee" });
    await setup();
    await settleGroups("chef");
    vi.mocked(missionMerge).mockRejectedValue(new Error("the mission's branch is checked out elsewhere"));
    await mergeGroups("chef", "n-ares");
    expect(state()).toEqual({ kind: "conflict", files: ["docs/a.md"] });
  });

  it("says what groupsLeft says of it: merged and due leave nobody out, every other state does", async () => {
    await setup();
    expect(state().kind).toBe("due");
    expect(groupsLeft("chef", missionNow())).toEqual([]);
    setMission("chef", { groups: [{ branch, commit: "abc1234" }] });
    expect(state().kind).toBe("committed");
    expect(groupsLeft("chef", missionNow()).map((left) => left.name)).toEqual(["Ares", "Zeus"]);
    setMission("chef", { groups: [{ branch, commit: "abc1234", conflictAt: 5, conflicts: ["docs/a.md"] }] });
    expect(state().kind).toBe("conflict");
    expect(groupsLeft("chef", missionNow()).map((left) => left.name)).toEqual(["Ares", "Zeus"]);
    setMission("chef", { groups: [{ branch, commit: "abc1234", merged: true }] });
    expect(state().kind).toBe("merged");
    expect(groupsLeft("chef", missionNow())).toEqual([]);
  });
});

describe("what the mission panel is told to read again", () => {
  it("is told twice for a group committed and merged with nothing wrong: its commit starts, then ends", async () => {
    await setup();
    await settleGroups("chef");
    expect(missionLiveChanged).toHaveBeenCalledTimes(2);
  });

  it("is told when a commit failed (the commit starts, the group is stuck, the commit ends), and again once a merge took it back", async () => {
    vi.mocked(missionCommitShared).mockRejectedValue(new Error("index.lock exists"));
    await setup();
    await settleGroups("chef");
    expect(missionLiveChanged).toHaveBeenCalledTimes(3);
    // A later settle tries nothing, and says nothing of it: the panel has nothing new to read.
    await settleGroups("chef");
    expect(missionLiveChanged).toHaveBeenCalledTimes(3);
    vi.mocked(missionCommitShared).mockResolvedValue(committed);
    await mergeGroups("chef");
    // Commit starts, the stuck line is taken back, the commit ends.
    expect(missionLiveChanged).toHaveBeenCalledTimes(6);
  });

  it("is told when a merge failed, and not again for the same failure", async () => {
    vi.mocked(missionMerge).mockRejectedValue(new Error("the mission's branch is checked out elsewhere"));
    await setup();
    await settleGroups("chef");
    expect(missionLiveChanged).toHaveBeenCalledTimes(3);
    await mergeGroups("chef");
    // The merge ran again, failed alike, was told once already: it starts and ends, the line it left is the same.
    expect(missionLiveChanged).toHaveBeenCalledTimes(5);
  });

  it("is told when a merge conflicted, and nothing is taken back that was not set", async () => {
    vi.mocked(missionMerge).mockResolvedValue({ merge: { kind: "conflict", files: ["docs/a.md"] }, uncommitted: false, head: "c0ffee" });
    await setup();
    await settleGroups("chef");
    expect(missionLiveChanged).toHaveBeenCalledTimes(2);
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
