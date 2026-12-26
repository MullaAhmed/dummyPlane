// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { agentPresetsStore, type AgentPreset } from "@/agentPresets";
import { DEFAULT_CLI_LEVELS, modelRouterStore } from "@/app/modelRouterSetting";
import { subagentSettingsStore } from "@/app/subagentSettings";
import { createNodeElement } from "@/canvas/nodeElement";
import { shellStore } from "@/engine/roster";
import type { AgentInfo, Permission } from "@/ipc/pty";
import type { InstalledExtras } from "@/ipc/subagentExtras";
import { answer } from "@/mcp/router";
import { NEW_MISSION } from "@/mission/mission";
import { modelProxyStore } from "@/modelProxy/store";
import { LADDER_CLIS, readLadders } from "@/mission/router";
import { teamModel, teamRoute } from "@/mission/teamModel";
import { buildSpawnSpec, fleetSession } from "@/nodes/terminal/launch";
import type { ChatMode, TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { withWire } from "./wires";
import { agentsStore } from "./agentsStore";
import { geminiExtensionStore } from "./geminiExtension";
import { noteModels } from "./modelEfforts";
import { can } from "./capabilities";
import { addTerminal } from "./terminals";

/**
 * A level that opens a spawn_agent sub-agent on ANOTHER CLI (Claude's extreme level on Codex, say): the payload it
 * opens with, the answer's words, what falls back and why, what a pick becomes there, the tool texts read live, and
 * the mission side (a team agent keeps its CLI). The engine is `@/mission/router` routeLevel, `./spawnModel` and `./spawn`.
 */

vi.mock("@/engine/chatSession", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/engine/chatSession")>()), sendChatLine: vi.fn(() => Promise.resolve()) }));
vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately" } }));
vi.mock("@/ipc/pty", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/ipc/pty")>()),
  ptySendText: vi.fn(() => Promise.resolve()),
  ptyWrite: vi.fn(() => Promise.resolve()),
}));
vi.mock("@/nodes/terminal/registry", () => ({ freshText: vi.fn(() => ""), quietFor: vi.fn(() => 0), terminalText: vi.fn(() => "") }));
vi.mock("@/mission/ready", () => ({ whenReady: vi.fn(() => Promise.resolve(true)) }));
vi.mock("@/mission/events", () => ({ notify: vi.fn() }));
vi.mock("@/mission/queue", () => ({ pumpQueue: vi.fn(() => Promise.resolve()), giveNext: vi.fn(), afterReport: vi.fn(), settleQueue: vi.fn() }));
vi.mock("@/mission/launch", () => ({ endMission: vi.fn(), mergeMission: vi.fn(), reassignTask: vi.fn(), deliveryPending: vi.fn(() => false) }));
vi.mock("@/mission/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/mission/store")>()),
  workspaceCanvas: vi.fn(() => ({ frames: [], links: {} })),
}));
vi.mock("@/mission/folder", () => ({ missionFolder: vi.fn(() => "C:/code/project") }));
vi.mock("./naming", () => ({ nameForNewAgent: vi.fn(() => Promise.resolve("Robin")), pantheonForNewGroup: vi.fn(() => "norse") }));
vi.mock("./terminals", () => ({ addTerminal: vi.fn() }));
vi.mock("./spawnTree", async (importOriginal) => ({ ...(await importOriginal<typeof import("./spawnTree")>()), reflowSpawnTree: vi.fn(() => true) }));

let scene: ExcalidrawElement[] = [];
vi.mock("./sceneAccess", () => ({ sceneAccess: vi.fn(() => ({ shown: true, elements: () => scene, write: (next: readonly ExcalidrawElement[]) => (scene = [...next]) })) }));

const CWD = "C:/code/wt";
const running = (id: string) => terminalStatusStore.getState().set(id, { state: "running" });

async function addAgent(id = "batman", extra: Partial<TerminalPayload> = {}) {
  const payload: TerminalPayload = { title: id, name: id, agent: "claude", cwd: CWD, shell: "pwsh", command: "", sessionId: "s", ...extra };
  await nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload });
  scene.push({ ...createNodeElement("terminal", { x: 0, y: 0 }), id } as unknown as ExcalidrawElement);
  running(id);
}

const call = (nodeId: string, name: string, args: Record<string, unknown>) =>
  answer({ callId: 1, nodeId, method: "tools/call", params: { name, arguments: args } }) as Promise<{ content: { text: string }[]; isError?: boolean }>;
const NONE = { skills: [], mcp_servers: [], plugins: [] };
const spawn = (args: Record<string, unknown>, nodeId = "batman") => call(nodeId, "spawn_agent", { task: "Review the page", ...NONE, ...args });
const toolList = async (nodeId = "batman") =>
  ((await answer({ callId: 1, nodeId, method: "tools/list", params: {} })) as { tools: { name: string; description: string; inputSchema: { properties: Record<string, { description: string }> } }[] }).tools;
const textOf = (result: { content: { text: string }[] }) => result.content[0].text;

/** The ladders as Settings saves them, read as the store reads them. */
const useLadders = (raw: unknown, on = true) => modelRouterStore.setState({ on, levels: readLadders(raw) });
const EXTREME_TO_CODEX = { claude: { extreme: { agent: "codex", model: "gpt-x" } } };

const available = (...ids: AgentInfo["id"][]): AgentInfo[] => ids.map((id) => ({ id, available: true }));

/** What the mocked Rust answers: Codex's catalog, what each CLI has installed, and every check it is asked for. */
let codexModels: { id: string; label: string; efforts: string[]; defaultEffort: string | null }[] = [];
let installed: Partial<Record<string, InstalledExtras>> = {};
let checks: { agent: string; pick: Record<string, string[]> }[] = [];
let listings: string[] = [];
let created = 0;
const OWN_LIST: InstalledExtras = { skills: [], mcpServers: [], plugins: [] };

beforeEach(async () => {
  modelProxyStore.setState({ proxy: null });
  codexModels = [{ id: "gpt-x", label: "X", efforts: [], defaultEffort: null }];
  installed = {};
  checks = [];
  listings = [];
  mockIPC((cmd, args) => {
    if (cmd === "agent_models") return codexModels;
    if (cmd === "subagent_extras") {
      const { agent } = args as { agent: string };
      listings.push(agent);
      return installed[agent] ?? OWN_LIST;
    }
    if (cmd === "check_subagent_extras") {
      const { agent, pick } = args as { agent: string; pick: Record<string, string[]> };
      checks.push({ agent, pick });
      return pick;
    }
    return undefined;
  });
  vi.clearAllMocks();
  scene = [];
  created = 0;
  subagentSettingsStore.setState({ terminals: true, maxSpawned: 50 });
  modelRouterStore.setState({ on: true, levels: DEFAULT_CLI_LEVELS });
  agentsStore.setState({ loaded: true, agents: available("claude", "codex") });
  geminiExtensionStore.setState({ linked: null });
  // The list Codex gave in this folder, as the edit panel or an earlier spawn read it: kept for ten minutes, across tests.
  noteModels("codex", CWD, { state: "ready", models: codexModels });
  nodesStore.setState({ nodes: {} });
  workspacesStore.setState({ projectId: "p1", workspaces: [{ id: "w1", projectId: "p1", name: "A", position: 0, pantheon: null, kind: "canvas", folder: null }] });
  agentPresetsStore.setState({ byProject: {}, status: {}, deleted: {}, version: 0 });
  for (const id of Object.keys(terminalStatusStore.getState().statuses)) terminalStatusStore.getState().remove(id);
  vi.mocked(addTerminal).mockImplementation(async (_workspaceId, payload, center) => {
    const id = `child${++created}`;
    await nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload });
    scene.push({ ...createNodeElement("terminal", center), id } as unknown as ExcalidrawElement);
    running(id);
    return id;
  });
  await addAgent();
});

afterEach(() => {
  modelRouterStore.setState({ on: true, levels: DEFAULT_CLI_LEVELS });
  agentsStore.setState({ loaded: false, agents: [] });
  geminiExtensionStore.setState({ linked: null });
  agentPresetsStore.setState({ byProject: {}, status: {}, deleted: {}, version: 0 });
});

/** The payload the first sub-agent was opened with. */
const opened = () => vi.mocked(addTerminal).mock.calls[0][1];
/** A Claude sub-agent is a chat: its model is its chat's (`engine.model`); another CLI's terminal keeps `model`. */
const modelOf = (payload: TerminalPayload) => payload.engine?.model ?? payload.model;

describe("a chat's sub-agent a level sends to Codex", () => {
  /** A chat in `mode`, opened from a preset that lets it edit and run commands, or none. */
  async function addChat(mode: ChatMode, permission?: Permission) {
    useLadders(EXTREME_TO_CODEX);
    if (permission) usePreset({ ...KIT, permission });
    await addAgent("ada", { engine: { threadId: "t-ada", model: "m", mode }, ...(permission ? { presetId: KIT.id } : {}) });
  }
  const KIT: AgentPreset = { id: "id-kit", name: "Kit", agent: "claude", model: null, effort: null, permission: null, skills: [], plugins: [], mcpServers: [], subagents: [], carriedMcpServers: [], instructions: "" };
  const usePreset = (preset: AgentPreset) => agentPresetsStore.setState({ byProject: { p1: { presets: [preset], defaultId: null, subagentDefaultId: null } }, status: { p1: "ready" } });

  it.each([
    ["asks", "work", "ask"],
    ["edits", "work", "edits"],
    ["auto", "work", "edits"],
    ["auto", "ask", "ask"],
    // With no preset it would open as the user's own Codex settings say: full access, perhaps.
    ["asks", undefined, "ask"],
    ["auto", undefined, "edits"],
  ] as const)("of a chat that %s, its preset giving %s, may do no more than: %s", async (mode, given, permission) => {
    await addChat(mode, given);
    const result = await spawn({ level: "extreme" }, "ada");
    expect(result.isError, textOf(result)).toBeFalsy();
    expect(opened()).toMatchObject({ agent: "codex", permission, underChat: true });
    expect(buildSpawnSpec(opened(), "new").launch).toMatchObject({ permission, underChat: true });
    expect(textOf(result).includes("never looser than the agent that opened it")).toBe(given === "work");
  });

  it("is held to the stricter mode the chat takes next", async () => {
    await addChat("auto", "work");
    nodesStore.getState().update("ada", { engine: { threadId: "t-ada", model: "m", mode: "auto", launched: true, next: "asks" } });
    shellStore.setState({ shell: { ...shellStore.getState().shell, records: { "t-ada": { runtimeMode: "auto", interactionMode: "default" } } } });
    await spawn({ level: "extreme" }, "ada");
    expect(opened()).toMatchObject({ permission: "ask" });
  });

  it("is refused while the chat only plans, with nothing opened, listed or checked", async () => {
    await addChat("plan");
    const result = await spawn({ level: "extreme", skills: ["review"] }, "ada");
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("you are in plan mode");
    expect(textOf(result)).toContain("Codex");
    expect([...listings, ...checks]).toEqual([]);
    expect(addTerminal).not.toHaveBeenCalled();
    // On Claude it is a chat, which plans too.
    expect((await spawn({ level: "low" }, "ada")).isError).toBeFalsy();
    expect(opened()).toMatchObject({ agent: "claude", engine: { mode: "plan" } });
  });

  it("holds what it opens itself to the same, whatever preset that names", async () => {
    await addChat("asks");
    usePreset({ ...KIT, permission: "work" });
    useLadders({ ...EXTREME_TO_CODEX, codex: { extreme: { agent: "claude", model: "opus" } } });
    await spawn({ level: "extreme" }, "ada");
    await spawn({ level: "extreme", task: "Check it" }, "child1");
    const result = await call("child2", "spawn_agent", { task: "Read it again", preset: KIT.name });
    expect(result.isError, textOf(result)).toBeFalsy();
    const [, claude, last] = vi.mocked(addTerminal).mock.calls.map(([, payload]) => payload);
    // A Claude sub-agent of the Codex helper is a chat, held to what that helper runs under: it asks, as the chat above.
    expect(claude).toMatchObject({ agent: "claude", engine: { mode: "asks" } });
    // Its own sub-agent, a chat too, is never looser than it, whatever its preset asks.
    expect(last).toMatchObject({ presetId: KIT.id, engine: { mode: "asks" } });
  });
});

describe("what the sub-agent of another tool's agent may do unasked", () => {
  const openedBy = async (agent: AgentInfo["id"], extra: Partial<TerminalPayload> = {}) => {
    agentsStore.setState({ loaded: true, agents: available("claude", "codex", "gemini") });
    geminiExtensionStore.setState({ linked: true });
    await addAgent("ada", { agent, ...extra });
    const result = await spawn({ level: "medium" }, "ada");
    expect(result.isError, textOf(result)).toBeFalsy();
    return opened();
  };

  it.each([
    // Its own CLI's settings, which may ask for everything: the chat asks too, never auto.
    ["codex", undefined, "asks"],
    ["gemini", undefined, "asks"],
    ["codex", "ask", "asks"],
    ["codex", "edits", "edits"],
    ["codex", "work", "auto"],
    // As before: a Claude terminal's chats start as the person's do.
    ["claude", undefined, "auto"],
  ] as const)("a %s terminal with permission %s opens a chat that is in %s", async (agent, permission, mode) => {
    expect(await openedBy(agent, permission ? { permission } : {})).toMatchObject({ agent: "claude", engine: { mode } });
  });

  // Every pair of CLIs a level can join, with each permission: what the child is held to. Never a bare Ask on Codex, which is
  // the person's own settings there (`shell.rs`), full access perhaps: `underChat` has it written in full.
  const LIMITS = { none: "ask", ask: "ask", edits: "edits", work: "work" } as const;
  const PAIRS = (["claude", "codex", "gemini"] as const).flatMap((opener) =>
    (["codex", "gemini"] as const).filter((child) => child !== opener).flatMap((child) =>
      // A Claude's work refuses what it was not given; theirs is full access.
      (["none", "ask", "edits", "work"] as const).map((given) => [opener, given, child, opener === "claude" && given === "work" ? "edits" : LIMITS[given]] as const),
    ),
  );
  it.each(PAIRS)("a %s terminal in %s opens a %s one held to %s", async (opener, given, child, most) => {
    useLadders({ [opener]: { moyen: { agent: child }, medium: { agent: child } } });
    const payload = await openedBy(opener, given === "none" ? {} : { permission: given });
    expect(payload).toMatchObject({ agent: child, permission: most, underChat: true });
    expect(buildSpawnSpec(payload, "new").launch).toMatchObject({ permission: most, underChat: true });
  });

  it("a Claude terminal under a chat, given work by the user since, opens no Codex in full access", async () => {
    useLadders({ claude: { moyen: { agent: "codex" }, medium: { agent: "codex" } } });
    expect(await openedBy("claude", { underChat: true, permission: "work" })).toMatchObject({ agent: "codex", permission: "edits", underChat: true });
  });

  it("every CLI a level can go to takes a permission", () => {
    expect(LADDER_CLIS.filter((cli) => !can(cli, "permission"))).toEqual([]);
  });

  it("one of its own CLI keeps that CLI's settings, as its opener does", async () => {
    useLadders({ codex: { moyen: { agent: "codex", model: "gpt-x" }, medium: { agent: "codex", model: "gpt-x" } } });
    const payload = await openedBy("codex");
    expect(payload.agent).toBe("codex");
    expect(payload.permission).toBeUndefined();
  });

  it("a Codex Fleet's own sub-agent asks", async () => {
    const session = fleetSession("Fleet", { cwd: CWD, shell: "pwsh" } as never, "codex");
    await nodesStore.getState().create("f1", { workspaceId: "w1", kind: "fleet", payload: { name: "Fleet", session } });
    scene.push({ ...createNodeElement("fleet", { x: 0, y: 900 }), id: "f1" } as unknown as ExcalidrawElement);
    running("f1");
    const result = await spawn({ level: "medium" }, "f1");
    expect(result.isError, textOf(result)).toBeFalsy();
    expect(opened()).toMatchObject({ agent: "claude", engine: { mode: "asks" } });
  });
});

describe("a level that sends the sub-agent to Codex", () => {
  it("1. opens it on Codex gpt-x, none of Claude's account, switches or folders carried, and the answer says whose choice that was", async () => {
    useLadders(EXTREME_TO_CODEX);
    // A Claude parent with an account, switches and folders of its own: none of it is Codex's.
    nodesStore.setState({ nodes: {} });
    scene = [];
    await addAgent("batman", { accountId: "acc-work", extensions: { skillsOff: ["b"] }, addDirs: ["C:/scratch"] });
    const { ptySendText } = await import("@/ipc/pty");
    const result = await spawn({ level: "extreme" });
    expect(result.isError).toBeUndefined();
    const payload = opened();
    expect(payload.agent).toBe("codex");
    expect(payload.model).toBe("gpt-x");
    expect(payload.accountId).toBeUndefined();
    expect(payload.extensions).toBeUndefined();
    expect(payload.addDirs).toBeUndefined();
    expect(payload.spawnedBy).toBe("batman");
    const text = textOf(result);
    expect(text).toContain("on Codex gpt-x");
    expect(text).toContain("(the model router's extreme level, which the user sends to Codex)");
    expect(text).toContain("which the user sends to Codex");
    expect(text).toContain("as soon as its Codex is ready");
    // Nothing fell back: no word of a rung set aside.
    expect(text).not.toContain("keeps Claude");
    expect(text).not.toContain("cannot take it here");
    expect(text).not.toContain("no longer lists");
    // The costly model's brief goes to it all the same: it runs on gpt-x at the extreme level.
    await vi.waitFor(() => expect(ptySendText).toHaveBeenCalled());
    expect(vi.mocked(ptySendText).mock.calls[0][1]).toContain("You run on gpt-x, the model router's extreme level");
  });

  it("1b. looks for the installed agents first when their list was never read, rather than falling back for want of it", async () => {
    useLadders(EXTREME_TO_CODEX);
    agentsStore.setState({ loaded: false, agents: [] });
    mockIPC((cmd, args) => {
      if (cmd === "list_agents") return available("claude", "codex");
      if (cmd === "list_shells") return [];
      if (cmd === "subagent_extras") return OWN_LIST;
      if (cmd === "check_subagent_extras") return (args as { pick: unknown }).pick;
      return cmd === "agent_models" ? codexModels : undefined;
    });
    const result = await spawn({ level: "extreme" });
    expect(agentsStore.getState().loaded).toBe(true);
    expect(opened().agent).toBe("codex");
    expect(textOf(result)).not.toContain("cannot take it here");
  });

  it("2. a model named beside the level is set aside, and a Claude name never reaches Codex", async () => {
    useLadders(EXTREME_TO_CODEX);
    const result = await spawn({ level: "extreme", model: "opus" });
    expect(result.isError).toBeUndefined();
    expect(opened().agent).toBe("codex");
    expect(modelOf(opened())).toBe("gpt-x");
    expect(modelOf(opened())).not.toMatch(/opus|claude|sonnet|haiku|fable/i);
    const text = textOf(result);
    expect(text).toContain("The model you named (opus) was set aside: with a model router on, level chooses.");
    expect(text).toContain("on Codex gpt-x");
  });

  it.each([
    ["Codex is not installed", () => available("claude")],
    ["Codex is found but unavailable", () => [{ id: "claude" as const, available: true }, { id: "codex" as const, available: false }]],
    [
      "the user's model proxy does not serve Codex",
      () => {
        modelProxyStore.setState({ proxy: { on: true, url: "https://gw.example", speaks: "anthropic", keySet: true, supported: true, fault: null, notServed: [{ agent: "codex", why: "" }] } });
        return available("claude", "codex");
      },
    ],
  ])("3. falls back to Claude on Fable and says Codex cannot take it here when %s", async (_why, agents) => {
    useLadders(EXTREME_TO_CODEX);
    agentsStore.setState({ agents: agents() });
    const result = await spawn({ level: "extreme" });
    expect(result.isError).toBeUndefined();
    expect(opened().agent).toBe("claude");
    expect(modelOf(opened())).toBe("claude-fable-5-2");
    const text = textOf(result);
    expect(text).toContain("on Fable 5.2 (the model router's extreme level)");
    expect(text).toContain("Its level (extreme) sends work to Codex in Settings, which cannot take it here (not installed, without dummyPlane's tools, or not served by the user's model proxy): it opened on Claude instead, Fable 5.2.");
    expect(text).not.toContain("which the user sends to Codex");
    // On Claude, a chat: it has the task at once.
    expect(text).toContain("a chat on Fable 5.2");
    expect(text).toContain("gets the task at once");
    // Its picks are checked as for any Claude sub-agent, and Codex's list is never read for them.
    expect(listings).toEqual([]);
    expect(checks.map((check) => check.agent)).toEqual(["claude"]);
  });

  it("4. falls back to Claude on Fable when Codex no longer lists the model, and says so", async () => {
    useLadders(EXTREME_TO_CODEX);
    noteModels("codex", CWD, { state: "ready", models: [{ id: "gpt-other", label: "Other", efforts: [], defaultEffort: null }] });
    const result = await spawn({ level: "extreme" });
    expect(result.isError).toBeUndefined();
    expect(opened().agent).toBe("claude");
    expect(modelOf(opened())).toBe("claude-fable-5-2");
    expect(textOf(result)).toContain("Its level (extreme) picks gpt-x on Codex in Settings, which Codex no longer lists: it opened on Claude instead, Fable 5.2.");
  });

  it("4b. reads Codex's list itself in a folder where none was read, and falls back when the model is not in it", async () => {
    useLadders(EXTREME_TO_CODEX);
    codexModels = [{ id: "gpt-other", label: "Other", efforts: [], defaultEffort: null }];
    nodesStore.setState({ nodes: {} });
    scene = [];
    await addAgent("batman", { cwd: "C:/code/other-folder" });
    const result = await spawn({ level: "extreme" });
    expect(opened().agent).toBe("claude");
    expect(modelOf(opened())).toBe("claude-fable-5-2");
    expect(textOf(result)).toContain("no longer lists");
  });

  it("4c. a Codex whose list cannot be read takes the model on trust", async () => {
    useLadders(EXTREME_TO_CODEX);
    mockIPC((cmd) => {
      if (cmd === "agent_models") throw new Error("codex is cold");
      if (cmd === "subagent_extras") return OWN_LIST;
      return cmd === "check_subagent_extras" ? { skills: [], mcpServers: [], plugins: [] } : undefined;
    });
    nodesStore.setState({ nodes: {} });
    scene = [];
    await addAgent("batman", { cwd: "C:/code/cold-folder" });
    const result = await spawn({ level: "extreme" });
    expect(opened().agent).toBe("codex");
    expect(modelOf(opened())).toBe("gpt-x");
    expect(textOf(result)).toContain("on Codex gpt-x");
  });

  it("5. a rung that names no model opens Codex on its own default: no model set, and the answer says so", async () => {
    useLadders({ claude: { extreme: { agent: "codex" } } });
    const result = await spawn({ level: "extreme" });
    expect(result.isError).toBeUndefined();
    expect(opened().agent).toBe("codex");
    expect(modelOf(opened())).toBeUndefined();
    const text = textOf(result);
    expect(text).toContain("on Codex's own default model (the model router's extreme level, which the user sends to Codex)");
    expect(text).toContain("as soon as its Codex is ready");
    // No model to be costly on: the costly brief is not typed.
    const { ptySendText } = await import("@/ipc/pty");
    await vi.waitFor(() => expect(ptySendText).toHaveBeenCalled());
    expect(vi.mocked(ptySendText).mock.calls[0][1]).not.toContain("You run on");
  });
});

describe("the picks of a sub-agent a level sent to another CLI", () => {
  it("6. keep what Codex has under its own spelling, leave out what it lacks and name it, and are checked against Codex", async () => {
    useLadders(EXTREME_TO_CODEX);
    installed.codex = { skills: [{ name: "Frontend-Design", on: true }], mcpServers: [], plugins: [] };
    const result = await spawn({ level: "extreme", skills: ["frontend-design", "missing-skill"], mcp_servers: [], plugins: [] });
    expect(result.isError).toBeUndefined();
    expect(opened().agent).toBe("codex");
    expect(opened().extras).toEqual({ skills: ["Frontend-Design"], mcpServers: [], plugins: [] });
    // Rust was asked about Codex's list and checked the pick as kept, never Claude's.
    expect(listings).toEqual(["codex"]);
    expect(checks).toEqual([{ agent: "codex", pick: { skills: ["Frontend-Design"], mcpServers: [], plugins: [] } }]);
    const text = textOf(result);
    expect(text).toContain("Codex does not have these of your picks, left out: skills missing-skill.");
    expect(text).not.toContain("left out: skills frontend-design");
    expect(text).toContain("It gets skills Frontend-Design; no MCP server but dummyplane; no plugins.");
  });

  it("6b. a name that matches two items by case only, or one that cannot be picked, is left out too", async () => {
    useLadders(EXTREME_TO_CODEX);
    installed.codex = {
      skills: [
        { name: "Deploy", on: true },
        { name: "DEPLOY", on: true },
      ],
      mcpServers: [{ name: "dummyplane", on: true, locked: "own" }],
      plugins: [],
    };
    const result = await spawn({ level: "extreme", skills: ["deploy"], mcp_servers: ["dummyplane"], plugins: [] });
    expect(result.isError).toBeUndefined();
    expect(opened().extras).toEqual({ skills: [], mcpServers: [], plugins: [] });
    expect(textOf(result)).toContain("left out: skills deploy; MCP servers dummyplane.");
  });

  it("7. go to no CLI that takes none: Gemini gets no extras, and the answer says it starts with its own", async () => {
    useLadders({ claude: { extreme: { agent: "gemini", model: "gemini-x" } } });
    agentsStore.setState({ agents: available("claude", "codex", "gemini") });
    geminiExtensionStore.setState({ linked: true });
    const result = await spawn({ level: "extreme", skills: ["frontend-design"], mcp_servers: ["github"], plugins: [] });
    expect(result.isError).toBeUndefined();
    expect(opened().agent).toBe("gemini");
    expect(modelOf(opened())).toBe("gemini-x");
    expect(opened().extras).toBeUndefined();
    expect(opened().extensions).toBeUndefined();
    const text = textOf(result);
    expect(text).toContain("on Gemini gemini-x");
    expect(text).toContain("which the user sends to Gemini");
    expect(text).toContain("Gemini takes no skills, MCP servers or plugins from dummyPlane: your picks were left out, and it starts with its own.");
    // Nothing was listed or checked for a CLI that takes none.
    expect(listings).toEqual([]);
    expect(checks).toEqual([]);
  });

  it("7b. with only empty picks, Gemini is not told of any left out", async () => {
    useLadders({ claude: { extreme: { agent: "gemini", model: "gemini-x" } } });
    agentsStore.setState({ agents: available("claude", "gemini") });
    geminiExtensionStore.setState({ linked: true });
    const result = await spawn({ level: "extreme" });
    expect(opened().agent).toBe("gemini");
    expect(opened().extras).toBeUndefined();
    expect(textOf(result)).not.toContain("takes no skills");
  });

  it("7c. Gemini without dummyPlane's extension linked cannot take the work: it falls back to Claude", async () => {
    useLadders({ claude: { extreme: { agent: "gemini", model: "gemini-x" } } });
    agentsStore.setState({ agents: available("claude", "gemini") });
    geminiExtensionStore.setState({ linked: false });
    const result = await spawn({ level: "extreme" });
    expect(opened().agent).toBe("claude");
    expect(modelOf(opened())).toBe("claude-fable-5-2");
    expect(textOf(result)).toContain("sends work to Gemini in Settings, which cannot take it here");
  });
});

describe("a preset's sub-agent, and routine work", () => {
  const LEAN: AgentPreset = {
    id: "id-lean",
    name: "Lean",
    agent: "claude",
    model: null,
    effort: null,
    permission: null,
    skills: [],
    plugins: [],
    mcpServers: [],
    subagents: [],
    carriedMcpServers: [],
    instructions: "",
  };

  it("8. a preset naming no model keeps Claude: it opens on Fable, and the answer says a preset's sub-agent keeps Claude", async () => {
    useLadders(EXTREME_TO_CODEX);
    agentPresetsStore.setState({ byProject: { p1: { presets: [LEAN], defaultId: null, subagentDefaultId: null } }, status: { p1: "ready" } });
    const result = await call("batman", "spawn_agent", { task: "Review the page", preset: "Lean", level: "extreme" });
    expect(result.isError).toBeUndefined();
    expect(opened().agent).toBe("claude");
    expect(modelOf(opened())).toBe("claude-fable-5-2");
    expect(opened().presetId).toBe(LEAN.id);
    const text = textOf(result);
    expect(text).toContain("Its level (extreme) sends work to Codex in Settings, but a preset's sub-agent keeps Claude: it runs on Claude, Fable 5.2.");
    expect(text).not.toContain("which the user sends to Codex");
    expect(text).toContain("It starts from the preset Lean.");
  });

  it("9. routine work (kind write) given extreme is lowered to medium, which the ladder keeps on Claude: it opens on Sonnet", async () => {
    useLadders(EXTREME_TO_CODEX);
    const result = await spawn({ level: "extreme", kind: "write" });
    expect(result.isError).toBeUndefined();
    expect(opened().agent).toBe("claude");
    expect(modelOf(opened())).toBe("claude-sonnet-5-6");
    const text = textOf(result);
    expect(text).toContain("Its level was lowered from extreme to medium: write work is routine");
    expect(text).toContain("on Sonnet 5.6 (the model router's medium level)");
    expect(text).not.toContain("Codex");
    // And the same call as planning work goes to Codex.
    const plan = await spawn({ level: "extreme", kind: "plan", task: "Design the cache" });
    expect(vi.mocked(addTerminal).mock.calls[1][1].agent).toBe("codex");
    expect(textOf(plan)).toContain("on Codex gpt-x");
  });

  it("9b. routine work whose medium level goes to Codex follows it there", async () => {
    useLadders({ claude: { moyen: { agent: "codex", model: "gpt-x" } } });
    const result = await spawn({ level: "extreme", kind: "verify" });
    expect(opened().agent).toBe("codex");
    expect(modelOf(opened())).toBe("gpt-x");
    expect(textOf(result)).toContain("lowered from extreme to medium");
  });
});

describe("what the tools say, read live", () => {
  it("10. a model named with no level, for a Claude sub-agent, is refused with the live Claude ladder", async () => {
    useLadders({ claude: { faible: "claude-sonnet-5-6", extreme: { agent: "codex", model: "gpt-x" } } });
    const result = await spawn({ model: "opus" });
    expect(result.isError).toBe(true);
    expect(addTerminal).not.toHaveBeenCalled();
    const text = textOf(result);
    expect(text).toContain('model "opus" is not taken');
    expect(text).toContain("low Sonnet 5.6, medium Sonnet 5.6, high Opus 5.6, extreme gpt-x on Codex");
    expect(text).not.toContain("low Haiku 5.5");
  });

  it("11. spawn_agent's level description holds the live ladder, and follows the store without reloading anything", async () => {
    useLadders(EXTREME_TO_CODEX);
    const level = async () => (await toolList()).find((tool) => tool.name === "spawn_agent")!.inputSchema.properties.level.description;
    expect(await level()).toContain("extreme gpt-x on Codex");
    expect(await level()).toContain("low Haiku 5.5, medium Sonnet 5.6, high Opus 5.6, extreme gpt-x on Codex");
    // The user edits the ladders in Settings: the next listing says it.
    useLadders({ claude: { eleve: { agent: "codex" }, extreme: { agent: "gemini", model: "gemini-x" } }, codex: { faible: "gpt-mini" } });
    const next = await level();
    expect(next).toContain("high Codex's own default model");
    expect(next).toContain("extreme gemini-x on Gemini");
    expect(next).not.toContain("gpt-x on Codex");
    // Codex's own ladder, once the user maps it, is told as well.
    expect(next).toContain("low gpt-mini");
    useLadders({});
    expect(await level()).not.toContain("on Codex");
  });

  it("12. installed_extras ends with the levels that open on another agent, and says nothing with the router off", async () => {
    useLadders({ claude: { eleve: { agent: "codex" }, extreme: { agent: "codex", model: "gpt-x" } } });
    const on = await call("batman", "installed_extras", {});
    expect(on.isError).toBeUndefined();
    const lines = textOf(on).split("\n\n");
    expect(lines[lines.length - 1]).toBe(
      "With the model router on, some levels open your sub-agent on another agent: high on Codex, extreme on Codex. There, what you pick that agent does not have is left out, and the answer names it.",
    );
    // The lists are the spawner's own CLI's (Claude), as picked for; the ladder's agent is only named after them.
    expect(listings).toEqual(["claude"]);
    useLadders(EXTREME_TO_CODEX, false);
    expect(textOf(await call("batman", "installed_extras", {}))).not.toContain("another agent");
    // The router on again, but vetoed at the spawner's own switch: still none.
    useLadders(EXTREME_TO_CODEX);
    nodesStore.getState().update("batman", { router: false });
    expect(textOf(await call("batman", "installed_extras", {}))).not.toContain("another agent");
    // No level crossing at all: none either.
    nodesStore.getState().update("batman", { router: undefined });
    useLadders({ claude: { extreme: "claude-opus-5-6" } });
    expect(textOf(await call("batman", "installed_extras", {}))).not.toContain("another agent");
  });
});

describe("a mission's team agent keeps its CLI", () => {
  const HIGH_TO_CODEX = { claude: { eleve: { agent: "codex", model: "gpt-x" } } };

  async function addFleet() {
    const session = fleetSession("Chef", { cwd: "C:/code/elsewhere", shell: "pwsh" }, "claude");
    await nodesStore.getState().create("chef", { workspaceId: "w1", kind: "fleet", payload: { name: "Chef", session, mission: { ...NEW_MISSION, state: "en_cours", maxAgents: 4, members: [], startedAt: Date.now() } } });
    scene.push({ ...createNodeElement("fleet", { x: 1200, y: 0 }), id: "chef" } as unknown as ExcalidrawElement);
    running("chef");
  }

  it("13a. teamRoute and teamModel keep the team on Claude's own model for the level and say the rung was set aside", async () => {
    useLadders(HIGH_TO_CODEX);
    await addFleet();
    const routed = teamRoute("claude", "eleve");
    expect(routed).toEqual({ agent: "claude", model: "claude-opus-5-6", fell: { rung: { agent: "codex", model: "gpt-x" }, why: "fixed" } });
    expect(teamRoute("claude", "moyen")).toEqual({ agent: "claude", model: "claude-sonnet-5-6" });
    const mission = { ...NEW_MISSION, state: "en_cours" as const };
    expect(teamModel("chef", mission, { level: "eleve" })).toBe("claude-opus-5-6");
    // A linked Codex agent keeps Codex, and follows Claude's ladder where the model named is Codex's own.
    expect(teamRoute("codex", "eleve")).toEqual({ agent: "codex", model: "gpt-x" });
  });

  it("13b. hand_off into the running mission says its agent starts on Opus 5.6 and that a team agent keeps its CLI", async () => {
    useLadders(HIGH_TO_CODEX);
    await addFleet();
    // Batman is wired to the Fleet, as "+ Link" then a click on the Fleet wires him.
    scene = withWire(scene, "chef", "batman");
    const result = await call("batman", "hand_off", { title: "Fix the login", brief: "The form loses its state.", level: "high" });
    expect(result.isError).toBeUndefined();
    const text = textOf(result);
    expect(text).toContain("Its agent starts on Opus 5.6 (the model router's high level).");
    expect(text).toContain("Its level (high) sends work to Codex in Settings, but a mission's team agent keeps its CLI: it runs on Claude, Opus 5.6.");
    expect(text).not.toContain("a preset's sub-agent");
    // Other levels are untouched.
    const medium = await call("batman", "hand_off", { title: "Fix the logout", brief: "b", level: "medium" });
    expect(textOf(medium)).toContain("Its agent starts on Sonnet 5.6 (the model router's medium level).");
    expect(textOf(medium)).not.toContain("keeps its CLI");
  });
});

describe("ladders of the router that is off", () => {
  it("with Settings off and no switch on, a level sends nothing anywhere: the sub-agent opens on its spawner's CLI with no model", async () => {
    useLadders(EXTREME_TO_CODEX, false);
    const result = await spawn({ level: "extreme" });
    expect(result.isError).toBeUndefined();
    expect(opened().agent).toBe("claude");
    // A chat: with no model routed it runs on the person's settings model, Sonnet 5.6 when they name none (here).
    expect(modelOf(opened())).toBe("claude-sonnet-5-6");
    expect(textOf(result)).toContain("picked no model: the model router is off in dummyPlane's Settings");
    expect(textOf(result)).not.toContain("Codex");
  });

  it("the ladders are read as saved: a rung to a CLI that is gone from the table is dropped and the level keeps Claude's model", async () => {
    useLadders({ claude: { extreme: { agent: "notacli", model: "x" } } });
    const result = await spawn({ level: "extreme" });
    expect(opened().agent).toBe("claude");
    expect(modelOf(opened())).toBe("claude-fable-5-2");
    expect(textOf(result)).toContain("on Fable 5.2 (the model router's extreme level)");
  });
});
