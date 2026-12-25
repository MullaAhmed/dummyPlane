import { beforeEach, describe, expect, it, vi } from "vitest";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { cardOfThread, openThread } from "./openThread";
import { emptyShell } from "./shell";
import { shellStore } from "./roster";

const mocks = vi.hoisted(() => ({ loadScene: vi.fn(), placeChatOf: vi.fn(), reopenCanvas: vi.fn() }));
vi.mock("@/shell/workspaceActions", () => ({ reopenCanvas: mocks.reopenCanvas }));
vi.mock("@/canvas/sceneCache", () => ({ loadScene: mocks.loadScene }));
vi.mock("./placeChat", () => ({ placeChatOf: mocks.placeChatOf }));
vi.mock("./roster", async () => ({ shellStore: (await import("zustand")).createStore(() => ({ shell: {} })) }));

const AT = { x: 1, y: 2 };
const card = (threadId: string, workspaceId = "w2") => ({ workspaceId, kind: "terminal", payload: { engine: { threadId, model: "m" } } }) as unknown as NodeRecord;
const closed = new Set<string>();
const thread = { id: "t1", projectId: "p1", title: "Fix the login", worktreePath: null, modelSelection: { instanceId: "claudeAgent", model: "claude-haiku-5-5" } };

beforeEach(() => {
  closed.clear();
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.loadScene.mockResolvedValue({});
  mocks.placeChatOf.mockResolvedValue("new");
  nodesStore.setState({ nodes: {}, isClosed: (id) => closed.has(id) });
  workspacesStore.setState({ closed: [], workspaces: [{ id: "w1", kind: "canvas" }, { id: "w2", kind: "canvas" }, { id: "w3", kind: "code" }] as never });
  shellStore.setState({ shell: { ...emptyShell, records: { t1: thread }, projects: { p1: { id: "p1", title: "Example", workspaceRoot: "C:/Work/example-project" } } } });
});

describe("cardOfThread", () => {
  it("finds the card on a canvas that was not opened yet", async () => {
    mocks.loadScene.mockImplementation(async (id: string) => {
      if (id === "w2") nodesStore.setState({ nodes: { n1: card("t1") } });
    });
    await expect(cardOfThread("t1")).resolves.toEqual({ workspaceId: "w2", nodeId: "n1" });
    expect(mocks.loadScene.mock.calls.map(([id]) => id as string)).toEqual(["w1", "w2"]);
  });

  it("passes over a card that was closed", async () => {
    nodesStore.setState({ nodes: { n1: card("t1") } });
    closed.add("n1");
    await expect(cardOfThread("t1")).resolves.toBeNull();
  });
});

describe("openThread", () => {
  it("goes to the card a chat has, and places none", async () => {
    nodesStore.setState({ nodes: { n1: card("t1") } });
    await expect(openThread("w1", "t1", AT)).resolves.toEqual({ workspaceId: "w2", nodeId: "n1" });
    expect(mocks.placeChatOf).not.toHaveBeenCalled();
  });

  it("opens the closed canvas that holds its card, and never places a second one", async () => {
    workspacesStore.setState({ closed: [{ id: "w9", name: "Sign-in", closedAt: 1, agents: [{ id: "n9", name: "Robin", threadId: "t1" }], consoles: 0, boards: [], notes: 0, nodes: { n9: "Robin" } }] });
    mocks.reopenCanvas.mockResolvedValue(true);
    await expect(openThread("w1", "t1", AT)).resolves.toEqual({ workspaceId: "w9", nodeId: "n9" });
    expect(mocks.reopenCanvas).toHaveBeenCalledExactlyOnceWith("w9", { nodeId: "n9" });
    // It would not open: said, rather than a second card made.
    mocks.reopenCanvas.mockResolvedValue(false);
    await expect(openThread("w1", "t1", AT)).rejects.toThrow(/closed canvas/);
    expect(mocks.placeChatOf).not.toHaveBeenCalled();
  });

  it("places one for a chat without a card, once however often it is asked, with its title, model and folder", async () => {
    const both = await Promise.all([openThread("w1", "t1", AT), openThread("w1", "t1", AT)]);
    expect(both).toEqual([{ workspaceId: "w1", nodeId: "new" }, { workspaceId: "w1", nodeId: "new" }]);
    expect(mocks.placeChatOf).toHaveBeenCalledExactlyOnceWith("w1", AT, { threadId: "t1", cwd: "C:/Work/example-project", title: "Fix the login", model: "claude-haiku-5-5" });
  });

  it("opens a worktree's chat in its worktree, and an archived one too", async () => {
    shellStore.setState(({ shell }) => ({ shell: { ...shell, records: {}, archived: { t1: { ...thread, worktreePath: "C:/Work/example-project.worktrees/login" } } } }));
    await openThread("w1", "t1", AT);
    expect(mocks.placeChatOf.mock.calls[0][2]).toMatchObject({ cwd: "C:/Work/example-project.worktrees/login" });
  });

  it("places nothing on a guess: an unknown chat, a folder it cannot tell, a canvas it cannot read", async () => {
    await expect(openThread("w1", "gone", AT)).resolves.toBeNull();
    shellStore.setState(({ shell }) => ({ shell: { ...shell, projects: {} } }));
    await expect(openThread("w1", "t1", AT)).resolves.toBeNull();
    mocks.loadScene.mockRejectedValue(new Error("locked"));
    await expect(openThread("w1", "t1", AT)).rejects.toThrow("locked");
    expect(mocks.placeChatOf).not.toHaveBeenCalled();
  });

  it("never places a card on an import the gate did not set up: it may run in full access, or be a chat's own session", async () => {
    const held = { ...thread, id: "import:claudeAgent:11111111-2222-4333-8444-555555555555" };
    shellStore.setState(({ shell }) => ({ shell: { ...shell, records: {}, archived: { [held.id]: held } } }));
    await expect(openThread("w1", held.id, AT)).rejects.toThrow(/Open a conversation/);
    expect(mocks.placeChatOf).not.toHaveBeenCalled();
    // Moved onto a kit of dummyPlane's (a terminal carried over, its card closed since): it opens as any chat.
    shellStore.setState(({ shell }) => ({ shell: { ...shell, archived: { [held.id]: { ...held, modelSelection: { instanceId: "dp-kit", model: "m" } } } } }));
    await expect(openThread("w1", held.id, AT)).resolves.toEqual({ workspaceId: "w1", nodeId: "new" });
  });
});
