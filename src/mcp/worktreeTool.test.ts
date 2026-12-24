// @vitest-environment happy-dom
import { mockIPC } from "@tauri-apps/api/mocks";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import { canvasStore } from "@/canvas/canvasStore";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { answer } from "./router";

vi.mock("@excalidraw/excalidraw", () => ({}));

const call = async (nodeId: string, args: Record<string, unknown>, name = "make_worktree") => {
  const result = (await answer({ callId: 1, nodeId, method: "tools/call", params: { name, arguments: args } })) as { content: { text: string }[]; isError?: boolean };
  return { text: result.content[0].text, refused: result.isError === true };
};

const made: unknown[] = [];
let filling: { folder: string; bytes: number }[] = [];
let refusal: string | null = null;
let rust = false;
let warm: unknown = { state: "copied", bytes: 4_460_000_000 };
const warmed: unknown[] = [];

beforeAll(async () => {
  mockIPC((command, args) => {
    if (command === "worktree_warm") {
      warmed.push(args);
      return warm;
    }
    if (command !== "worktree_make") return undefined;
    if (refusal) throw { kind: "invalidInput", message: refusal };
    made.push(args);
    return { path: "C:\\code.worktrees\\login", branch: "feat/login", commit: "abc1234", filling, rust };
  });
  workspacesStore.setState({ activeId: "w1" });
  canvasStore.setState({ api: { getSceneElements: () => [], getSceneElementsIncludingDeleted: () => [] } as never });
  for (const [id, agent] of [["batman", "claude"], ["robin", "codex"]] as const)
    await nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload: { title: "", name: id, agent, cwd: "C:/code/sub", shell: "default", command: "" } });
});

beforeEach(() => {
  made.length = 0;
  refusal = null;
  filling = [];
  rust = false;
  warmed.length = 0;
});

it("makes the worktree from the caller's own folder, for its node, whatever its CLI", async () => {
  for (const id of ["batman", "robin"]) {
    const { text, refused } = await call(id, { name: " login ", branch: "feat/login", base: "main" });
    expect(refused).toBe(false);
    expect(text).toContain("C:\\code.worktrees\\login");
    expect(text).toContain("feat/login");
  }
  expect(made).toEqual(["batman", "robin"].map((nodeId) => ({ folder: "C:/code/sub", nodeId, name: "login", branch: "feat/login", base: "main", rust: false })));
});

it("copies only when asked with rust: true, says so in a project with Rust, and nothing of Rust in another one", async () => {
  expect((await call("batman", { name: "login" })).text).not.toContain("Rust");
  rust = true;
  const cold = (await call("batman", { name: "login" })).text;
  expect(cold).toContain("nothing is copied into it");
  expect(cold).toContain("warm_worktree");
  expect(cold).toContain("slower, never wrong");
  expect(cold).not.toContain("is being filled");
  filling = [{ folder: "src-tauri/target", bytes: 4_460_000_000 }];
  const asked = (await call("batman", { name: "login", rust: true })).text;
  expect(asked).toContain("4.5 GB");
  expect(asked).toContain("being copied");
  expect(made.at(-1)).toMatchObject({ rust: true });
  expect((await call("batman", { name: "login", rust: "yes" })).refused).toBe(true);
});

it("warm_worktree copies into the caller's own worktree, and says plainly how it stands", async () => {
  expect((await call("batman", {}, "warm_worktree")).text).toContain("Copied (4.5 GB)");
  expect(warmed).toEqual([{ folder: "C:/code/sub", worktree: null }]);
  warm = { state: "copying", bytes: 4_460_000_000, left: 25 };
  expect((await call("batman", { worktree: "login" }, "warm_worktree")).text).toContain("go on in about 25 s");
  warm = { state: "present" };
  expect((await call("batman", {}, "warm_worktree")).text).toContain("Nothing was done");
  warm = { state: "notCopied", why: "the disk would be left with less than 20 GB" };
  expect((await call("batman", {}, "warm_worktree")).text).toContain("slower, never wrong");
  expect((await call("batman", { worktree: 3 }, "warm_worktree")).refused).toBe(true);
});

it("leaves out what is not given, a blank one included", async () => {
  await call("batman", { name: "login", branch: " ", base: null });
  expect(made).toEqual([{ folder: "C:/code/sub", nodeId: "batman", name: "login", branch: null, base: null, rust: false }]);
});

it("refuses a call without a name, or with one that is no text, and makes nothing", async () => {
  for (const args of [{}, { name: " " }, { name: 3 }, { name: "x", branch: ["y"] }]) expect((await call("batman", args)).refused).toBe(true);
  expect(made).toEqual([]);
});

it("answers why git or Rust refused", async () => {
  refusal = "The folder C:\\code.worktrees\\login already exists: give another name, or work in it if it is yours.";
  expect(await call("batman", { name: "login" })).toEqual({ text: refusal, refused: true });
});
