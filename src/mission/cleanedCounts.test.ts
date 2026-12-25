import { describe, expect, it } from "vitest";
import { messages } from "@/i18n";
import { missionMessages } from "./messages";
import { keptLines, planOf, reasonsOf, removedCounts } from "./cleanedCounts";

describe("what a clean-up says, as counts (audit 3 F-11)", () => {
  it("counts the worktrees and the branches among the names removed", () => {
    expect(removedCounts(["auth-batman", "auth", "dummyplane/auth-batman", "dummyplane/auth"])).toEqual({ worktrees: 2, branches: 2 });
    expect(removedCounts([])).toEqual({ worktrees: 0, branches: 0 });
  });

  it("says each reason once, in order, and none for an entry without one", () => {
    expect(reasonsOf(["a (a terminal is open)", "b (2 commits not on main)", "c (a terminal is open)", "d"])).toBe("a terminal is open, 2 commits not on main");
    expect(reasonsOf([])).toBe("");
  });

  it("reads a toast's line from the counts: nothing, one kind, both", () => {
    const m = messages(missionMessages);
    expect(m.cleanedRemoved(0, 0)).toBe("Nothing removed");
    expect(m.cleanedRemoved(5, 0)).toBe("5 worktrees removed");
    expect(m.cleanedRemoved(1, 1)).toBe("1 worktree and 1 branch removed");
    expect(m.cleanedKept(2, "open terminal, unmerged commits")).toBe("2 kept (open terminal, unmerged commits)");
    expect(m.cleanedKept(1, "")).toBe("1 kept");
  });
});

describe("what the leftovers' question promises, counted", () => {
  const wt = (name: string, over: object = {}) => ({ name, path: `C:/w/${name}`, branch: `dummyplane/${name}`, wip: false, moves: [], moveCount: 0, gone: false, ...over });

  it("counts what goes (and how much of it holds work to save) and what stays with why", () => {
    const plan = planOf({
      worktrees: [wt("a", { wip: true, moves: [".env"], moveCount: 1 }), wt("b"), wt("c", { kept: "a terminal is open" })],
      branches: [{ name: "dummyplane/a", head: "1" }, { name: "dummyplane/c", head: "2", kept: "2 commits not on main" }],
      trash: ["web"],
    });
    expect(plan).toEqual({ worktrees: 2, wip: 1, branches: 1, folders: 1, aside: true, keptWorktrees: 1, worktreeReasons: "a terminal is open", keptBranches: 1, branchReasons: "2 commits not on main" });
  });

  it("is said in the future, outcome first, the way the finding wrote it", () => {
    const t = messages(missionMessages).leftovers;
    expect(t.removes({ worktrees: 1, wip: 1, branches: 1, folders: 0, target: "main" })).toBe("Removes 1 worktree (its changes saved as a WIP commit) and 1 branch already on main.");
    expect(t.removes({ worktrees: 3, wip: 2, branches: 0, folders: 0, target: "main" })).toBe("Removes 3 worktrees (2 with changes saved as WIP commits).");
    expect(t.keeps({ worktrees: 1, worktreeReasons: "a terminal is open", branches: 1, branchReasons: "2 commits not on main" })).toBe("Keeps 1 worktree (a terminal is open) and 1 branch (2 commits not on main).");
    expect(t.keeps({ worktrees: 0, worktreeReasons: "", branches: 0, branchReasons: "" })).toBe("");
    expect(t.cleanCount(2, 1, 0)).toBe("Clean up 2 worktrees, 1 branch");
    expect(t.cleanCount(0, 0, 0)).toBe("Clean up");
  });
});

describe("keptLines", () => {
  it("counts WIP commits, says a kept ref whole with its command, and names the folders by path", () => {
    const words = { cleanedSaved: (n: number) => `${n} WIP`, cleanedMoved: (folders: readonly string[]) => `in ${folders.join(", ")}` };
    const ref = "1 commits only a's history held, kept under refs/dummyplane/kept/a/0123: bring back with git branch rescued-a-0123 refs/dummyplane/kept/a/0123";
    expect(keptLines(["dummyplane/b (abc)", ref], [{ folder: "C:\\p.worktrees\\.kept\\a" }], words)).toEqual(["1 WIP", ref, "in C:/p.worktrees/.kept/a"]);
    expect(keptLines([], [], words)).toEqual([]);
  });
});
