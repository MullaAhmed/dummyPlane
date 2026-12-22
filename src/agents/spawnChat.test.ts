// @vitest-environment happy-dom
/** spawn_agent from a chat: the sub-agent is a chat, never looser than its parent. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { subagentSettingsStore } from "@/app/subagentSettings";
import { modelRouterStore } from "@/app/modelRouterSetting";
import { createNodeElement } from "@/canvas/nodeElement";
import { sendChatLine } from "@/engine/chatSession";
import { chatChoices } from "@/engine/together/choices";
import { shellStore } from "@/engine/roster";
import { chatChild } from "@/engine/together/spawnChat";
import { notify } from "@/mission/events";
import type { ChatMode, TerminalPayload } from "@/nodes/types";
import { nodesStore, terminalOf } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { spawnAgent, underMission } from "./spawn";
import { accountsStore } from "@/accounts/store";
import { isLaunching } from "./spawnFamily";
import { addTerminal, placeTerminal } from "./terminals";

vi.mock("@excalidraw/excalidraw", () => ({ newElementWith: (e: { version: number }, fields: object) => ({ ...e, ...fields, version: e.version + 1 }) }));
vi.mock("@/engine/chatSession", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/engine/chatSession")>()), sendChatLine: vi.fn(() => Promise.resolve()) }));
vi.mock("@/nodes/terminal/registry", () => ({ freshText: vi.fn(() => ""), quietFor: vi.fn(() => 0) }));
vi.mock("@/mission/events", () => ({ notify: vi.fn() }));
vi.mock("./agentChanges", () => ({ agentChanged: vi.fn() }));
vi.mock("./naming", () => ({ nameForNewAgent: vi.fn(() => Promise.resolve("Robin")), pantheonForNewGroup: vi.fn(() => "norse") }));
vi.mock("./terminals", async (importOriginal) => ({ ...(await importOriginal<typeof import("./terminals")>()), addTerminal: vi.fn() }));
vi.mock("./spawnTree", async (importOriginal) => ({ ...(await importOriginal<typeof import("./spawnTree")>()), reflowSpawnTree: vi.fn(() => true) }));

let scene: ExcalidrawElement[] = [];
vi.mock("./sceneAccess", () => ({ sceneAccess: vi.fn(() => ({ shown: true, elements: () => scene, write: (elements: ExcalidrawElement[]) => (scene = [...elements]) })) }));

const parent = (mode?: ChatMode): TerminalPayload => ({ title: "Ada", name: "Ada", agent: "claude", cwd: "C:/code/wt", shell: "pwsh", command: "", engine: { threadId: "t-ada", model: "claude-sonnet-5-5", ...(mode ? { mode } : {}) } });

beforeEach(async () => {
  modelRouterStore.setState({ on: false, levels: {} });
  mockIPC(() => undefined);
  vi.clearAllMocks();
  subagentSettingsStore.setState({ terminals: true, maxSpawned: 6 });
  nodesStore.getState().forgetWorkspace("w1");
  nodesStore.setState({ nodes: {} });
  await nodesStore.getState().create("ada", { workspaceId: "w1", kind: "terminal", payload: parent("auto") });
  scene = [{ ...createNodeElement("terminal", { x: 0, y: 0 }), id: "ada" } as unknown as ExcalidrawElement];
  vi.mocked(addTerminal).mockImplementation(async (_workspaceId, payload, center, groupId = null, _arrival, place = (elements, element) => placeTerminal(elements, element, groupId)) => {
    await nodesStore.getState().create("child", { workspaceId: "w1", kind: "terminal", payload });
    scene = [...place(scene, { ...createNodeElement("terminal", center), id: "child" } as unknown as ExcalidrawElement)];
    terminalStatusStore.getState().set("child", { state: "running" });
    return "child";
  });
});

const spawn = () => spawnAgent("ada", { task: "Write the tests", title: "Tests", model: "opus", skills: ["review"], mcp_servers: [], plugins: [] });
const child = () => terminalOf(nodesStore.getState().nodes.child)!;

describe("spawn_agent from a chat", () => {
  it("opens a chat in its folder, in its mode, and sends it the task as its first message", async () => {
    mockIPC((command) => (command === "check_subagent_extras" ? { skills: ["review"], mcpServers: [], plugins: [] } : undefined));
    const result = await spawn();
    expect(result.error).toBeUndefined();
    expect(result.text).toContain("Robin opened beside you, a chat on");
    expect(result.text).toContain("It works in auto mode, as you do.");
    expect(result.text).toContain("review");
    expect(result.text).toContain("tool servers besides");
    expect(child()).toMatchObject({ agent: "claude", cwd: "C:/code/wt", spawnedBy: "ada", title: "Tests", engine: { model: "opus", mode: "auto" } });
    expect(child().engine!.threadId).not.toBe("t-ada");
    expect(child()).not.toHaveProperty("sessionId");
    // Its picks go into its kit at its launch.
    expect(await chatChoices("child", child())).toEqual({ extras: { skills: ["review"], mcpServers: [], plugins: [] } });
    expect(await chatChoices("child", { ...child(), extras: { skills: ["b", "a", "b"] } })).toEqual({ extras: { skills: ["a", "b"] } });
    await vi.waitFor(() => expect(sendChatLine).toHaveBeenCalledWith("child", expect.stringContaining("Write the tests"), { by: "agent" }));
    await vi.waitFor(() => expect(isLaunching("child")).toBe(false));
  });

  it("asks before it acts under a parent that does, and tells it of a task that did not arrive", async () => {
    nodesStore.getState().update("ada", { engine: parent().engine });
    mockIPC((command) => (command === "check_subagent_extras" ? { skills: ["review"], mcpServers: [], plugins: [] } : undefined));
    vi.mocked(sendChatLine).mockRejectedValueOnce(new Error("Not sent"));
    expect((await spawn()).text).toContain("It works asking before it acts, as you do.");
    expect(child().engine!.mode).toBe("asks");
    await vi.waitFor(() => expect(notify).toHaveBeenCalledWith("ada", expect.stringContaining("did not get its task")));
  });

  it("takes a launched parent's mode from its thread, not from its card", async () => {
    nodesStore.getState().update("ada", { engine: { ...parent("auto").engine!, launched: true } });
    shellStore.setState({ shell: { ...shellStore.getState().shell, records: { "t-ada": { runtimeMode: "approval-required", interactionMode: "default" } } } });
    mockIPC((command) => (command === "check_subagent_extras" ? { skills: ["review"], mcpServers: [], plugins: [] } : undefined));
    await spawn();
    expect(child().engine!.mode).toBe("asks");
  });

  it("is never looser than its parent, whatever a preset asks", () => {
    const made = (mode: ChatMode, permission: "ask" | "edits" | "work") => {
      const payload = parent();
      return { ...chatChild(payload, mode, "haiku", { permission, effort: "low" } as never), engine: payload.engine };
    };
    expect(made("asks", "work")).toMatchObject({ mode: "asks", lowered: "auto" });
    expect(made("auto", "edits")).toMatchObject({ mode: "edits" });
    expect(made("auto", "edits").lowered).toBeUndefined();
    expect(made("plan", "work")).toMatchObject({ mode: "plan", engine: { effort: "low" } });
  });
});

describe("spawn_agent from a terminal", () => {
  const terminalParent = (extra: Partial<TerminalPayload> = {}): TerminalPayload => ({ title: "Bruce", name: "Bruce", agent: "claude", cwd: "C:/code/wt", shell: "pwsh", command: "", sessionId: "s-bruce", ...extra });
  const fromTerminal = async (extra: Partial<TerminalPayload> = {}) => {
    await nodesStore.getState().create("bruce", { workspaceId: "w1", kind: "terminal", payload: terminalParent(extra) });
    scene = [...scene, { ...createNodeElement("terminal", { x: 600, y: 0 }), id: "bruce" } as unknown as ExcalidrawElement];
    terminalStatusStore.getState().set("bruce", { state: "running" });
    return spawnAgent("bruce", { task: "Write the tests", title: "Tests", skills: [], mcp_servers: [], plugins: [] });
  };

  it("opens a chat too, in the mode of what its parent runs under, and sends it the task as its first message", async () => {
    const result = await fromTerminal({ permission: "edits" });
    expect(result.error).toBeUndefined();
    expect(result.text).toContain("a chat on");
    expect(child()).toMatchObject({ agent: "claude", spawnedBy: "bruce", engine: { mode: "edits" } });
    expect(child()).not.toHaveProperty("permission");
    expect(child()).not.toHaveProperty("sessionId");
    await vi.waitFor(() => expect(sendChatLine).toHaveBeenCalledWith("child", expect.stringContaining("Write the tests"), { by: "agent" }));
  });

  it("works in auto under a parent with no permission of its own, as the person's chats start, and never above auto", async () => {
    await fromTerminal();
    expect(child().engine?.mode).toBe("auto");
    nodesStore.getState().forgetWorkspace("w1");
    nodesStore.setState({ nodes: {} });
    await nodesStore.getState().create("ada", { workspaceId: "w1", kind: "terminal", payload: parent("auto") });
    await fromTerminal({ permission: "work" });
    expect(child().engine?.mode).toBe("auto");
  });

  it("stays a terminal on another account than the default one, and for a mission's team", async () => {
    accountsStore.setState({ active: "work" });
    try {
      await fromTerminal();
      expect(child().engine).toBeUndefined();
    } finally {
      accountsStore.setState({ active: null });
    }
    nodesStore.getState().forgetWorkspace("w1");
    nodesStore.setState({ nodes: {} });
    await nodesStore.getState().create("ada", { workspaceId: "w1", kind: "terminal", payload: parent("auto") });
    await fromTerminal({ role: "manager", fleet: "f1" });
    expect(child().engine).toBeUndefined();
    expect(underMission("bruce")).toBe(true);
  });
});
