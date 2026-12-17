// @vitest-environment happy-dom
import { mockIPC } from "@tauri-apps/api/mocks";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import { canvasStore } from "@/canvas/canvasStore";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { answer } from "./router";

vi.mock("@excalidraw/excalidraw", () => ({}));

const call = async (nodeId: string, args: Record<string, unknown>) => {
  const result = (await answer({ callId: 1, nodeId, method: "tools/call", params: { name: "make_worktree", arguments: args } })) as { content: { text: string }[]; isError?: boolean };
  return { text: result.content[0].text, refused: result.isError === true };
};

const made: unknown[] = [];
let refusal: string | null = null;

beforeAll(async () => {
  mockIPC((command, args) => {
    if (command !== "worktree_make") return undefined;
    if (refusal) throw { kind: "invalidInput", message: refusal };
    made.push(args);
    return { path: "C:\\code.worktrees\\login", branch: "feat/login", commit: "abc1234" };
  });
  workspacesStore.setState({ activeId: "w1" });
  canvasStore.setState({ api: { getSceneElements: () => [], getSceneElementsIncludingDeleted: () => [] } as never });
  for (const [id, agent] of [["batman", "claude"], ["robin", "codex"]] as const)
    await nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload: { title: "", name: id, agent, cwd: "C:/code/sub", shell: "default", command: "" } });
});

beforeEach(() => {
  made.length = 0;
  refusal = null;
});

it("makes the worktree from the caller's own folder, for its node, whatever its CLI", async () => {
  for (const id of ["batman", "robin"]) {
    const { text, refused } = await call(id, { name: " login ", branch: "feat/login", base: "main" });
    expect(refused).toBe(false);
    expect(text).toContain("C:\\code.worktrees\\login");
    expect(text).toContain("feat/login");
  }
  expect(made).toEqual(["batman", "robin"].map((nodeId) => ({ folder: "C:/code/sub", nodeId, name: "login", branch: "feat/login", base: "main" })));
});

it("leaves out what is not given, a blank one included", async () => {
  await call("batman", { name: "login", branch: " ", base: null });
  expect(made).toEqual([{ folder: "C:/code/sub", nodeId: "batman", name: "login", branch: null, base: null }]);
});

it("refuses a call without a name, or with one that is no text, and makes nothing", async () => {
  for (const args of [{}, { name: " " }, { name: 3 }, { name: "x", branch: ["y"] }]) expect((await call("batman", args)).refused).toBe(true);
  expect(made).toEqual([]);
});

it("answers why git or Rust refused", async () => {
  refusal = "The folder C:\\code.worktrees\\login already exists: give another name, or work in it if it is yours.";
  expect(await call("batman", { name: "login" })).toEqual({ text: refusal, refused: true });
});
