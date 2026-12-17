// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { NEW_MISSION, type Member, type Mission, type PlanRole, type SubTask } from "./mission";
import { taskIn, waitingOn, waitState } from "./waits";

/**
 * A task that waits for others (`waitsFor`): done and in the mission's branch. A shared role's task (docs/design/fleets.md,
 * "The switches, as built", 7b) is in only once its group was merged, whatever its agent's own record says.
 */

vi.mock("@excalidraw/excalidraw", () => ({}));

const AUDITOR: PlanRole = { name: "Auditor", shared: true };
const BRANCH = "dummyplane/x-ares";
const done = { summary: "Done", status: "termine" as const, at: 100 };
const sub = (title: string, extra: Partial<SubTask> = {}): SubTask => ({ title, brief: `Do ${title}`, budgetMin: 10, agent: "nouveau", ...extra });
const member = (name: string, task: string, extra: Partial<Member> = {}): Member => ({
  nodeId: `n-${name.toLowerCase()}`, name, task, budgetMin: 10, linked: false, branch: `dummyplane/x-${name.toLowerCase()}`, worktree: `C:/w/${name.toLowerCase()}`, ...extra,
});
const inGroup = (name: string, task: string, extra: Partial<Member> = {}) => member(name, task, { shared: true, branch: BRANCH, worktree: "C:/w/ares", ...extra });
const mission = (extra: Partial<Mission> = {}): Mission => ({ ...NEW_MISSION, state: "en_cours", maxAgents: 4, ...extra });

/** Ares and Zeus audit in one worktree, both done; their branch's record is `groups`. */
const audit = (groups: Mission["groups"], own: Partial<Member> = {}): Mission =>
  mission({
    plan: [sub("Audit auth", { role: AUDITOR }), sub("Audit api", { role: AUDITOR })],
    members: [inGroup("Ares", "Audit auth", { report: done, ...own }), inGroup("Zeus", "Audit api", { report: done, ...own })],
    ...(groups ? { groups } : {}),
  });

describe("a task that is done and in the mission's branch", () => {
  it("is not so for a shared member whose group is not merged, though its own record says merged", () => {
    const m = audit(undefined, { merged: true });
    expect(taskIn(m, "Audit auth")).toBe(false);
    expect(taskIn(m, "Audit api")).toBe(false);
  });

  it("is not so while its group's commit is recorded but its merge is not, nor after a conflict", () => {
    expect(taskIn(audit([{ branch: BRANCH, commit: "abc1234" }], { merged: true }), "Audit auth")).toBe(false);
    expect(taskIn(audit([{ branch: BRANCH, commit: "abc1234", conflictAt: 5 }], { merged: true }), "Audit auth")).toBe(false);
  });

  it("is so once its group was merged, for each of its tasks, whatever the member's own record says", () => {
    const m = audit([{ branch: BRANCH, commit: "abc1234", merged: true }]);
    expect(taskIn(m, "Audit auth")).toBe(true);
    expect(taskIn(m, "Audit api")).toBe(true);
    expect(taskIn(m, "audit AUTH")).toBe(true);
  });

  it("is so for a group that held nothing to commit, once merged as empty", () => {
    expect(taskIn(audit([{ branch: BRANCH, commit: "", merged: true }]), "Audit auth")).toBe(true);
  });

  it("is not so for a shared task whose agent did not report done, even in a merged group", () => {
    const m = audit([{ branch: BRANCH, commit: "abc1234", merged: true }], { report: { ...done, status: "bloque" } });
    expect(taskIn(m, "Audit auth")).toBe(false);
  });

  it("is not so for a task its agent handed over, even in a merged group", () => {
    const m = audit([{ branch: BRANCH, commit: "abc1234", merged: true }], { handedTo: "Hera" });
    expect(taskIn(m, "Audit auth")).toBe(false);
  });

  it("is unchanged for an agent on its own worktree: its own merge decides, a group's record does not", () => {
    const m = mission({ members: [member("Robin", "Audit auth", { report: done, merged: true }), member("Hera", "Audit api", { report: done })], groups: [{ branch: "dummyplane/x-hera", commit: "abc1234", merged: true }] });
    expect(taskIn(m, "Audit auth")).toBe(true);
    expect(taskIn(m, "Audit api")).toBe(false);
  });

  // A shared lane's agent goes on in its group's worktree (lanes, 2026-12-17): what it finished before is in once the
  // group is merged, not before.
  it("is so for a task a shared agent finished before taking another once its group is merged", () => {
    const m = mission({ members: [inGroup("Ares", "Audit auth", { report: done, done: ["Audit earlier"] })] });
    expect(taskIn(m, "Audit earlier")).toBe(false);
    expect(taskIn({ ...m, groups: [{ branch: BRANCH, commit: "abc1234", merged: true }] }, "Audit earlier")).toBe(true);
  });
});

describe("a task that waits for a shared role's task", () => {
  const waiting = { waitsFor: ["Audit auth", "Audit api"] };

  it("waits until the group is merged, though its agents reported done", () => {
    expect(waitingOn(audit(undefined, { merged: true }), waiting)).toEqual(["Audit auth", "Audit api"]);
    expect(waitingOn(audit([{ branch: BRANCH, commit: "abc1234" }]), waiting)).toEqual(["Audit auth", "Audit api"]);
    expect(waitingOn(audit([{ branch: BRANCH, commit: "abc1234", merged: true }]), waiting)).toEqual([]);
  });

  it("finds the task done and unmerged, then done", () => {
    expect(waitState(audit(undefined), "Audit auth")).toBe("unmerged");
    expect(waitState(audit([{ branch: BRANCH, commit: "abc1234", merged: true }]), "Audit auth")).toBe("done");
  });
});
