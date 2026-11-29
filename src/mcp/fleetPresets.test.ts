// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { agentPresetsStore, type AgentPreset } from "@/agentPresets";
import { modelRouterStore } from "@/app/modelRouterSetting";
import { missionOf } from "@/mission/store";
import { fleetSession } from "@/nodes/terminal/launch";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { answer } from "./router";

/**
 * A Fleet's plan names an agent preset per sub-task (docs/design/fleets.md, "How it applies"): the tools' schemas,
 * what propose_plan and add_tasks store and refuse, and what mission and queue read back. Called as an agent calls
 * them, with the English names (`./router`).
 */

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/mission/launch", () => ({ endMission: vi.fn(), mergeMission: vi.fn(), reassignTask: vi.fn(), deliveryPending: vi.fn(() => false) }));
vi.mock("@/mission/events", () => ({ notify: vi.fn() }));
vi.mock("@/agents/broadcast", () => ({ pauseAgents: vi.fn(() => Promise.resolve(1)) }));
vi.mock("@/agents/remoteControl", () => ({ setRemoteControl: vi.fn() }));
vi.mock("@/nodes/terminal/registry", () => ({ terminalText: vi.fn(() => ""), quietFor: vi.fn(() => 0), typedAgo: vi.fn(() => Infinity), freshText: vi.fn(() => ""), relaunchTerminal: vi.fn(() => Promise.resolve()) }));
vi.mock("@/mission/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/mission/store")>()),
  canvasKnown: vi.fn(() => true),
  linkedTeamAgents: vi.fn(() => [{ nodeId: "batman", name: "Batman" }]),
  linkedGroups: vi.fn(() => []),
}));

const preset = (name: string, extra: Partial<AgentPreset> = {}): AgentPreset => ({
  id: `id-${name.toLowerCase()}`,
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
const FRONTEND = preset("Frontend");
const REVIEWER = preset("Reviewer", { model: "claude-opus-5-5" });

const repoHas = (presets: AgentPreset[]) => agentPresetsStore.setState({ byProject: { p1: { presets, defaultId: null, subagentDefaultId: null } }, status: { p1: "ready" }, deleted: {}, version: 0 });
const call = (name: string, args: Record<string, unknown> = {}, nodeId = "chef") => answer({ callId: 1, nodeId, method: "tools/call", params: { name, arguments: args } }) as Promise<{ content: { text: string }[]; isError?: boolean }>;
const textOf = (result: { content: { text: string }[] }) => result.content[0].text;
const missionNow = () => missionOf(nodesStore.getState().nodes.chef)!;
const sub = (title: string, extra: Record<string, unknown> = {}) => ({ title, brief: "Do it", agent: "new", budget_min: 20, ...extra });
const plan = (...subtasks: object[]) => ({ name: "Auth", task: "Add the login", subtasks });
const task = (title: string, extra: Record<string, unknown> = {}) => ({ title, brief: "Do it", budget_min: 10, ...extra });

async function addFleet(agent: "claude" | "codex" = "claude") {
  nodesStore.setState({ nodes: {} });
  await nodesStore.getState().create("chef", { workspaceId: "w1", kind: "fleet", payload: { name: "Chef", session: fleetSession("Chef", { cwd: "C:/code", shell: "default" }, agent) } });
  await nodesStore.getState().create("batman", { workspaceId: "w1", kind: "terminal", payload: { title: "Batman", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "" } });
  terminalStatusStore.getState().set("chef", { state: "running" });
}

beforeEach(async () => {
  modelRouterStore.setState({ on: false, levels: {} });
  mockIPC(() => undefined);
  workspacesStore.setState({ activeId: "w1", projectId: "p1", workspaces: [{ id: "w1", projectId: "p1", name: "A", position: 0, pantheon: null, kind: "canvas", folder: null }] });
  repoHas([FRONTEND, REVIEWER]);
  await addFleet();
});

describe("the Fleet's tools", () => {
  type Schema = { type: string; description?: string };
  type Tool = { name: string; description: string; inputSchema: { properties: Record<string, { items?: { properties: Record<string, Schema> } }> } };
  const tools = async () => ((await answer({ callId: 1, nodeId: "chef", method: "tools/list", params: {} })) as { tools: Tool[] }).tools;

  it("take a preset on each sub-task of propose_plan and each task of add_tasks, and say what it is", async () => {
    const list = await tools();
    const planPreset = list.find((tool) => tool.name === "propose_plan")!.inputSchema.properties.subtasks.items!.properties.preset;
    const taskPreset = list.find((tool) => tool.name === "add_tasks")!.inputSchema.properties.tasks.items!.properties.preset;
    expect(planPreset.type).toBe("string");
    expect(planPreset.description).toContain("With agent \"new\" only");
    expect(planPreset.description).toContain("an unknown name is refused with the repo's presets");
    expect(taskPreset.type).toBe("string");
    expect(taskPreset.description).toContain("the name of the preset its new agent starts from");
    // It is optional: the required lists did not move.
    const proposed = list.find((tool) => tool.name === "propose_plan")!.inputSchema as unknown as { properties: { subtasks: { items: { required: string[] } } } };
    expect(proposed.properties.subtasks.items.required).toEqual(["title", "brief", "agent", "budget_min"]);
    expect(list.find((tool) => tool.name === "propose_plan")!.description).toContain("may name the preset that fits its work (preset)");
    expect(list.find((tool) => tool.name === "add_tasks")!.description).toContain("may name the preset that fits its work (preset)");
  });
});

describe("propose_plan", () => {
  it("stores the preset a new agent's sub-task names, whatever the case of its name", async () => {
    const result = await call("propose_plan", plan(sub("Login", { preset: "frontend" }), sub("API")));
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toContain("Plan proposed: 2 sub-tasks.");
    expect(missionNow().plan).toEqual([expect.objectContaining({ title: "Login", preset: { id: FRONTEND.id, name: "Frontend" } }), expect.not.objectContaining({ preset: expect.anything() })]);
  });

  it("refuses a name the repo lacks, listing its presets, and plans nothing", async () => {
    const result = await call("propose_plan", plan(sub("Login", { preset: "Backend" })));
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('Task 1: this repo has no agent preset named "Backend". Its presets: Frontend, Reviewer. Name one of them, or leave preset out.');
    expect(missionNow().plan).toBeUndefined();
  });

  it("refuses any name in a repo with no presets, and says it has none", async () => {
    repoHas([]);
    const result = await call("propose_plan", plan(sub("Login", { preset: "Frontend" })));
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("this repo has no agent presets");
  });

  it("refuses a preset on a linked agent's sub-task: it keeps its own setup", async () => {
    const result = await call("propose_plan", plan(sub("Login", { agent: "batman", preset: "Frontend" })));
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('Sub-task 1: preset only goes with agent "new": a linked agent keeps its own setup.');
  });

  it("refuses a preset that is not a name", async () => {
    const result = await call("propose_plan", plan(sub("Login", { preset: 3 })));
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("preset is the name of one of this repo's agent presets");
  });

  it("takes an empty preset, or none, for none", async () => {
    expect((await call("propose_plan", plan(sub("Login", { preset: "" }), sub("API", { preset: null })))).isError).toBeUndefined();
    expect(missionNow().plan?.some((s) => s.preset)).toBe(false);
  });

  it("refuses a preset on a team that runs Codex, saying so", async () => {
    await addFleet("codex");
    const result = await call("propose_plan", plan(sub("Login", { preset: "Frontend" })));
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe("Task 1: agent presets are for Claude agents, and this mission's team runs Codex: leave preset out.");
  });

  it("says the presets could not be read, rather than that the repo has none", async () => {
    mockIPC(() => {
      throw new Error("no database");
    });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    agentPresetsStore.setState({ byProject: {}, status: { p1: "error" }, deleted: {}, version: 0 });
    const result = await call("propose_plan", plan(sub("Login", { preset: "Frontend" })));
    expect(result.isError).toBe(true);
    expect(textOf(result)).toContain("this repo's agent presets could not be read");
  });
});

describe("add_tasks", () => {
  it("queues a task with the preset it names, and one without none", async () => {
    const result = await call("add_tasks", { tasks: [task("Docs", { preset: " Reviewer " }), task("Tests")] });
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toBe("2 tasks added. Waiting: 2.");
    expect(missionNow().queue).toEqual([expect.objectContaining({ title: "Docs", preset: { id: REVIEWER.id, name: "Reviewer" } }), expect.not.objectContaining({ preset: expect.anything() })]);
  });

  it("refuses an unknown name and a Codex team, queuing none of the call's tasks", async () => {
    const unknown = await call("add_tasks", { tasks: [task("Tests"), task("Docs", { preset: "Backend" })] });
    expect(unknown.isError).toBe(true);
    expect(textOf(unknown)).toContain('Task 2: this repo has no agent preset named "Backend". Its presets: Frontend, Reviewer.');
    expect(missionNow().queue).toBeUndefined();
    await addFleet("codex");
    const codex = await call("add_tasks", { tasks: [task("Docs", { preset: "Frontend" })] });
    expect(codex.isError).toBe(true);
    expect(textOf(codex)).toContain("this mission's team runs Codex");
  });

  it("is not told of presets when no task names one: they are not even read", async () => {
    agentPresetsStore.setState({ byProject: {}, status: {}, deleted: {}, version: 0 });
    expect((await call("add_tasks", { tasks: [task("Docs")] })).isError).toBeUndefined();
    expect(agentPresetsStore.getState().status).toEqual({});
  });
});

describe("what mission and queue read back", () => {
  type Entry = { title: string; preset?: string; model?: string | null };
  const planned = async () => (JSON.parse(textOf(await call("mission"))) as { plan: Entry[] }).plan;
  const waiting = async () => (JSON.parse(textOf(await call("queue"))) as { waiting: Entry[] }).waiting;

  it("name the preset of each task that has one, and leave the key out of the others", async () => {
    await call("propose_plan", plan(sub("Login", { preset: "Frontend" }), sub("API")));
    await call("add_tasks", { tasks: [task("Docs", { preset: "Reviewer" }), task("Tests")] });
    const entries = await planned();
    expect(entries.find((s) => s.title === "Login")?.preset).toBe("Frontend");
    expect(entries.find((s) => s.title === "API")).not.toHaveProperty("preset");
    const queue = await waiting();
    expect(queue.find((s) => s.title === "Docs")?.preset).toBe("Reviewer");
    expect(queue.find((s) => s.title === "Tests")).not.toHaveProperty("preset");
  });

  it("follow a rename of the preset, and mark one deleted since the plan", async () => {
    await call("propose_plan", plan(sub("Login", { preset: "Frontend" })));
    await call("add_tasks", { tasks: [task("Docs", { preset: "Reviewer" })] });
    repoHas([{ ...FRONTEND, name: "Frontend v2" }]);
    expect((await planned())[0].preset).toBe("Frontend v2");
    expect((await waiting())[0].preset).toBe("Reviewer (deleted: its agent starts without it)");
  });

  it("give the model the preset sets, over the level's, before the agent exists", async () => {
    modelRouterStore.setState({ on: true, levels: {} });
    await call("propose_plan", plan(sub("Login", { level: "low", preset: "Reviewer" }), sub("API", { level: "low", preset: "Frontend" })));
    // Opus from the preset; Haiku from the level, as the preset sets none.
    expect((await planned()).map((s) => s.model)).toEqual(["Opus 5.5", "Haiku 5.5"]);
  });
});
