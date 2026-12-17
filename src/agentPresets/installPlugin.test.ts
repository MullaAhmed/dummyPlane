// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { launchAgent } from "@/agents/launchAgent";
import { projectsStore } from "@/store/projects";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import { canInstallPlugin, installPresetPlugin } from "./installPlugin";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/agents/launchAgent", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/agents/launchAgent")>()),
  launchAgent: vi.fn(async () => "install1"),
}));
// A tab that is no canvas brings the last canvas back first: its scene drawn is the canvas's own.
const { bringCanvas } = vi.hoisted(() => ({ bringCanvas: vi.fn() }));
vi.mock("@/canvas/canvasOnScreen", () => ({ canvasOnScreen: bringCanvas }));
// Where the install terminal arrives is the canvas's own; here only that it does.
const { arrive } = vi.hoisted(() => ({ arrive: vi.fn() }));
vi.mock("@/canvas/arrive", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/canvas/arrive")>()), arrive }));

const workspace = (kind: Workspace["kind"]): Workspace => ({ id: "w1", projectId: "p1", name: "Main", position: 0, pantheon: null, kind, folder: null });

beforeEach(() => {
  vi.mocked(launchAgent).mockClear();
  arrive.mockClear();
  bringCanvas.mockReset();
  bringCanvas.mockResolvedValue(null);
  projectsStore.setState({
    projects: [{ id: "p1", name: "Repo", path: "D:/repo", position: 0, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 }],
    activeId: "p1",
    view: "project",
  });
  workspacesStore.setState({ projectId: "p1", workspaces: [workspace("canvas")], activeId: "w1" });
});

describe("a missing plugin's install", () => {
  it("takes only a plugin id as Claude names one: nothing else reaches the shell", () => {
    expect(canInstallPlugin("codex@openai-codex")).toBe(true);
    expect(canInstallPlugin("formatter")).toBe(true);
    expect(canInstallPlugin("x@y; rm -rf ~")).toBe(false);
    expect(canInstallPlugin("a b@c")).toBe(false);
    expect(canInstallPlugin("$(evil)@m")).toBe(false);
    expect(canInstallPlugin("--yes@m")).toBe(false);
  });

  it("types Claude's own install into a one-shot terminal on the canvas, in plain sight, with the keyboard", async () => {
    expect(await installPresetPlugin("codex@openai-codex")).toBe("install1");
    expect(launchAgent).toHaveBeenCalledTimes(1);
    const [agent, options] = vi.mocked(launchAgent).mock.calls[0];
    expect(agent).toBe("custom");
    expect(options).toMatchObject({ command: "claude plugin install codex@openai-codex", oneShot: true, title: "Installing codex@openai-codex" });
    expect(arrive).toHaveBeenCalledWith("install1");
  });

  it("opens the last canvas from Settings and installs there, in one go", async () => {
    const canvas = { ...workspace("canvas"), id: "w2" };
    workspacesStore.setState({ workspaces: [workspace("settings"), canvas], activeId: "w1" });
    bringCanvas.mockImplementation(async () => {
      workspacesStore.setState({ activeId: "w2" });
      return {} as never;
    });
    expect(await installPresetPlugin("codex@openai-codex")).toBe("install1");
    expect(bringCanvas).toHaveBeenCalledTimes(1);
    expect(workspacesStore.getState().activeId).toBe("w2");
    expect(launchAgent).toHaveBeenCalledTimes(1);
    expect(arrive).toHaveBeenCalledWith("install1");
  });

  it("installs nothing for an id it does not take, nor in a project with no canvas", async () => {
    expect(await installPresetPlugin("x@y && calc")).toBeNull();
    workspacesStore.setState({ workspaces: [workspace("notes")] });
    expect(await installPresetPlugin("codex@openai-codex")).toBeNull();
    expect(launchAgent).not.toHaveBeenCalled();
  });
});
