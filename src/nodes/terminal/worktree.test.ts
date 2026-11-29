// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { TerminalPayload } from "@/nodes/types";
import { agentFolder, forgetWorktrees, readWorktree, WORKTREE_POLL_MS, worktreeName } from "./worktree";

const batman: TerminalPayload = { title: "", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "" };
const auth = { root: "C:/code/.claude/worktrees/auth", branch: "auth", linked: true };

let asked: string[];
beforeEach(() => {
  forgetWorktrees();
  asked = [];
  mockIPC((command, args) => {
    if (command !== "git_worktree") return undefined;
    asked.push((args as { path: string }).path);
    return auth;
  });
});
afterEach(() => clearMocks());

describe("readWorktree", () => {
  it("runs git once a while for a folder, however many agents work there", async () => {
    expect(await Promise.all([readWorktree("C:/code", 0), readWorktree("C:/code", 10)])).toEqual([auth, auth]);
    expect(asked).toEqual(["C:/code"]);
    await readWorktree("C:/code", WORKTREE_POLL_MS);
    expect(asked).toEqual(["C:/code", "C:/code"]);
  });

  it("reads null when git fails or answers nothing", async () => {
    mockIPC(() => {
      throw new Error("git not found");
    });
    expect(await readWorktree("C:/a", 0)).toBeNull();
    mockIPC(() => undefined);
    expect(await readWorktree("C:/b", 0)).toBeNull();
  });
});

describe("agentFolder", () => {
  it("is where its Claude says it works, else its running process's folder, else its own", () => {
    const moved = { ...batman, cwd: "C:/web", launched: { cwd: "C:/code", shell: "default", command: "", model: "", effort: "", permission: "", accountId: "" } };
    expect(agentFolder(moved, "C:/code/.claude/worktrees/auth", true)).toBe("C:/code/.claude/worktrees/auth");
    expect(agentFolder(moved, null, true)).toBe("C:/code");
    expect(agentFolder(moved, null, false)).toBe("C:/web");
    expect(agentFolder(batman, null, true)).toBe("C:/code");
  });
});

describe("worktreeName", () => {
  it("is its top folder's name, whichever way the slashes go", () => {
    expect(worktreeName(auth)).toBe("auth");
    expect(worktreeName({ ...auth, root: "D:\\work\\api\\" })).toBe("api");
    expect(worktreeName({ ...auth, root: "/" })).toBe("/");
  });
});
