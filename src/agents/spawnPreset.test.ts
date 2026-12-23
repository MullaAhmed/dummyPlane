// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { agentPresetsStore, type AgentPreset } from "@/agentPresets";
import { modelRouterStore } from "@/app/modelRouterSetting";
import { subagentSettingsStore } from "@/app/subagentSettings";
import { createNodeElement } from "@/canvas/nodeElement";
import { answer } from "@/mcp/router";
import { NEW_MISSION, type Mission } from "@/mission/mission";
import { buildSpawnSpec, fleetSession } from "@/nodes/terminal/launch";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { presetLine } from "./spawnPreset";
import { addTerminal } from "./terminals";

/**
 * spawn_agent's `preset` (docs/design/agent-presets.md, "Sub-agents"): one test per row of the design's table, the
 * model rules, a manager's refusal, the description with and without presets, and what a preset sub-agent's payload holds.
 */

vi.mock("@/engine/chatSession", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/engine/chatSession")>()), sendChatLine: vi.fn(() => Promise.resolve()) }));
vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/ipc/pty", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/ipc/pty")>()),
  ptySendText: vi.fn(() => Promise.resolve()),
  ptyWrite: vi.fn(() => Promise.resolve()),
}));
vi.mock("@/nodes/terminal/registry", () => ({ freshText: vi.fn(() => ""), quietFor: vi.fn(() => 0) }));
vi.mock("@/mission/ready", () => ({ whenReady: vi.fn(() => Promise.resolve(true)) }));
vi.mock("@/mission/events", () => ({ notify: vi.fn() }));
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

const running = (id: string) => terminalStatusStore.getState().set(id, { state: "running" });

async function addAgent(id = "batman", extra: Partial<TerminalPayload> = {}) {
  const payload: TerminalPayload = { title: id, name: id, agent: "claude", cwd: "C:/code/wt", shell: "pwsh", command: "", sessionId: "s", ...extra };
  await nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload });
  scene.push({ ...createNodeElement("terminal", { x: 0, y: 0 }), id } as unknown as ExcalidrawElement);
  running(id);
}

async function addFleet(agent: "claude" | "codex" = "claude", mission: Mission = { ...NEW_MISSION }) {
  const session = fleetSession("Fleet", { cwd: "C:/code/elsewhere", shell: "pwsh" }, agent);
  await nodesStore.getState().create("fleet", { workspaceId: "w1", kind: "fleet", payload: { name: "Fleet", session, mission } });
  scene.push({ ...createNodeElement("fleet", { x: 0, y: 0 }), id: "fleet" } as unknown as ExcalidrawElement);
  running("fleet");
}

const call = (nodeId: string, name: string, args: Record<string, unknown>) =>
  answer({ callId: 1, nodeId, method: "tools/call", params: { name, arguments: args } }) as Promise<{ content: { text: string }[]; isError?: boolean }>;
const spawn = (args: Record<string, unknown>, nodeId = "batman") => call(nodeId, "spawn_agent", { task: "Review the page", ...args });
const toolList = async (nodeId = "batman") => ((await answer({ callId: 1, nodeId, method: "tools/list", params: {} })) as { tools: { name: string; description: string; inputSchema: { required: string[]; properties: Record<string, { description: string }> } }[] }).tools;
const spawnTool = async (nodeId = "batman") => (await toolList(nodeId)).find((tool) => tool.name === "spawn_agent")!;

const LISTS = { skills: ["deploy"], mcp_servers: ["github"], plugins: [] as string[] };
const NONE = { skills: [], mcp_servers: [], plugins: [] };

const preset = (name: string, extra: Partial<AgentPreset> = {}): AgentPreset => ({
  id: `id-${name.toLowerCase().replace(/\W+/g, "-")}`,
  name,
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
  ...extra,
});

const FRONTEND = preset("Frontend", { model: "opus", skills: ["impeccable", "design-taste-frontend"], mcpServers: ["playwright"], instructions: "Shoot the page at three sizes.\nThen report." });
const LEAN = preset("Lean");

/** The repo's presets, as the store reads them: project p1, which workspace w1 belongs to. */
function repoHas(presets: AgentPreset[], subagentDefault?: AgentPreset) {
  agentPresetsStore.setState({
    byProject: { p1: { presets, defaultId: null, subagentDefaultId: subagentDefault?.id ?? null } },
    status: { p1: "ready" },
  });
}

/** What Rust is asked to check (`check_subagent_extras`); it answers with the pick it was given. */
let checks: Record<string, string[]>[] = [];
let created = 0;

beforeEach(async () => {
  modelRouterStore.setState({ on: false, levels: {} });
  checks = [];
  mockIPC((cmd, args) => {
    if (cmd !== "check_subagent_extras") return undefined;
    const { pick } = args as { pick: Record<string, string[]> };
    checks.push(pick);
    return pick;
  });
  vi.clearAllMocks();
  scene = [];
  created = 0;
  subagentSettingsStore.setState({ terminals: true, maxSpawned: 50 });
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

/** The payload the first sub-agent was opened with. */
const opened = () => vi.mocked(addTerminal).mock.calls[0][1];

describe("the table of spawn_agent's preset", () => {
  it("row 1: a preset naming one of the repo's presets gives the sub-agent that preset, by name, whatever its case", async () => {
    repoHas([FRONTEND, LEAN]);
    const result = await spawn({ preset: "  frontEND " });
    expect(result.isError).toBeUndefined();
    expect(opened().presetId).toBe(FRONTEND.id);
    expect(result.content[0].text).toContain("It starts from the preset Frontend.");
    // Nothing was checked against what the CLI lists: the kit is the preset's, read by the launch.
    expect(checks).toEqual([]);
  });

  it("row 1: giving lists as well is refused, naming them, and opens nothing", async () => {
    repoHas([FRONTEND]);
    const result = await spawn({ preset: "Frontend", skills: ["deploy"], plugins: [] });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("preset Frontend is the sub-agent's whole kit");
    expect(result.content[0].text).toContain("skills, plugins");
    expect(addTerminal).not.toHaveBeenCalled();
  });

  it("row 1: all three lists as [] beside a preset are refused too", async () => {
    repoHas([FRONTEND]);
    const result = await spawn({ preset: "Frontend", ...NONE });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("skills, mcp_servers, plugins");
    expect(addTerminal).not.toHaveBeenCalled();
  });

  it("row 2: a preset naming none of the repo's refuses, lists the repo's presets and says to use the lists", async () => {
    repoHas([FRONTEND, LEAN]);
    const result = await spawn({ preset: "Backend" });
    expect(result.isError).toBe(true);
    const text = result.content[0].text;
    expect(text).toContain('this repo has no preset named "Backend"');
    expect(text).toContain("Its presets: Frontend, Lean.");
    expect(text).toContain("Leave preset out and give skills, mcp_servers and plugins instead");
    expect(addTerminal).not.toHaveBeenCalled();
  });

  it("row 2: in a repo with no presets at all it says so and points at the lists", async () => {
    const result = await spawn({ preset: "Frontend" });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("this repo has no presets");
    expect(result.content[0].text).toContain("give skills, mcp_servers and plugins instead");
    expect(addTerminal).not.toHaveBeenCalled();
  });

  it("row 2: a preset that is no text is refused as a shape, not read as a name", async () => {
    repoHas([FRONTEND]);
    const result = await spawn({ preset: 3 });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("preset must be the name of one of this repo's presets");
  });

  it("row 3: the three lists and no preset open as before, the repo's presets left alone, even with a Sub-agent default", async () => {
    repoHas([FRONTEND, LEAN], LEAN);
    const result = await spawn(LISTS);
    expect(result.isError).toBeUndefined();
    expect(checks).toEqual([{ skills: ["deploy"], mcpServers: ["github"], plugins: [] }]);
    expect(opened().extras).toEqual({ skills: ["deploy"], mcpServers: ["github"], plugins: [] });
    expect(opened().presetId).toBeUndefined();
    expect(result.content[0].text).toContain("It gets skills deploy; MCP servers github; no plugins.");
    expect(result.content[0].text).not.toContain("preset");
  });

  it("row 3: some of the lists with a Sub-agent default is still refused as before, not mixed with the default", async () => {
    repoHas([LEAN], LEAN);
    const result = await spawn({ skills: [] });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("mcp_servers and plugins are required.");
    expect(addTerminal).not.toHaveBeenCalled();
  });

  it("row 4: neither a preset nor lists, and the repo has a Sub-agent default: the sub-agent gets it", async () => {
    repoHas([FRONTEND, LEAN], LEAN);
    const result = await spawn({});
    expect(result.isError).toBeUndefined();
    expect(opened().presetId).toBe(LEAN.id);
    expect(result.content[0].text).toContain("It starts from the repo's Sub-agent default preset, Lean");
    expect(checks).toEqual([]);
  });

  it("row 5: neither, and no Sub-agent default: refused as today, the three lists required", async () => {
    repoHas([FRONTEND, LEAN]);
    const result = await spawn({});
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("skills, mcp_servers and plugins are required.");
    expect(result.content[0].text).toContain("Call installed_extras");
    expect(addTerminal).not.toHaveBeenCalled();
  });

  it("row 5: and in a repo with no presets at all, exactly as before presets", async () => {
    const result = await spawn({});
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("skills, mcp_servers and plugins are required.");
    expect(addTerminal).not.toHaveBeenCalled();
  });

  it("a preset made after the session began is taken at once, though the listing was read before", async () => {
    const before = await spawnTool();
    expect(before.inputSchema.properties).not.toHaveProperty("preset");
    repoHas([FRONTEND]);
    const result = await spawn({ preset: "Frontend" });
    expect(result.isError).toBeUndefined();
    expect(opened().presetId).toBe(FRONTEND.id);
  });
});

describe("a sub-agent opened with a preset", () => {
  it("holds its presetId and none of the three lists, nor its parent's own pick or switches", async () => {
    repoHas([FRONTEND]);
    // A spawner that was itself picked a kit and switched a skill off: none of it follows into a preset's.
    nodesStore.setState({ nodes: {} });
    scene = [];
    await addAgent("batman", { extras: { skills: ["a"], mcpServers: [], plugins: [] }, extensions: { skillsOff: ["b"] } });
    const result = await spawn({ preset: "Frontend" });
    expect(result.isError).toBeUndefined();
    const payload = opened();
    expect(payload.presetId).toBe(FRONTEND.id);
    expect(payload.extras).toBeUndefined();
    expect(payload.extensions).toBeUndefined();
    expect(payload.role).toBeUndefined();
    expect(payload.spawnedBy).toBe("batman");
    expect(payload.agent).toBe("claude");
  });

  it("is opened under its parent's permission when its preset sets none, as before presets", async () => {
    repoHas([LEAN]);
    nodesStore.setState({ nodes: {} });
    scene = [];
    await addAgent("batman", { permission: "ask" });
    await spawn({ preset: "Lean" });
    // A Claude sub-agent is a chat: its parent's permission is its mode.
    expect(opened().engine?.mode).toBe("asks");
  });

  it("is opened for a Fleet's ad-hoc work as for an agent's", async () => {
    repoHas([FRONTEND]);
    await addFleet();
    const result = await spawn({ preset: "Frontend" }, "fleet");
    expect(result.isError).toBeUndefined();
    expect(opened().presetId).toBe(FRONTEND.id);
  });
});

describe("a preset's permission and its spawner's", () => {
  const REVIEWER = preset("Frontend reviewer", { permission: "work", model: "opus", mcpServers: ["playwright"] });
  /** A Fleet whose night is on, its agents allowed to work unasked or held to what its mission sets. */
  const night = (permission: Mission["permission"]): Mission => ({ ...NEW_MISSION, state: "en_cours", overnight: true, budgetMin: 480, permission });

  it("is the preset's own when it sets one, over a parent that asks: the sub-agent launches in work mode", async () => {
    repoHas([REVIEWER]);
    nodesStore.setState({ nodes: {} });
    scene = [];
    await addAgent("batman", { permission: "ask" });
    const result = await spawn({ preset: "Frontend reviewer" });
    expect(result.isError).toBeUndefined();
    // No permission of its own: the launch reads the preset's, as it reads its kit.
    expect(opened()).not.toHaveProperty("permission");
    expect(buildSpawnSpec(opened(), "new", REVIEWER).claude?.permission).toBe("work");
  });

  it("is the preset's over the stricter one too: a preset that asks holds a parent that works", async () => {
    const careful = preset("Careful", { permission: "ask" });
    repoHas([careful]);
    nodesStore.setState({ nodes: {} });
    scene = [];
    await addAgent("batman", { permission: "work" });
    await spawn({ preset: "Careful" });
    expect(buildSpawnSpec(opened(), "new", careful).claude?.permission).toBe("ask");
  });

  it("is the preset's over a mission's night, a Fleet's sub-agent included", async () => {
    repoHas([preset("Careful", { permission: "ask" })]);
    await addFleet("claude", night("work"));
    // Without a preset the night's permission reaches its sub-agent, as before presets.
    const plain = await spawn({ ...NONE }, "fleet");
    expect(plain.isError).toBeUndefined();
    expect(vi.mocked(addTerminal).mock.calls[0][1].permission).toBe("work");
    const result = await spawn({ preset: "Careful" }, "fleet");
    expect(result.isError).toBeUndefined();
    const payload = vi.mocked(addTerminal).mock.calls[1][1];
    // A chat: it asks as its preset says; it keeps the night's permission for its kit's no-push rule, which the night's end takes back.
    expect(payload.engine?.mode).toBe("asks");
    expect(payload.permission).toBe("work");
  });

  it("is the Sub-agent default's, the same as a preset named", async () => {
    repoHas([REVIEWER], REVIEWER);
    nodesStore.setState({ nodes: {} });
    scene = [];
    await addAgent("batman", { permission: "ask" });
    await spawn({});
    expect(opened().presetId).toBe(REVIEWER.id);
    expect(buildSpawnSpec(opened(), "new", REVIEWER).claude?.permission).toBe("work");
  });

  it("is the mission night's when its preset sets none: the night's rules still bind it", async () => {
    repoHas([LEAN]);
    await addFleet("claude", night("work"));
    await spawn({ preset: "Lean" }, "fleet");
    expect(opened().permission).toBe("work");
    expect(buildSpawnSpec(opened(), "new", LEAN).claude?.permission).toBe("work");
  });

  it("is nothing when neither sets one: the launch asks as Claude does", async () => {
    repoHas([LEAN]);
    await spawn({ preset: "Lean" });
    expect(opened()).not.toHaveProperty("permission");
    expect(buildSpawnSpec(opened(), "new", LEAN).claude?.permission).toBeUndefined();
  });
});

describe("what a sub-agent inherits is its parent's effective permission", () => {
  const REVIEWER = preset("Frontend reviewer", { permission: "work" });
  const EDITOR = preset("Editor", { permission: "edits" });
  const night = (permission: Mission["permission"]): Mission => ({ ...NEW_MISSION, state: "en_cours", overnight: true, budgetMin: 480, permission });
  /**
   * The permission a launch of this sub-agent's payload reads: none of a preset's, a plain sub-agent has no preset. A
   * Claude sub-agent of an agent is a chat: its mode, as the permission it stands for (asks, edits, auto as work).
   */
  const launched = (index: number) => {
    const payload = vi.mocked(addTerminal).mock.calls[index][1];
    return payload.engine ? ({ asks: "ask", edits: "edits", auto: "work", plan: "plan" } as const)[payload.engine.mode ?? "asks"] : buildSpawnSpec(payload, "new").claude?.permission;
  };
  const plain = (nodeId: string) => spawn({ ...NONE }, nodeId);

  it("night Fleet (work) -> a preset child whose preset sets work -> a plain grandchild: work, and the night's push block with it", async () => {
    repoHas([REVIEWER]);
    await addFleet("claude", night("work"));
    await spawn({ preset: "Frontend reviewer" }, "fleet");
    // A chat in its preset's mode, which keeps the night's permission: its kit refuses git push under it.
    expect(vi.mocked(addTerminal).mock.calls[0][1]).toMatchObject({ permission: "work", engine: { mode: "auto" } });
    const result = await plain("child1");
    expect(result.isError).toBeUndefined();
    expect(launched(1)).toBe("work");
  });

  it("an ask parent -> a Frontend reviewer (work) -> a plain grandchild: the reviewer's work, not the top parent's ask", async () => {
    repoHas([REVIEWER]);
    nodesStore.setState({ nodes: {} });
    scene = [];
    await addAgent("batman", { permission: "ask" });
    await spawn({ preset: "Frontend reviewer" });
    // Its preset's work wins over its parent's ask, as for a terminal: it is a chat in auto.
    expect(launched(0)).toBe("work");
    await plain("child1");
    expect(launched(1)).toBe("work");
  });

  it("a rail-launched preset terminal (no permission of its own, its preset sets edits) -> a plain child: edits", async () => {
    repoHas([EDITOR]);
    nodesStore.setState({ nodes: {} });
    scene = [];
    await addAgent("batman", { presetId: EDITOR.id });
    const result = await plain("batman");
    expect(result.isError).toBeUndefined();
    expect(launched(0)).toBe("edits");
  });

  it("a preset child whose preset sets none, under night work -> a plain grandchild: still the night's work", async () => {
    repoHas([LEAN]);
    await addFleet("claude", night("work"));
    await spawn({ preset: "Lean" }, "fleet");
    expect(vi.mocked(addTerminal).mock.calls[0][1].permission).toBe("work");
    await plain("child1");
    expect(launched(1)).toBe("work");
  });

  it("a child preset that sets a permission still wins over what it inherits, a parent's preset permission included", async () => {
    repoHas([EDITOR, REVIEWER]);
    nodesStore.setState({ nodes: {} });
    scene = [];
    await addAgent("batman", { presetId: EDITOR.id });
    await spawn({ preset: "Frontend reviewer" });
    expect(vi.mocked(addTerminal).mock.calls[0][1]).not.toHaveProperty("permission");
    expect(buildSpawnSpec(vi.mocked(addTerminal).mock.calls[0][1], "new", REVIEWER).claude?.permission).toBe("work");
  });

  it("a parent's own permission still wins over its preset's, as its launch reads it", async () => {
    repoHas([EDITOR]);
    nodesStore.setState({ nodes: {} });
    scene = [];
    await addAgent("batman", { presetId: EDITOR.id, permission: "ask" });
    await plain("batman");
    expect(launched(0)).toBe("ask");
  });

  it("a parent whose preset is gone passes on its raw field only: none here, its own where it holds one", async () => {
    repoHas([LEAN]);
    nodesStore.setState({ nodes: {} });
    scene = [];
    await addAgent("batman", { presetId: "deleted-long-ago" });
    await addAgent("robin", { presetId: "deleted-long-ago", permission: "work" });
    const none = await plain("batman");
    expect(none.isError).toBeUndefined();
    expect(vi.mocked(addTerminal).mock.calls[0][1]).not.toHaveProperty("permission");
    await plain("robin");
    expect(launched(1)).toBe("work");
  });

  it("a parent whose presets cannot be read passes on its raw field only, and the call still goes through", async () => {
    nodesStore.setState({ nodes: {} });
    scene = [];
    await addAgent("batman", { presetId: "any" });
    // Its project is unknown: the presets cannot be read, the parent's preset neither found nor known to be gone.
    workspacesStore.setState({ projectId: null, workspaces: [] });
    const result = await plain("batman");
    expect(result.isError).toBeUndefined();
    expect(vi.mocked(addTerminal).mock.calls[0][1]).not.toHaveProperty("permission");
  });
});

describe("the launch of a sub-agent opened with a preset", () => {
  it("reads the preset's kit and its model, and no pick of the spawner's", async () => {
    repoHas([FRONTEND]);
    await spawn({ preset: "Frontend", level: "low" });
    const spec = buildSpawnSpec(opened(), "new", FRONTEND);
    expect(spec.claude?.preset).toMatchObject({ skills: FRONTEND.skills, mcpServers: FRONTEND.mcpServers });
    expect(spec.claude?.model).toBe("opus");
    expect(spec.claude?.extras).toBeUndefined();
    expect(spec.claude?.extensions).toBeUndefined();
  });

  it("takes the model the router chose for a preset left to it", async () => {
    modelRouterStore.setState({ on: true, levels: {} });
    repoHas([LEAN]);
    await spawn({ preset: "Lean", level: "low" });
    const spec = buildSpawnSpec(opened(), "new", LEAN);
    expect(spec.claude?.preset).toBeDefined();
    // A chat: the router's model is its chat's.
    expect(opened().engine?.model ?? spec.claude?.model).toBe("claude-haiku-5-5");
    expect(spec.claude?.extras).toBeUndefined();
  });

  it("is not given the preset it names when the launch read another (a preset deleted or replaced meanwhile)", async () => {
    repoHas([FRONTEND]);
    await spawn({ preset: "Frontend" });
    expect(buildSpawnSpec(opened(), "new", LEAN).claude?.preset).toBeUndefined();
  });
});

describe("a preset's model and the model router", () => {
  const LEVEL = { level: "high" };

  it("a preset that names a model wins over the router and over the level given, and the answer says so", async () => {
    modelRouterStore.setState({ on: true, levels: {} });
    repoHas([FRONTEND]);
    const result = await spawn({ preset: "Frontend", ...LEVEL });
    expect(result.isError).toBeUndefined();
    // payload.model stays unset: the launch reads the preset's own (`effectiveLaunch`), the terminal's over it.
    expect(opened().model).toBeUndefined();
    const text = result.content[0].text;
    expect(text).toContain("on opus (the preset Frontend's model");
    expect(text).toContain("the preset Frontend's model, which wins over the model router");
    expect(text).toContain("The preset names its model, so your level (high) chose nothing");
  });

  it("it wins over a model named by hand too, with the router off", async () => {
    repoHas([FRONTEND]);
    const result = await spawn({ preset: "Frontend", model: "haiku" });
    expect(result.isError).toBeUndefined();
    expect(opened().model).toBeUndefined();
    expect(result.content[0].text).toContain("the model you named (haiku) chose nothing");
  });

  it("a preset left to the router takes the level the parent gives, as before presets", async () => {
    modelRouterStore.setState({ on: true, levels: {} });
    repoHas([LEAN]);
    const result = await spawn({ preset: "Lean", level: "low" });
    expect(result.isError).toBeUndefined();
    expect(opened().engine?.model ?? opened().model).toBe("claude-haiku-5-5");
    expect(opened().presetId).toBe(LEAN.id);
    expect(result.content[0].text).toContain("the model router's low level");
    expect(result.content[0].text).toContain("It starts from the preset Lean.");
  });

  it("a preset left to the router and a call with no level take the router's medium, as before", async () => {
    modelRouterStore.setState({ on: true, levels: {} });
    repoHas([LEAN]);
    const result = await spawn({ preset: "Lean" });
    expect(result.isError).toBeUndefined();
    expect(opened().engine?.model ?? opened().model).toBe("claude-sonnet-5-6");
  });
});

describe("a manager keeps its own setup", () => {
  it("refuses a preset for role manager and opens nothing", async () => {
    repoHas([FRONTEND], FRONTEND);
    const result = await spawn({ role: "manager", preset: "Frontend" });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("a manager keeps its own setup and takes no preset");
    expect(addTerminal).not.toHaveBeenCalled();
  });

  it("is never given the Sub-agent default: the three lists are required of it as today", async () => {
    repoHas([FRONTEND], FRONTEND);
    const result = await spawn({ role: "manager" });
    expect(result.isError).toBe(true);
    expect(result.content[0].text).toContain("skills, mcp_servers and plugins are required.");
    expect(addTerminal).not.toHaveBeenCalled();
  });

  it("opens with the lists, no preset on its payload, and its brief tells it its own sub-agents may take presets", async () => {
    repoHas([FRONTEND], FRONTEND);
    // A manager sub-agent of an agent is a chat: its brief is its first message.
    const { sendChatLine } = await import("@/engine/chatSession");
    const result = await spawn({ role: "manager", ...NONE });
    expect(result.isError).toBeUndefined();
    expect(opened().presetId).toBeUndefined();
    expect(opened().coordinator).toBe(true);
    expect(opened().extras).toEqual({ skills: [], mcpServers: [], plugins: [] });
    await vi.waitFor(() => expect(sendChatLine).toHaveBeenCalled());
    const brief = vi.mocked(sendChatLine).mock.calls[0][1];
    expect(brief).toContain("a preset from spawn_agent's description or, when none fits, skills, mcp_servers and plugins");
  });

  it("keeps its brief as before in a repo with no presets", async () => {
    const { sendChatLine } = await import("@/engine/chatSession");
    await spawn({ role: "manager", ...NONE });
    await vi.waitFor(() => expect(sendChatLine).toHaveBeenCalled());
    const brief = vi.mocked(sendChatLine).mock.calls[0][1];
    expect(brief).toContain("and skills, mcp_servers and plugins: only what that card's work needs, [] for a kind it needs none of; installed_extras lists the names), as many at once");
    expect(brief).not.toContain("preset");
  });
});

describe("a Codex spawner", () => {
  it("is refused a preset (Claude's only) and told to use the lists, and is never given the Sub-agent default", async () => {
    repoHas([FRONTEND], FRONTEND);
    nodesStore.setState({ nodes: {} });
    scene = [];
    await addAgent("batman", { agent: "codex" });
    const named = await spawn({ preset: "Frontend" });
    expect(named.isError).toBe(true);
    expect(named.content[0].text).toContain("presets are for Claude sub-agents");
    const bare = await spawn({});
    expect(bare.isError).toBe(true);
    expect(bare.content[0].text).toContain("skills, mcp_servers and plugins are required.");
    expect(addTerminal).not.toHaveBeenCalled();
  });

  it("lists the tools as before, whatever its repo has", async () => {
    repoHas([FRONTEND], FRONTEND);
    nodesStore.setState({ nodes: {} });
    scene = [];
    await addAgent("batman", { agent: "codex" });
    const tool = await spawnTool();
    expect(tool.description).not.toContain("preset");
    expect(tool.inputSchema.properties).not.toHaveProperty("preset");
    expect(tool.inputSchema.required).toEqual(["task", "skills", "mcp_servers", "plugins"]);
  });
});

describe("a preset's line in spawn_agent's description", () => {
  it("says what it is for by its description when it has one, the instructions' first line unused", () => {
    const line = presetLine(preset("Frontend", { model: "opus", description: "Reviews pages at three sizes", instructions: "Shoot each page.\nThen report." }), false);
    expect(line).toBe("- Frontend (opus; no skills, plugins or MCP servers): Reviews pages at three sizes");
  });

  it("falls back to the first line of the instructions that says something, as before descriptions", () => {
    expect(presetLine(preset("Frontend", { instructions: "\n\n# Shoot each page\nThen report." }), false)).toBe("- Frontend (router; no skills, plugins or MCP servers): Shoot each page");
    for (const description of [undefined, "", "  \n "]) {
      expect(presetLine(preset("Frontend", { description, instructions: "1. Shoot each page" }), false)).toBe("- Frontend (router; no skills, plugins or MCP servers): Shoot each page");
    }
  });

  it("ends at the kit when there is neither a description nor instructions", () => {
    expect(presetLine(preset("Lean"), true)).toBe("- Lean [Sub-agent default] (router; no skills, plugins or MCP servers)");
  });

  it("puts the description on one line and cuts it at a hundred characters", () => {
    const odd = presetLine(preset("Odd", { description: "Reviews\n the\u0007   page" }), false);
    expect(odd.endsWith(": Reviews the page")).toBe(true);
    expect(odd.split("\n")).toHaveLength(1);
    const long = presetLine(preset("Long", { description: "x".repeat(150) }), false);
    const text = long.slice(long.indexOf("): ") + 3);
    expect(text).toHaveLength(100);
    expect(text.endsWith("…")).toBe(true);
  });

  it("marks the Sub-agent default and keeps the kit counts beside a description", () => {
    const line = presetLine(preset("Frontend", { model: "opus", skills: ["a", "b"], mcpServers: ["m"], description: "Reviews" }), true);
    expect(line).toBe("- Frontend [Sub-agent default] (opus; skills 2, MCP servers 1): Reviews");
  });
});

describe("spawn_agent's description", () => {
  it("is today's, word for word, in a repo with no presets: no preset argument, the three lists required", async () => {
    const tool = await spawnTool();
    expect(tool.description).not.toMatch(/preset/i);
    expect(tool.description).toContain(
      "skills, mcp_servers and plugins are all required: choose each for this sub-agent's task, only what the task needs, among what installed_extras lists for its CLI in your folder, and give [] for a kind it needs none of; a call that leaves one out is refused, and none is left to the CLI's defaults. Call installed_extras before your first spawn_agent to see the names. A plugin's own skills and MCP servers come with it; the dummyplane server is always kept.",
    );
    expect(tool.description.endsWith("the dummyplane server is always kept.")).toBe(true);
    // Where the user steers routing in words: the memory, read before a level or a model is chosen.
    expect(tool.description).toContain("Before you choose its level or its model, read the project's memory (the memory tool)");
    expect(tool.inputSchema.properties).not.toHaveProperty("preset");
    expect(tool.inputSchema.required).toEqual(["task", "skills", "mcp_servers", "plugins"]);
    expect(tool.inputSchema.properties.skills.description.startsWith("Required: the skills the sub-agent gets")).toBe(true);
    const extras = (await toolList()).find((t) => t.name === "installed_extras")!;
    expect(extras.description).toContain("Call it before your first spawn_agent, and pick for each sub-agent only what its task needs.");
    expect(extras.description).not.toMatch(/preset/i);
  });

  it("is the same once the repo's presets are unread or empty", async () => {
    repoHas([]);
    expect((await spawnTool()).description).not.toMatch(/preset/i);
    agentPresetsStore.setState({ byProject: {}, status: { p1: "error" } });
    expect((await spawnTool()).description).not.toMatch(/preset/i);
  });

  it("lists the repo's presets, one line each, the Sub-agent default marked, with the model or the router", async () => {
    repoHas([FRONTEND, LEAN], LEAN);
    const tool = await spawnTool();
    expect(tool.description).toContain("This repo has agent presets");
    expect(tool.description).toContain("- Frontend (opus; skills 2, MCP servers 1): Shoot the page at three sizes.");
    expect(tool.description).toContain("- Lean [Sub-agent default] (router; no skills, plugins or MCP servers)");
    expect(tool.description).toContain("Give neither a preset nor the lists, and the sub-agent gets the Sub-agent default, Lean.");
    expect(tool.description).toContain('role "manager" takes no preset');
    expect(tool.inputSchema.properties).toHaveProperty("preset");
    expect(tool.inputSchema.properties.preset.description).toContain('Not with role "manager".');
  });

  it("says what a preset is for by its description when it has one, else by its instructions' first line", async () => {
    repoHas([
      preset("Described", { model: "opus", description: "Reviews pages at three sizes", instructions: "# Something else\nBe brief." }),
      preset("Plain", { instructions: "- Shoot each page\nThen report." }),
      preset("Bare"),
    ]);
    const { description } = await spawnTool();
    expect(description).toContain("- Described (opus; no skills, plugins or MCP servers): Reviews pages at three sizes");
    expect(description).not.toContain("Something else");
    expect(description).toContain("- Plain (router; no skills, plugins or MCP servers): Shoot each page");
    // Neither a description nor instructions: the line ends at its kit, with no colon after it.
    expect(description.split("\n").filter((line) => line.startsWith("- Bare"))).toEqual(["- Bare (router; no skills, plugins or MCP servers)"]);
  });

  it("says a preset is the shortcut and installed_extras is for the lists, only in a repo with presets", async () => {
    repoHas([FRONTEND]);
    const tool = await spawnTool();
    expect(tool.description).toContain("Without a preset, skills, mcp_servers and plugins are all required");
    expect(tool.description).toContain("Call installed_extras only when you pick the lists yourself");
    expect(tool.description).toContain("you need not call installed_extras: the sub-agent loads only that kit");
    expect(tool.description).not.toContain("Call installed_extras before your first spawn_agent to see the names.");
    expect(tool.description).toContain("Give neither a preset nor the lists, and the call is refused.");
    const extras = (await toolList()).find((t) => t.name === "installed_extras")!;
    expect(extras.description).toContain("with spawn_agent's preset you need none of this, the preset is the kit");
    expect(extras.description).not.toContain("Call it before your first spawn_agent");
  });

  it("asks the schema for the task alone, the lists described as required unless a preset gives the kit", async () => {
    repoHas([FRONTEND]);
    const tool = await spawnTool();
    expect(tool.inputSchema.required).toEqual(["task"]);
    expect(tool.inputSchema.properties.skills.description).toContain("Required unless you give preset or the repo has a Sub-agent default; never together with preset.");
    expect(tool.inputSchema.properties.skills.description).not.toContain("A call without it is refused");
  });

  it("is a Fleet's too, with no role to refuse, and it opens its sub-agents with a preset", async () => {
    repoHas([FRONTEND], FRONTEND);
    await addFleet();
    const tool = await spawnTool("fleet");
    expect(tool.description).toContain("- Frontend [Sub-agent default] (opus;");
    expect(tool.description).not.toContain('role "manager"');
    expect(tool.inputSchema.properties.preset.description).not.toContain("manager");
    expect(tool.inputSchema.required).toEqual(["task"]);
  });

  it("cuts a long preset list and puts a name or an instruction on one line", async () => {
    const many = Array.from({ length: 30 }, (_, i) => preset(`Preset ${i + 1}`));
    repoHas([preset("Odd\nname", { instructions: "\n\n  first   line\u0007 of it \nsecond" }), ...many]);
    const { description } = await spawnTool();
    expect(description).toContain("- Odd name (router; no skills, plugins or MCP servers): first line of it");
    expect(description).not.toContain("second");
    expect(description).toContain("- … and 6 more");
  });

  it("is read for the caller's own repo: another project's presets are not listed", async () => {
    repoHas([LEAN]);
    agentPresetsStore.setState({ byProject: { ...agentPresetsStore.getState().byProject, p2: { presets: [FRONTEND], defaultId: null, subagentDefaultId: null } }, status: { p1: "ready", p2: "ready" } });
    const { description } = await spawnTool();
    expect(description).toContain("- Lean (");
    expect(description).not.toContain("Frontend");
  });
});
