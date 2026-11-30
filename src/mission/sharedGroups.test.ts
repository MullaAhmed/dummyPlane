// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { terminalStatusStore } from "@/store/terminalStatus";
import { NEW_MISSION, type Member, type Mission, type PlanRole, type QueuedTask, type SubTask } from "./mission";
import {
  awaitsGroup,
  commitEnds,
  commitStarts,
  countsMerged,
  groupHeld,
  groupKeyOf,
  groupMessage,
  groupsOf,
  openGroupFor,
  teammateAtWork,
  uncommittedGroups,
  underFolder,
} from "./sharedGroups";

/**
 * A shared role's worktree (docs/design/fleets.md, "The switches, as built", 7b): its agents of one phase are one group,
 * which dummyPlane commits and merges once none of them is at work and none of its tasks waits. What the rest of the
 * mission reads of it, from the mission alone.
 */

vi.mock("@excalidraw/excalidraw", () => ({}));

const AUDITOR: PlanRole = { name: "Auditor", shared: true };
const WRITER: PlanRole = { name: "Writer", shared: true };
const JOURNEY: PlanRole = { name: "Journey", maxAtOnce: 2 };
const BRANCH = "dummyplane/x-ares";
const WORKTREE = "C:/w/ares";
const report = (summary = "Done", extra: Partial<NonNullable<Member["report"]>> = {}): NonNullable<Member["report"]> => ({ summary, status: "termine", at: 100, ...extra });

const sub = (title: string, extra: Partial<SubTask> = {}): SubTask => ({ title, brief: `Do ${title}`, budgetMin: 10, agent: "nouveau", ...extra });
const queued = (title: string, extra: Partial<QueuedTask> = {}): QueuedTask => ({ title, brief: `Do ${title}`, budgetMin: 10, ...extra });
const member = (name: string, task: string, extra: Partial<Member> = {}): Member => ({
  nodeId: `n-${name.toLowerCase()}`, name, task, budgetMin: 10, linked: false, branch: `dummyplane/x-${name.toLowerCase()}`, worktree: `C:/w/${name.toLowerCase()}`, ...extra,
});
/** A member of the group on BRANCH: it shares the first one's worktree and branch. */
const inGroup = (name: string, task: string, extra: Partial<Member> = {}) => member(name, task, { shared: true, branch: BRANCH, worktree: WORKTREE, ...extra });
const mission = (extra: Partial<Mission> = {}): Mission => ({ ...NEW_MISSION, state: "en_cours", maxAgents: 4, ...extra });

const auditPlan = [
  sub("Audit auth", { role: AUDITOR, phase: "Audit" }),
  sub("Audit api", { role: AUDITOR, phase: "Audit" }),
  sub("Write notes", { role: WRITER, phase: "Audit" }),
  sub("Audit later", { role: AUDITOR, phase: "Review" }),
];
/** Ares and Zeus audit in one worktree; the plan holds their tasks and others of the same role. */
const audit = (extra: Partial<Mission> = {}, ares: Partial<Member> = {}, zeus: Partial<Member> = {}) =>
  mission({ plan: auditPlan, members: [inGroup("Ares", "Audit auth", ares), inGroup("Zeus", "Audit api", zeus)], ...extra });
const group = (m: Mission) => {
  const found = groupsOf(m)[0];
  if (!found) throw new Error("no group");
  return found;
};

const held: string[] = [];
afterEach(() => {
  for (const worktree of held.splice(0)) commitEnds(worktree);
  terminalStatusStore.setState({ statuses: {} });
});

describe("a group key", () => {
  it("is the role and the phase of a shared role's task, the phase empty on a type without phases", () => {
    expect(groupKeyOf({ role: AUDITOR })).toEqual({ role: "Auditor", phase: "" });
    expect(groupKeyOf({ role: AUDITOR, phase: "Audit" })).toEqual({ role: "Auditor", phase: "Audit" });
  });

  it("is none for a role that keeps its own worktree, or a task with no role", () => {
    expect(groupKeyOf({ role: JOURNEY, phase: "Audit" })).toBeUndefined();
    expect(groupKeyOf({ role: { name: "Auditor" } })).toBeUndefined();
    expect(groupKeyOf({ phase: "Audit" })).toBeUndefined();
    expect(groupKeyOf({})).toBeUndefined();
  });
});

describe("the groups of a mission", () => {
  it("makes one group of the shared members on one branch, in the order they joined, named after the first", () => {
    const groups = groupsOf(audit());
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ branch: BRANCH, worktree: WORKTREE, key: { role: "Auditor", phase: "Audit" }, owner: "Ares" });
    expect(groups[0].members.map((m) => m.name)).toEqual(["Ares", "Zeus"]);
    expect(groups[0].record).toBeUndefined();
  });

  it("names the agent its first member took the worktree over from as its owner", () => {
    const [found] = groupsOf(audit({}, { worktreeOf: "Odin" }));
    expect(found.owner).toBe("Odin");
  });

  it("attaches what became of it, from the mission's records by branch", () => {
    const record = { branch: BRANCH, commit: "abc1234" };
    expect(groupsOf(audit({ groups: [{ branch: "dummyplane/other", commit: "ffff", merged: true }, record] }))[0].record).toEqual(record);
  });

  it("is one group per branch: a second worktree of the same role and phase is another group", () => {
    const other = { branch: "dummyplane/x-hera", worktree: "C:/w/hera" };
    const m = audit({}, {}, {});
    m.members.push(inGroup("Hera", "Write notes", other), inGroup("Apollo", "Audit later", { branch: "dummyplane/x-apollo", worktree: "C:/w/apollo" }));
    const groups = groupsOf(m);
    expect(groups.map((g) => [g.branch, g.members.map((x) => x.name)])).toEqual([
      [BRANCH, ["Ares", "Zeus"]],
      ["dummyplane/x-hera", ["Hera"]],
      ["dummyplane/x-apollo", ["Apollo"]],
    ]);
    expect(groups.map((g) => g.key)).toEqual([
      { role: "Auditor", phase: "Audit" },
      { role: "Writer", phase: "Audit" },
      { role: "Auditor", phase: "Review" },
    ]);
  });

  it("has none for an agent on its own worktree, nor for a shared member whose task is not in the plan", () => {
    const m = mission({ plan: auditPlan, members: [member("Robin", "Audit auth"), inGroup("Ares", "Gone from the plan")] });
    expect(groupsOf(m)).toEqual([]);
    expect(groupsOf(mission({ members: [inGroup("Ares", "Audit auth")] }))).toEqual([]);
  });

  it("has none for a shared member whose task belongs to a role that keeps its own worktree", () => {
    expect(groupsOf(mission({ plan: [sub("Journey one", { role: JOURNEY })], members: [inGroup("Ares", "Journey one")] }))).toEqual([]);
  });
});

describe("the group a task starts in", () => {
  const next = { role: AUDITOR, phase: "Audit" };

  it("is the open group of its role and phase, case and accents aside", () => {
    const m = audit();
    expect(openGroupFor(m, next)?.branch).toBe(BRANCH);
    expect(openGroupFor(m, { role: { name: " auditor ", shared: true }, phase: "AUDIT" })?.branch).toBe(BRANCH);
    const accented = mission({ plan: [sub("Etude", { role: { name: "Étudiant", shared: true }, phase: "Étude" })], members: [inGroup("Ares", "Etude")] });
    expect(openGroupFor(accented, { role: { name: "etudiant", shared: true }, phase: "etude" })?.branch).toBe(BRANCH);
  });

  it("is none for another phase or another role", () => {
    const m = audit();
    expect(openGroupFor(m, { role: AUDITOR, phase: "Review" })).toBeUndefined();
    expect(openGroupFor(m, { role: AUDITOR })).toBeUndefined();
    expect(openGroupFor(m, { role: WRITER, phase: "Audit" })).toBeUndefined();
  });

  it("is none once its commit is recorded: the next task opens a new group", () => {
    expect(openGroupFor(audit({ groups: [{ branch: BRANCH, commit: "abc1234" }] }), next)).toBeUndefined();
    expect(openGroupFor(audit({ groups: [{ branch: BRANCH, commit: "", merged: true }] }), next)).toBeUndefined();
  });

  it("is none while its commit is under way, and open again once that ends", () => {
    const m = audit();
    commitStarts(WORKTREE);
    held.push(WORKTREE);
    expect(openGroupFor(m, next)).toBeUndefined();
    commitEnds(WORKTREE);
    expect(openGroupFor(m, next)?.branch).toBe(BRANCH);
  });

  it("is none for a task of a role with its own worktree, or with no role", () => {
    const m = audit();
    expect(openGroupFor(m, { role: JOURNEY, phase: "Audit" })).toBeUndefined();
    expect(openGroupFor(m, { phase: "Audit" })).toBeUndefined();
  });

  it("is none once one of its members was cleaned up: its worktree is gone", () => {
    expect(openGroupFor(audit({}, {}, { cleanedUp: true }), next)).toBeUndefined();
  });
});

describe("whether a task counts as merged", () => {
  it("is never so for a shared member while its group has no record, whatever its own record says", () => {
    const m = audit({}, { merged: true });
    expect(countsMerged(m, m.members[0])).toBe(false);
  });

  it("is not so for a shared member whose group is recorded but not merged yet", () => {
    const m = audit({ groups: [{ branch: BRANCH, commit: "abc1234" }] }, { merged: true });
    expect(countsMerged(m, m.members[0])).toBe(false);
    expect(countsMerged({ ...m, groups: [{ branch: BRANCH, commit: "abc1234", conflictAt: 5 }] }, m.members[0])).toBe(false);
  });

  it("is so once the record says its group was merged, for each of its members", () => {
    const m = audit({ groups: [{ branch: BRANCH, commit: "abc1234", merged: true }] });
    expect(m.members.map((x) => countsMerged(m, x))).toEqual([true, true]);
  });

  it("reads another branch's record for no one but its own members", () => {
    const m = audit({ groups: [{ branch: "dummyplane/x-hera", commit: "abc1234", merged: true }] });
    expect(countsMerged(m, m.members[0])).toBe(false);
  });

  it("reads the member's own record for an agent on its own worktree", () => {
    const m = mission({ members: [member("Robin", "Audit auth"), member("Hera", "Audit api", { merged: true })], groups: [{ branch: "dummyplane/x-robin", commit: "abc1234", merged: true }] });
    expect(m.members.map((x) => countsMerged(m, x))).toEqual([false, true]);
  });
});

describe("a shared member that waits for its group", () => {
  it("awaits it until the group's commit is recorded, and not once it is, merged or not", () => {
    const m = audit();
    expect(awaitsGroup(m, m.members[0])).toBe(true);
    expect(awaitsGroup({ ...m, groups: [{ branch: BRANCH, commit: "abc1234" }] }, m.members[0])).toBe(false);
    expect(awaitsGroup({ ...m, groups: [{ branch: BRANCH, commit: "abc1234", merged: true }] }, m.members[0])).toBe(false);
  });

  it("is no one's but a shared member's: an agent on its own worktree waits for no group", () => {
    const m = mission({ members: [member("Robin", "Audit auth")] });
    expect(awaitsGroup(m, m.members[0])).toBe(false);
  });

  it("has a teammate at work while one of its group has not reported", () => {
    const m = audit({}, { report: report() });
    expect(teammateAtWork(m, m.members[0])).toBe(true);
  });

  it("has none once every member reported, handed its task over or was left by next_task", () => {
    const reported = audit({}, { report: report() }, { report: report() });
    expect(teammateAtWork(reported, reported.members[0])).toBe(false);
    const handed = audit({}, { report: report() }, { handedTo: "Hera" });
    expect(teammateAtWork(handed, handed.members[0])).toBe(false);
    const left = audit({}, { report: report() }, { abandoned: true });
    expect(teammateAtWork(left, left.members[0])).toBe(false);
  });

  it("has none for an agent on its own worktree, nor for one whose group the plan lost", () => {
    const own = mission({ plan: auditPlan, members: [member("Robin", "Audit auth"), member("Hera", "Audit api")] });
    expect(teammateAtWork(own, own.members[0])).toBe(false);
    const lost = mission({ plan: auditPlan, members: [inGroup("Ares", "Gone from the plan")] });
    expect(teammateAtWork(lost, lost.members[0])).toBe(false);
  });
});

describe("what holds a group from its commit", () => {
  const ofAuditor = (title: string, extra: Partial<QueuedTask> = {}) => queued(title, { role: AUDITOR, phase: "Audit", ...extra });

  it("is a member with no report, named, and nothing else", () => {
    const m = audit({}, { report: report() });
    expect(groupHeld(m, group(m), [], true)).toEqual({ atWork: ["Zeus"], undecided: [], coming: [] });
    const both = audit();
    expect(groupHeld(both, group(both), [], true)).toEqual({ atWork: ["Ares", "Zeus"], undecided: [], coming: [] });
  });

  it("is a member whose terminal stopped without a report, as much as one at work: its relaunch goes on in the worktree", () => {
    terminalStatusStore.getState().set("n-zeus", { state: "stopped" });
    const m = audit({}, { report: report() });
    expect(groupHeld(m, group(m), [], true)).toEqual({ atWork: ["Zeus"], undecided: [], coming: [] });
  });

  it("is a member that reported blocked or failed and nobody decided on: its runner may answer it, and it goes on in the worktree", () => {
    for (const status of ["bloque", "echec"] as const) {
      const m = audit({}, { report: report() }, { report: report("Cannot go on", { status }) });
      expect(groupHeld(m, group(m), [], true)).toEqual({ atWork: [], undecided: ["Zeus"], coming: [] });
      expect(teammateAtWork(m, m.members[0])).toBe(true);
    }
    // Decided: handed over, left to a new agent, or recorded done by a merge naming it.
    for (const decided of [{ handedTo: "Hera" }, { abandoned: true }, { report: report("Recorded") }] satisfies Partial<Member>[]) {
      const m = audit({}, { report: report() }, { report: report("Cannot go on", { status: "bloque" }), ...decided });
      expect(groupHeld(m, group(m), [], true)).toBeNull();
    }
  });

  it("is not a member that handed its task over, or was left by next_task", () => {
    const handed = audit({}, { report: report() }, { handedTo: "Hera" });
    expect(groupHeld(handed, group(handed), [], true)).toBeNull();
    const left = audit({}, { report: report() }, { abandoned: true });
    expect(groupHeld(left, group(left), [], true)).toBeNull();
  });

  it("is nothing once every member reported", () => {
    const m = audit({}, { report: report() }, { report: report() });
    expect(groupHeld(m, group(m), [], true)).toBeNull();
    expect(groupHeld({ ...m, queue: [queued("Other", { role: JOURNEY })] }, group(m), ["Other"], true)).toBeNull();
  });

  it("is a seat held for a task of its role and phase: a queued one, and a reassign's new agent for a task of the plan", () => {
    const m = audit({ queue: [ofAuditor("Audit docs")] }, { report: report() }, { report: report() });
    expect(groupHeld(m, group(m), ["Audit docs"], true)).toEqual({ atWork: [], undecided: [], coming: ["Audit docs"] });
    // A reassign holds its seat as `reassign:<title>`: the title is a task of the plan, here the one its old agent held.
    const reassigned = audit({}, { report: report() }, { report: report() });
    expect(groupHeld(reassigned, group(reassigned), ["reassign:Audit api"], true)).toEqual({ atWork: [], undecided: [], coming: ["Audit api"] });
  });

  it("is not a seat held for a task of another role or phase, or for a title no task bears", () => {
    const m = audit({ queue: [queued("Other phase", { role: AUDITOR, phase: "Review" }), queued("Other role", { role: WRITER, phase: "Audit" }), queued("Own", { role: JOURNEY })] }, { report: report() }, { report: report() });
    expect(groupHeld(m, group(m), ["Other phase", "Other role", "Own", "reassign:Audit later", "reassign:Write notes", "Nobody's"], true)).toBeNull();
  });

  it("is a queued task of its role and phase, named once, even when a seat is held for it too", () => {
    const m = audit({ queue: [ofAuditor("Audit docs"), ofAuditor("Audit tests")] }, { report: report() }, { report: report() });
    expect(groupHeld(m, group(m), [], true)).toEqual({ atWork: [], undecided: [], coming: ["Audit docs", "Audit tests"] });
    expect(groupHeld(m, group(m), ["Audit docs"], true)).toEqual({ atWork: [], undecided: [], coming: ["Audit docs", "Audit tests"] });
  });

  it("is not a queued task of another role or phase, or of a role with its own worktree", () => {
    const m = audit({ queue: [queued("Later", { role: AUDITOR, phase: "Review" }), queued("Notes", { role: WRITER, phase: "Audit" }), queued("Own", { role: JOURNEY }), queued("Plain")] }, { report: report() }, { report: report() });
    expect(groupHeld(m, group(m), [], true)).toBeNull();
  });

  it("is not a queued task that waits for one of the group's own tasks: only this commit would merge it", () => {
    const m = audit({ queue: [ofAuditor("Audit docs", { waitsFor: ["Audit auth"] })] }, { report: report() }, { report: report() });
    expect(groupHeld(m, group(m), [], true)).toBeNull();
    // Case and accents aside, as the queue reads a title.
    const spelled = audit({ queue: [ofAuditor("Audit docs", { waitsFor: [" audit AUTH "] })] }, { report: report() }, { report: report() });
    expect(groupHeld(spelled, group(spelled), [], true)).toBeNull();
  });

  it("is not a queued task that waits for the group's task through other queued tasks", () => {
    const m = audit(
      { queue: [ofAuditor("Audit docs", { waitsFor: ["Prepare"] }), queued("Prepare", { role: JOURNEY, waitsFor: ["Check"] }), queued("Check", { waitsFor: ["Audit api"] })] },
      { report: report() },
      { report: report() },
    );
    expect(groupHeld(m, group(m), [], true)).toBeNull();
  });

  it("is a queued task that waits for another queued task which does not wait for the group", () => {
    const m = audit({ queue: [ofAuditor("Audit docs", { waitsFor: ["Prepare"] }), queued("Prepare", { role: JOURNEY })] }, { report: report() }, { report: report() });
    expect(groupHeld(m, group(m), [], true)).toEqual({ atWork: [], undecided: [], coming: ["Audit docs"] });
  });

  it("is no queued task while the queue is shut (a night winding down), but still a member at work, and a seat already held", () => {
    const m = audit({ queue: [ofAuditor("Audit docs")] }, { report: report() }, { report: report() });
    expect(groupHeld(m, group(m), [], false)).toBeNull();
    expect(groupHeld(m, group(m), ["Audit docs"], false)).toEqual({ atWork: [], undecided: [], coming: ["Audit docs"] });
    const working = audit({ queue: [ofAuditor("Audit docs")] }, { report: report() });
    expect(groupHeld(working, group(working), [], false)).toEqual({ atWork: ["Zeus"], undecided: [], coming: [] });
  });
});

describe("the message of a group's commit", () => {
  const done = { report: report("Found three weak spots in the login.", { check: "Open docs/audits/auth.md" }) };
  const message = (m: Mission) => groupMessage(group(m));

  it("names the group and its agents first, then each agent's task with its report and what it leaves to check", () => {
    const m = audit({}, done, { report: report("The API is clean.") });
    expect(message(m)).toBe(
      [
        "Auditor (Audit): shared worktree of Ares, Zeus",
        "Ares: Audit auth\nFound three weak spots in the login.\nTo check by hand: Open docs/audits/auth.md",
        "Zeus: Audit api\nThe API is clean.",
      ].join("\n\n"),
    );
  });

  it("puts no brackets on a group of a type without phases", () => {
    const m = mission({ plan: [sub("Audit auth", { role: AUDITOR }), sub("Audit api", { role: AUDITOR })], members: [inGroup("Ares", "Audit auth", done), inGroup("Zeus", "Audit api")] });
    expect(message(m).split("\n")[0]).toBe("Auditor: shared worktree of Ares, Zeus");
  });

  it("is a bare line for an agent that has not reported, and one line for a task spread over several", () => {
    const m = mission({ plan: [sub("Audit auth\nand the rest", { role: AUDITOR })], members: [inGroup("Ares", "Audit auth\nand the rest")] });
    expect(message(m)).toBe("Auditor: shared worktree of Ares\n\nAres: Audit auth and the rest");
  });

  it("names no branch and carries no trailer", () => {
    const text = message(audit({}, done, { report: report("The API is clean.") }));
    expect(text).not.toContain("dummyplane/");
    expect(text).not.toContain(BRANCH);
    expect(text).not.toMatch(/Co-Authored-By/i);
  });
});

describe("where a file lies against a folder", () => {
  it("is under it when inside, and the folder itself counts", () => {
    expect(underFolder("docs/audits/auth/a.md", "docs/audits/auth")).toBe(true);
    expect(underFolder("docs/audits/auth/deep/er/b.md", "docs/audits/auth")).toBe(true);
    expect(underFolder("docs/audits/auth", "docs/audits/auth")).toBe(true);
  });

  it("is not under a sibling folder that shares its prefix, nor a folder elsewhere", () => {
    expect(underFolder("docs/audits/authx/a.md", "docs/audits/auth")).toBe(false);
    expect(underFolder("docs/audits/auth.md", "docs/audits/auth")).toBe(false);
    expect(underFolder("src/app.ts", "docs/audits/auth")).toBe(false);
    expect(underFolder("docs/audits", "docs/audits/auth")).toBe(false);
  });

  it("reads backslashes, a leading ./ and a trailing slash as the plain path", () => {
    expect(underFolder("docs\\audits\\auth\\a.md", "docs/audits/auth")).toBe(true);
    expect(underFolder("./docs/audits/auth/a.md", "docs/audits/auth")).toBe(true);
    expect(underFolder("docs/audits/auth/a.md", "./docs/audits/auth/")).toBe(true);
    expect(underFolder(".\\docs\\audits\\auth\\a.md", "docs\\audits\\auth\\")).toBe(true);
    expect(underFolder("docs\\audits\\authx\\a.md", "docs\\audits\\auth")).toBe(false);
  });

  it("counts every file as under when there is no folder", () => {
    expect(underFolder("anything/at/all.md", "")).toBe(true);
    expect(underFolder("root.md", "")).toBe(true);
    expect(underFolder("anything/at/all.md", "./")).toBe(true);
  });
});

describe("the shared worktrees a clean-up keeps", () => {
  const why = (names: string) => `left as it is: ${names}`;

  it("lists the worktree of each group dummyPlane did not commit, naming its agents", () => {
    const m = audit();
    m.members.push(inGroup("Hera", "Write notes", { branch: "dummyplane/x-hera", worktree: "C:/w/hera" }));
    expect(uncommittedGroups(m, why)).toEqual([
      { path: WORKTREE, why: "left as it is: Ares, Zeus" },
      { path: "C:/w/hera", why: "left as it is: Hera" },
    ]);
  });

  it("lists none that has a record, merged or not", () => {
    const m = audit({ groups: [{ branch: BRANCH, commit: "abc1234" }] });
    m.members.push(inGroup("Hera", "Write notes", { branch: "dummyplane/x-hera", worktree: "C:/w/hera" }));
    expect(uncommittedGroups(m, why)).toEqual([{ path: "C:/w/hera", why: "left as it is: Hera" }]);
    expect(uncommittedGroups({ ...m, groups: [...(m.groups ?? []), { branch: "dummyplane/x-hera", commit: "", merged: true }] }, why)).toEqual([]);
  });

  it("lists none for a mission with no shared worktree", () => {
    expect(uncommittedGroups(mission({ plan: auditPlan, members: [member("Robin", "Audit auth")] }), why)).toEqual([]);
  });
});
