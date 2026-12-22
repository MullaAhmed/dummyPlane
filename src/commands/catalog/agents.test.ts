// @vitest-environment happy-dom
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { agentsStore } from "@/agents/agentsStore";
import { pauseAll, resumeAll } from "@/agents/broadcast";
import { clientOf } from "@/agents/placement";
import { launchAt, newConsole, newTerminalInFolder, placeFleet } from "@/agents/quickActions";
import { canvasStore } from "@/canvas/canvasStore";
import { labelOf, type Command, type CommandContext } from "../command";
import { pendingUiRequest } from "../uiRequests";
import { AGENT_COMMANDS } from "./agents";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/agents/quickActions", () => ({ launchAt: vi.fn(), newConsole: vi.fn(), newTerminalInFolder: vi.fn(), placeFleet: vi.fn() }));
vi.mock("@/kanban/place", () => ({ placeKanban: vi.fn() }));
vi.mock("@/engine/placeChat", () => ({ placeChat: vi.fn() }));
vi.mock("@/agents/broadcast", () => ({ pauseAll: vi.fn(() => Promise.resolve()), resumeAll: vi.fn(() => Promise.resolve()), workspaceTerminalIds: () => ["batman"] }));

const busy: CommandContext = { project: true, workspaceId: "w1", terminalCount: 1, terminalId: "batman" };
const find = (id: string) => AGENT_COMMANDS.find((c) => c.id === id)!;

beforeEach(() => {
  mockIPC(() => undefined);
  agentsStore.setState({
    loaded: true,
    agents: [
      { id: "claude", available: true },
      { id: "codex", available: false },
      { id: "shell", available: true },
    ],
  } as never);
});
afterAll(() => clearMocks());

describe("Agents", () => {
  it("lists the functions, in their fixed order", () => {
    expect(AGENT_COMMANDS.map((c) => labelOf(c, busy))).toEqual([
      "Launch Claude",
      "Install Codex…",
      "Install Gemini…",
      "Install Qwen Code…",
      "Install Cursor (legacy CLI)…",
      "Install Grok Build…",
      "Install OpenCode…",
      "Install Aider…",
      "Install Ollama…",
      "Launch Terminal",
      "Launch a Manager",
      "Launch a custom agent…",
      "Other agent…",
      "Claude accounts…",
      "New console",
      "New terminal in folder…",
      "Fleet",
      "Kanban",
      "Chat",
      "Open a conversation…",
      "Open a link",
      "Pause all",
      "Resume all",
    ]);
  });

  it("offers to install a missing agent, through the menu's confirmation", async () => {
    const codex = find("agent.launch.codex");
    expect(labelOf(codex, busy)).toBe("Install Codex…");
    expect(codex.disabled!(busy)).toBeNull();
    expect(codex.keywords).toContain("install");
    await codex.run(busy);
    expect(launchAt).not.toHaveBeenCalled();
    expect(pendingUiRequest()).toEqual({ kind: "agentMenu", view: { install: "codex" } });
    await codex.run({ ...busy, at: { x: 1, y: 2 } });
    expect(pendingUiRequest()).toEqual({ kind: "agentMenu", view: { install: "codex" }, at: { x: 1, y: 2 } });
  });

  it("still finds the fleet by its former name, fleet", () => {
    expect(find("agent.fleet").keywords).toEqual(expect.arrayContaining(["fleet", "fleet"]));
  });

  it("speaks English when it offers an install", () => {
    expect(labelOf(find("agent.launch.codex"), busy)).toBe("Install Codex…");
    expect(find("agent.launch.codex").keywords).toContain("install");
  });

  it("keeps launching before the first detection, when nothing is known to be missing", () => {
    agentsStore.setState({ loaded: false, agents: [] } as never);
    expect(labelOf(find("agent.launch.codex"), busy)).toBe("Launch Codex");
    expect(find("agent.launch.codex").disabled!(busy)).toBeNull();
  });

  it("offers Ollama's install rather than its models when it is missing", async () => {
    await find("agent.launch.ollama").run(busy);
    expect(pendingUiRequest()).toEqual({ kind: "agentMenu", view: { install: "ollama" } });
  });

  it("launches an agent at the center of the view", async () => {
    expect(find("agent.launch.claude").disabled!(busy)).toBeNull();
    await find("agent.launch.claude").run(busy);
    expect(launchAt).toHaveBeenCalledWith("claude", undefined);
  });

  it("opens the Agent menu on Ollama's models and on the custom command", async () => {
    agentsStore.setState({ agents: [{ id: "ollama", available: true }] } as never);
    await find("agent.launch.ollama").run(busy);
    expect(pendingUiRequest()).toEqual({ kind: "agentMenu", view: "ollama" });
    await find("agent.custom").run(busy);
    expect(pendingUiRequest()).toEqual({ kind: "agentMenu", view: "options" });
  });

  it("does what the panel and the ＋ menu do", async () => {
    await find("agent.console").run(busy);
    await find("agent.fleet").run(busy);
    await find("agents.pauseAll").run(busy);
    await find("agents.resumeAll").run(busy);
    expect([newConsole, placeFleet].every((f) => vi.mocked(f).mock.calls.length === 1)).toBe(true);
    expect(pauseAll).toHaveBeenCalledWith(["batman"]);
    expect(resumeAll).toHaveBeenCalledWith(["batman"]);
  });

  it("creates where the radial menu was opened, when it says where", async () => {
    const at = { x: 10, y: 20 };
    await find("agent.launch.claude").run({ ...busy, at });
    expect(launchAt).toHaveBeenLastCalledWith("claude", at);
    await find("agent.fleet").run({ ...busy, at });
    expect(placeFleet).toHaveBeenLastCalledWith(at);
    agentsStore.setState({ agents: [{ id: "claude", available: true }, { id: "ollama", available: true }] } as never);
    await find("agent.launch.ollama").run({ ...busy, at });
    expect(pendingUiRequest()).toEqual({ kind: "agentMenu", view: "ollama", at });
  });

  it("asks for the list of agents (Other agent…) at the radial menu's point, the agent to start at the scene point, else in the middle of the canvas", async () => {
    vi.mocked(launchAt).mockClear();
    const view = { ...canvasStore.getState().view, width: 1000, height: 600, offsetLeft: 40, offsetTop: 30, scrollX: 5, scrollY: 7, zoom: 2 };
    canvasStore.setState({ view });
    await find("agent.other").run({ ...busy, at: { x: 10, y: 20 } });
    // Its list hangs from a point of the window; the agent starts at the point of the canvas.
    expect(pendingUiRequest()).toEqual({ kind: "otherAgentMenu", at: clientOf({ x: 10, y: 20 }, view), place: { x: 10, y: 20 } });
    // From the palette: the middle of the canvas, and no place: the agent follows the pointer until a click.
    await find("agent.other").run(busy);
    expect(pendingUiRequest()).toEqual({ kind: "otherAgentMenu", at: { x: 540, y: 330 }, place: undefined });
    expect(launchAt).not.toHaveBeenCalled();
  });

  it("asks for a folder, then starts the default agent there, where the radial menu was opened when it says so", async () => {
    const command = find("agent.inFolder");
    expect(command.keywords).toEqual(expect.arrayContaining(["folder", "directory", "terminal"]));
    await command.run(busy);
    expect(newTerminalInFolder).toHaveBeenLastCalledWith(undefined);
    await command.run({ ...busy, at: { x: 5, y: 6 } });
    expect(newTerminalInFolder).toHaveBeenLastCalledWith({ x: 5, y: 6 });
  });

  it("has no Compose a group: a team is a Fleet's, found by the words that found it", () => {
    expect(AGENT_COMMANDS.some((c) => c.id === "group.compose")).toBe(false);
    expect(find("agent.fleet").keywords).toEqual(expect.arrayContaining(["team", "group", "compose"]));
  });

  it("greys the Fleet lines with what they need while no installed CLI can run one", () => {
    expect(find("agent.fleet").disabled?.(busy)).toBeNull();
    agentsStore.setState({ loaded: true, agents: [{ id: "claude", available: false }, { id: "codex", available: false }, { id: "gemini", available: true }] } as never);
    expect(find("agent.fleet").disabled?.(busy)).toBe("Needs a CLI that runs Fleets: Claude or Codex");
    agentsStore.setState({ loaded: false, agents: [] } as never);
    expect(find("agent.fleet").disabled?.(busy), "before the agents are known, nothing is greyed").toBeNull();
  });

  it("offers Claude's accounts only where Claude is installed", () => {
    expect(find("agent.accounts").available(busy)).toBe(true);
    agentsStore.setState({ loaded: true, agents: [{ id: "claude", available: false }, { id: "codex", available: true }] } as never);
    expect(find("agent.accounts").available(busy)).toBe(false);
    agentsStore.setState({ loaded: false, agents: [] } as never);
    expect(find("agent.accounts").available(busy), "before the agents are known, nothing is hidden").toBe(true);
  });

  it("is offered in a project only", () => {
    const home: CommandContext = { project: false, workspaceId: null, terminalCount: 0, terminalId: null };
    expect(AGENT_COMMANDS.filter((c: Command) => c.available(home))).toEqual([]);
  });
});
