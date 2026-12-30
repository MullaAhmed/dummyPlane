// The new chat of a worktree, asked for from the Chat view: the page is told its folder; anywhere else the card is shown.
import { beforeEach, describe, expect, it, vi } from "vitest";

const app = vi.hoisted(() => ({ tell: vi.fn(), tied: { tied: true }, view: { open: true }, tab: "canvas", projects: {} as Record<string, object> }));
vi.mock("./bridge", () => ({ tellClient: app.tell, clientTiedStore: { getState: () => app.tied } }));
vi.mock("../chatViewStore", () => ({ chatViewStore: { getState: () => app.view } }));
vi.mock("@/engine/cardsAnywhere", () => ({ projectOfPlace: (path: string) => (path.startsWith("C:/api") ? "p" : "q") }));
vi.mock("@/engine/roster", () => ({ shellStore: { getState: () => ({ shell: { projects: app.projects } }) } }));
vi.mock("@/store/places", () => ({ projectIdOf: () => "p", projectPathOf: () => "C:\\api" }));
vi.mock("@/store/screen", () => ({ screenTabId: () => "w1", screenWorkspaces: () => [{ id: "w1", kind: app.tab }] }));

const { draftInView } = await import("./worktreeDraft");
const asked = () => draftInView({ workspaceId: "w1", branch: "me/fix", cwd: "C:/api/.dummyplane/worktrees/fix" });

beforeEach(() => {
  app.tell.mockClear();
  app.tied = { tied: true };
  app.view = { open: true };
  app.tab = "canvas";
  app.projects = { a: { id: "inside", workspaceRoot: "C:/api/web" }, b: { id: "repo", workspaceRoot: "C:/api" }, c: { id: "other", workspaceRoot: "C:/site" } };
});

describe("a worktree's new chat in the view", () => {
  it("is the page's own, told the repository's project, the branch and the folder", () => {
    expect(asked()).toBe(true);
    expect(app.tell).toHaveBeenCalledExactlyOnceWith({ dp: "newChatIn", projectId: "repo", branch: "me/fix", worktreePath: "C:/api/.dummyplane/worktrees/fix" });
  });

  it("is not, on the canvas, on a tab that shows no chat, or where the page cannot take it", () => {
    app.view = { open: false };
    expect(asked()).toBe(false);
    app.view = { open: true };
    app.tab = "settings";
    expect(asked()).toBe(false);
    app.tab = "canvas";
    app.tied = { tied: false };
    expect(asked()).toBe(false);
    app.tied = { tied: true };
    app.projects = { c: { id: "other", workspaceRoot: "C:/site" } };
    expect(asked()).toBe(false);
    expect(app.tell).not.toHaveBeenCalled();
  });
});
