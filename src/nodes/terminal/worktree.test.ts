// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { agentFolder, forgetWorktrees, keepWorkplace, readWorktree, WORKTREE_POLL_MS, workplaceOf, worktreeName } from "./worktree";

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

describe("where its calls say it works", () => {
  const worksIn = { folder: "C:/code.worktrees/auth", sessionId: "s1" };

  it("holds for the conversation that went there, not for a new one; a chat has only one", () => {
    expect(workplaceOf(batman)).toBeNull();
    expect(workplaceOf({ ...batman, sessionId: "s1", worksIn })).toBe("C:/code.worktrees/auth");
    expect(workplaceOf({ ...batman, sessionId: "s2", worksIn })).toBeNull();
    const chat = { ...batman, engine: { threadId: "t1", model: "claude-sonnet-5-5" }, worksIn: { folder: worksIn.folder } };
    expect(workplaceOf(chat)).toBe("C:/code.worktrees/auth");
  });

  it("is kept with the node, and the node is not written again for the same place", async () => {
    await nodesStore.getState().create("batman", { workspaceId: "w1", kind: "terminal", payload: { ...batman, sessionId: "s1" } });
    const kept = () => nodesStore.getState().nodes.batman;
    keepWorkplace({ nodeId: "batman", ...worksIn });
    const first = kept();
    expect(first!.payload).toMatchObject({ worksIn });
    keepWorkplace({ nodeId: "batman", ...worksIn });
    expect(kept()).toBe(first);
    keepWorkplace({ nodeId: "batman", folder: "C:/code", sessionId: null });
    expect((kept()!.payload as TerminalPayload).worksIn).toEqual({ folder: "C:/code" });
    // An agent whose canvas was not read yet has no node to keep it with.
    expect(() => keepWorkplace({ nodeId: "nobody", ...worksIn })).not.toThrow();
  });
});

describe("worktreeName", () => {
  it("is its top folder's name, whichever way the slashes go", () => {
    expect(worktreeName(auth)).toBe("auth");
    expect(worktreeName({ ...auth, root: "D:\\work\\api\\" })).toBe("api");
    expect(worktreeName({ ...auth, root: "/" })).toBe("/");
  });
});
