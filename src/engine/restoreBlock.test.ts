// The engine's own rule for putting a chat's files back, asked before either view offers it.
import { describe, expect, it, vi } from "vitest";
import { errorKind } from "./errorKinds";

// Excalidraw does not load under Vitest; the stores only reach it.
vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" } }));

const { sharesFolder } = await import("./restoreBlock");

const projects = { p: { workspaceRoot: "C:\\api" } };
const tree = "C:/api/.dummyplane/worktrees/fix";
const chat = (id: string, more: object = {}) => ({ id, projectId: "p", worktreePath: null, deletedAt: null, activeRunId: null, ...more });
const alone = (...others: ReturnType<typeof chat>[]) => sharesFolder("me", Object.fromEntries([chat("me", { worktreePath: tree }), ...others].map((row) => [row.id, row])), projects);

describe("whether another chat keeps the files from being put back", () => {
  it("is so for one in a folder above the worktree, below it or the same, archived ones too", () => {
    expect(alone()).toBe(false);
    // In the project's own folder: the default, with the worktrees inside the project.
    expect(alone(chat("a"))).toBe(true);
    expect(alone(chat("a", { archivedAt: "2026-12-01T00:00:00Z" }))).toBe(true);
    expect(alone(chat("a", { worktreePath: `${tree}/web` }))).toBe(true);
    expect(alone(chat("a", { worktreePath: tree.toUpperCase() }))).toBe(true);
  });

  it("is not for a deleted chat, another folder, or a folder whose name only starts the same", () => {
    expect(alone(chat("a", { deletedAt: "2026-12-01T00:00:00Z" }))).toBe(false);
    expect(alone(chat("a", { worktreePath: "C:/api.worktrees/other" }))).toBe(false);
    expect(alone(chat("a", { worktreePath: `${tree}-2` }))).toBe(false);
  });

  it("leaves aside this chat's own sub-agents that have finished, and no other", () => {
    const sub = (id: string, parent: string, more: object = {}) => chat(id, { worktreePath: tree, lineage: { relationshipToParent: "subagent", parentThreadId: parent }, ...more });
    expect(alone(sub("s", "me"), sub("t", "s"))).toBe(false);
    expect(alone(sub("s", "me", { activeRunId: "r" }))).toBe(true);
    expect(alone(sub("s", "someone"))).toBe(true);
  });

  it("takes a chat of no known folder to be in the way, as the engine does", () => {
    expect(alone(chat("a", { projectId: "gone" }))).toBe(true);
  });

  it("asks nothing of a chat with no worktree of its own", () => {
    expect(sharesFolder("me", { me: chat("me"), a: chat("a") }, projects)).toBe(false);
  });

  it("names the engine's refusal, however it is wrapped", () => {
    expect(errorKind("OrchestratorDispatchError: File restore requires an isolated worktree. This workspace may contain changes from another thread.")).toBe("restoreRefused");
  });
});
