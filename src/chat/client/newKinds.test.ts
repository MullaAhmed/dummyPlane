// The kinds of chat behind "New" in the Chat view: the ＋ menu's that are chats, under its names.
import { beforeEach, describe, expect, it, vi } from "vitest";

const app = vi.hoisted(() => ({ fresh: vi.fn(), launch: vi.fn(async () => "n-1"), preset: vi.fn(async () => "n-2"), close: vi.fn(), presets: [] as object[] }));
vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" } }));
vi.mock("@/worktrees/fresh/freshStore", () => ({ askFresh: app.fresh }));
vi.mock("@/agentPresets/launchPreset", () => ({ launchPresetAt: app.preset, showCanvas: async () => true }));
vi.mock("@/agentPresets/store", () => ({ agentPresetsStore: { getState: () => ({ load: async () => undefined, byProject: { p: { presets: app.presets } } }) } }));
vi.mock("@/agents/launchAgent", () => ({ launchAgent: app.launch, defaultLaunchOptions: () => ({ cwd: "D:/p", shell: "default", title: "", command: "" }) }));
vi.mock("@/agents/arrivals", () => ({ arriveLaunched: vi.fn() }));
vi.mock("../chatViewStore", () => ({ closeChatView: app.close }));

const { newKinds, startKind } = await import("./newKinds");
const { projectsStore } = await import("@/store/projects");

beforeEach(() => {
  vi.clearAllMocks();
  app.presets = [];
  projectsStore.setState({ activeId: "p" });
});

describe("the kinds of new chat", () => {
  it("are a worktree's and a Manager's, and the project's Claude presets", async () => {
    expect((await newKinds()).map((kind) => kind.label)).toEqual(["New chat in a worktree", "Manager"]);
    app.presets = [{ id: "r", name: "Reviewer", agent: "claude" }, { id: "c", name: "Codex builder", agent: "codex" }];
    const presets = (await newKinds()).find((kind) => kind.id === "presets")!;
    expect([presets.label, presets.children]).toEqual(["Your presets", [{ id: "preset:r", label: "Reviewer" }]]);
  });

  it("starts the one picked, the view going to the card where its first message is written", async () => {
    await startKind("manager");
    expect(app.launch).toHaveBeenCalledExactlyOnceWith("claude", expect.objectContaining({ manager: true }), expect.anything());
    await startKind("preset:r");
    expect(app.preset).toHaveBeenCalledExactlyOnceWith("r");
    expect(app.close).toHaveBeenCalledTimes(2);
  });

  it("leaves the view alone for a worktree's, which asks its name first", async () => {
    await startKind("worktree");
    expect(app.fresh).toHaveBeenCalledOnce();
    expect(app.close).not.toHaveBeenCalled();
    for (const other of ["shell", "", 3, undefined]) await startKind(other);
    expect([app.launch.mock.calls.length, app.preset.mock.calls.length]).toEqual([0, 0]);
  });
});
