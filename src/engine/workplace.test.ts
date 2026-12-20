import { beforeEach, describe, expect, it, vi } from "vitest";
import { workplaceOf } from "./workplace";

const gitWorktree = vi.hoisted(() => vi.fn());
vi.mock("@/ipc/git", () => ({ gitWorktree }));

const MAIN = "C:/Work/example-project";
const FOLDER = "C:/Work/example-project.worktrees/login";
const worktree = (more = {}) => ({ root: FOLDER, branch: "feat/login", linked: true, main: MAIN, ...more });

beforeEach(() => {
  gitWorktree.mockReset();
});

describe("workplaceOf", () => {
  it("puts a chat in a worktree under the project of its main checkout", async () => {
    gitWorktree.mockResolvedValue(worktree());
    await expect(workplaceOf(FOLDER)).resolves.toEqual({ project: MAIN, worktree: { path: FOLDER, branch: "feat/login" } });
  });

  it("leaves any other folder a project of its own", async () => {
    const own = { project: FOLDER, worktree: null };
    for (const found of [null, worktree({ linked: false }), worktree({ main: null }), worktree({ branch: "661702c" }), worktree({ root: "C:/Work/example-project.worktrees" })]) {
      gitWorktree.mockResolvedValue(found);
      await expect(workplaceOf(FOLDER)).resolves.toEqual(own);
    }
    gitWorktree.mockImplementation(() => Promise.reject(new Error("no git")));
    await expect(workplaceOf(FOLDER)).resolves.toEqual(own);
  });
});
