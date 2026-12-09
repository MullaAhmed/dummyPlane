// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { arrive } from "@/canvas/arrive";
import { canvasStore } from "@/canvas/canvasStore";
import type { AgentId, AgentInfo } from "@/ipc/pty";
import { projectsStore } from "@/store/projects";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import { agentsStore } from "./agentsStore";
import { installAgent, pullOllamaModel, watchTerminal } from "./installAgent";
import { launchAgent } from "./launchAgent";
import { errorToasts } from "@/lib/errorToast.testkit";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/canvas/arrive", () => ({ arrive: vi.fn(() => true) }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { success: vi.fn(), error: vi.fn() }) }));
vi.mock("./launchAgent", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./launchAgent")>()),
  launchAgent: vi.fn(() => Promise.resolve("node-1")),
}));

const listOllamaModels = vi.hoisted(() => vi.fn(() => Promise.resolve([] as string[])));
vi.mock("@/ipc/pty", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/ipc/pty")>()), listOllamaModels }));

const launch = vi.mocked(launchAgent);
const available = (id: AgentId, yes: boolean): AgentInfo[] => [{ id, available: yes }];
const tick = () => vi.advanceTimersByTimeAsync(4000);

beforeEach(() => {
  vi.useFakeTimers();
  launch.mockClear();
  launch.mockResolvedValue("node-1");
  vi.mocked(toast).mockClear();
  vi.mocked(toast.success).mockClear();
  vi.mocked(toast.error).mockClear();
  listOllamaModels.mockReset();
  listOllamaModels.mockResolvedValue([]);
  agentsStore.setState({ agents: [], shells: ["powershell", "cmd"], recheck: vi.fn(() => Promise.resolve()) });
  terminalStatusStore.setState({ statuses: { "node-1": { state: "running" } } });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("installAgent", () => {
  it("runs the table's command in a titled terminal, at the given point", async () => {
    await installAgent("codex", { x: 10, y: 20 });
    expect(launch).toHaveBeenCalledTimes(1);
    const [agent, options, center] = launch.mock.calls[0];
    expect(agent).toBe("custom");
    expect(options).toMatchObject({
      command: 'powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"',
      shell: "powershell",
      title: "Installing Codex",
      oneShot: true,
    });
    expect(center).toEqual({ x: 10, y: 20 });
  });

  it("brings the terminal into view with the keyboard: an installer may ask something", async () => {
    vi.mocked(arrive).mockClear();
    await installAgent("codex");
    expect(arrive).toHaveBeenCalledWith("node-1");
  });

  it("runs npm commands in cmd", async () => {
    await installAgent("gemini");
    expect(launch.mock.calls[0][1]).toMatchObject({ command: "npm install -g @google/gemini-cli", shell: "cmd" });
  });

  it("lands at the center of the work area without a point (6 px under the view's: the bars are 72 px, the band 60)", async () => {
    canvasStore.setState({ view: { ...canvasStore.getState().view, scrollX: 0, scrollY: 0, zoom: 1, offsetLeft: 0, offsetTop: 0, width: 800, height: 600 } });
    await installAgent("aider");
    expect(launch.mock.calls[0][2]).toEqual({ x: 400, y: 306 });
  });

  it("starts nothing for an agent outside the table", async () => {
    expect(await installAgent("shell")).toBeNull();
    expect(launch).not.toHaveBeenCalled();
  });

  it("refreshes the detection until the agent shows up, then says so", async () => {
    const recheck = vi.fn(() => Promise.resolve());
    agentsStore.setState({ recheck, agents: available("codex", false) });
    await installAgent("codex");
    await tick();
    expect(recheck).toHaveBeenCalledTimes(1);
    expect(toast.success).not.toHaveBeenCalled();
    agentsStore.setState({ agents: available("codex", true) });
    await tick();
    expect(recheck).toHaveBeenCalledTimes(2);
    expect(toast.success).toHaveBeenCalledWith("Codex is installed", expect.objectContaining({ action: expect.objectContaining({ label: "Launch Codex" }) }));
    await tick();
    expect(recheck).toHaveBeenCalledTimes(2);
  });

  it("says so when the terminal cannot be started", async () => {
    launch.mockRejectedValue(new Error("no shell"));
    expect(await installAgent("codex")).toBeNull();
    // The agent is not installed yet: the toast names the install terminal, and offers no "check that it is installed".
    expect(errorToasts(vi.mocked(toast.error))).toEqual([{ title: "Could not open the install terminal", description: "no shell" }]);
  });

  it("says so when there is no canvas to put the terminal on", async () => {
    launch.mockResolvedValue(null);
    expect(await installAgent("codex")).toBeNull();
    expect(toast.error).toHaveBeenCalledWith("Open a project: the install runs in a terminal on its canvas");
  });

  it("speaks English", async () => {
    await installAgent("codex");
    expect(launch.mock.calls[0][1].title).toBe("Installing Codex");
    agentsStore.setState({ agents: available("codex", true) });
    await tick();
    expect(toast.success).toHaveBeenCalledWith("Codex is installed", expect.objectContaining({ action: expect.objectContaining({ label: "Launch Codex" }) }));
  });

  /** The "installed" toast's options, once the agent shows up. */
  const installedToast = async (agent: AgentId) => {
    await installAgent(agent);
    agentsStore.setState({ agents: available(agent, true) });
    await tick();
    return vi.mocked(toast.success).mock.lastCall![1] as { action?: { label: string; onClick: () => void }; duration?: number } | undefined;
  };

  /** The project on screen, on a tab of `kind`. */
  const onTab = (kind: Workspace["kind"]) => {
    projectsStore.setState({ view: "project" });
    workspacesStore.setState({ workspaces: [{ id: "w1", kind } as Workspace], activeId: "w1" });
  };

  it("offers to launch the agent just installed, long enough to take it: in the middle of the view, with the keyboard", async () => {
    onTab("canvas");
    const options = await installedToast("claude");
    expect(vi.mocked(toast.success).mock.lastCall![0]).toBe("Claude is installed");
    expect(options?.action?.label).toBe("Launch Claude");
    expect(options?.duration).toBeGreaterThanOrEqual(10_000);
    canvasStore.setState({ view: { ...canvasStore.getState().view, scrollX: 0, scrollY: 0, zoom: 1, width: 800, height: 600 } });
    launch.mockClear();
    launch.mockResolvedValue("node-2");
    vi.mocked(arrive).mockClear();
    options!.action!.onClick();
    await vi.waitFor(() => expect(arrive).toHaveBeenCalledWith("node-2"));
    expect(launch).toHaveBeenCalledWith("claude", expect.objectContaining({ command: "" }), { x: 400, y: 306 });
  });

  it("says to open a canvas when none is on screen (Code Studio, Home), and launches nothing", async () => {
    const options = await installedToast("claude");
    launch.mockClear();
    onTab("code");
    options!.action!.onClick();
    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledWith("Open a canvas of the project first: the agent starts there"));
    projectsStore.setState({ view: "home" });
    vi.mocked(toast.error).mockClear();
    options!.action!.onClick();
    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledWith("Open a canvas of the project first: the agent starts there"));
    expect(launch).not.toHaveBeenCalled();
  });

  it("says the same when the canvas has no workspace to take the agent", async () => {
    onTab("canvas");
    const options = await installedToast("claude");
    launch.mockResolvedValue(null);
    options!.action!.onClick();
    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledWith("Open a canvas of the project first: the agent starts there"));
  });

  it("offers no launch for Ollama, which picks a model first", async () => {
    const options = await installedToast("ollama");
    expect(vi.mocked(toast.success).mock.lastCall![0]).toBe("Ollama is installed");
    expect(options?.action).toBeUndefined();
  });
});

describe("watchTerminal", () => {
  it("makes one last check when the terminal stops, then gives up", async () => {
    const found = vi.fn(() => Promise.resolve(false));
    watchTerminal("node-1", found, vi.fn());
    await tick();
    terminalStatusStore.getState().set("node-1", { state: "exited", code: 0 });
    await tick();
    expect(found).toHaveBeenCalledTimes(2);
    await tick();
    expect(found).toHaveBeenCalledTimes(2);
  });

  it("gives up when the terminal was closed", async () => {
    const found = vi.fn(() => Promise.resolve(false));
    watchTerminal("node-1", found, vi.fn());
    await tick();
    terminalStatusStore.getState().remove("node-1");
    await tick();
    await tick();
    expect(found).toHaveBeenCalledTimes(2);
  });

  it("gives up when the terminal was closed before its first check", async () => {
    terminalStatusStore.setState({ statuses: { "node-1": { state: "starting" } } });
    const found = vi.fn(() => Promise.resolve(false));
    watchTerminal("node-1", found, vi.fn());
    terminalStatusStore.getState().remove("node-1");
    await tick();
    await tick();
    expect(found).toHaveBeenCalledTimes(1);
  });

  it("waits for a terminal that has not started yet", async () => {
    terminalStatusStore.setState({ statuses: { "node-1": { state: "starting" } } });
    const found = vi.fn(() => Promise.resolve(false));
    watchTerminal("node-1", found, vi.fn());
    await tick();
    await tick();
    expect(found).toHaveBeenCalledTimes(2);
  });

  it("stops after 30 minutes", async () => {
    const found = vi.fn(() => Promise.resolve(false));
    watchTerminal("node-1", found, vi.fn());
    await vi.advanceTimersByTimeAsync(30 * 60_000);
    const calls = found.mock.calls.length;
    await tick();
    await tick();
    expect(found.mock.calls.length).toBe(calls);
  });

  it("survives a check that fails", async () => {
    const found = vi.fn<() => Promise<boolean>>().mockRejectedValueOnce(new Error("busy")).mockResolvedValueOnce(true);
    const onFound = vi.fn();
    watchTerminal("node-1", found, onFound);
    await tick();
    await tick();
    expect(onFound).toHaveBeenCalledTimes(1);
  });
});

describe("pullOllamaModel", () => {
  it("runs ollama pull in a visible PowerShell terminal", async () => {
    await pullOllamaModel("llama3.2:3b", { x: 1, y: 2 });
    const [agent, options, center] = launch.mock.calls[0];
    expect(agent).toBe("custom");
    expect(options).toMatchObject({ command: "ollama pull llama3.2:3b", shell: "powershell", title: "Ollama · llama3.2:3b", oneShot: true });
    expect(center).toEqual({ x: 1, y: 2 });
  });

  it("never launches an unsafe name", async () => {
    expect(await pullOllamaModel("a;calc")).toBeNull();
    expect(launch).not.toHaveBeenCalled();
  });

  it("says so once `ollama list` shows the model, tagged or not", async () => {
    await pullOllamaModel("llama3.2");
    await tick();
    expect(toast.success).not.toHaveBeenCalled();
    listOllamaModels.mockResolvedValue(["llama3.2:latest"]);
    await tick();
    expect(toast.success).toHaveBeenCalledWith("Model ready: llama3.2");
  });
});
