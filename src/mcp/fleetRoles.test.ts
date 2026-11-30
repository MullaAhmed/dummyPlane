// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { agentPresetsStore, type AgentPreset } from "@/agentPresets";
import { modelRouterStore } from "@/app/modelRouterSetting";
import { fleetTypesStore } from "@/fleetTypes/store";
import { GENERIC_SWITCHES, type FleetRole, type FleetType } from "@/fleetTypes/types";
import { NEW_MISSION } from "@/mission/mission";
import { missionOf, setMission } from "@/mission/store";
import { fleetSession } from "@/nodes/terminal/launch";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { answer } from "./router";

/**
 * A Fleet's plan names a role of its fleet type's roster (docs/design/fleets.md, "How it applies"): the tools' schemas,
 * what propose_plan and add_tasks store and refuse, the Max active agents a typed fleet's first plan takes, and what
 * mission and queue read back. Called as an agent calls them, with the English names (`./router`).
 */

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/mission/launch", () => ({ endMission: vi.fn(), mergeMission: vi.fn(), reassignTask: vi.fn(), deliveryPending: vi.fn(() => false), launchMission: vi.fn() }));
vi.mock("@/mission/events", () => ({ notify: vi.fn() }));
vi.mock("@/agents/broadcast", () => ({ pauseAgents: vi.fn(() => Promise.resolve(1)) }));
vi.mock("@/agents/remoteControl", () => ({ setRemoteControl: vi.fn() }));
vi.mock("@/ipc/fleetScratch", () => ({ fleetScratchFolder: vi.fn() }));
vi.mock("@/fleetTypes/ipc", () => ({ readSavedFleetTypes: vi.fn(() => Promise.resolve({ types: [] })), saveFleetTypes: vi.fn() }));
vi.mock("@/nodes/terminal/registry", () => ({ terminalText: vi.fn(() => ""), quietFor: vi.fn(() => 0), typedAgo: vi.fn(() => Infinity), freshText: vi.fn(() => ""), relaunchTerminal: vi.fn(() => Promise.resolve()) }));
vi.mock("@/mission/store", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/mission/store")>()),
  canvasKnown: vi.fn(() => true),
  linkedTeamAgents: vi.fn(() => [{ nodeId: "batman", name: "Batman" }]),
  linkedGroups: vi.fn(() => []),
}));

const preset = (name: string): AgentPreset => ({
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
});
const AUDITOR_KIT = preset("Auditor kit");
const FRONTEND = preset("Frontend");

const role = (name: string, extra: Partial<FleetRole> = {}): FleetRole => ({ name, description: `${name} does its part.`, presetId: null, level: null, maxAtOnce: null, isolation: "own", ...extra });
const AUDIT: FleetType = {
  id: "t-audit",
  name: "Design audit",
  description: "Audit a UI.",
  playbook: "",
  roles: [role("Auditor", { presetId: AUDITOR_KIT.id, level: "eleve", maxAtOnce: 2, isolation: "shared" }), role("Journey", { maxAtOnce: 3 }), role("Scribe", { level: "faible" })],
  phases: [],
  switches: { ...GENERIC_SWITCHES },
  maxActive: 6,
  reportsFolder: "",
  scratchFolder: "",
  templateId: null,
};
const planned = { name: "Auditor", maxAtOnce: 2, shared: true as const };

const repoHas = (presets: AgentPreset[]) => agentPresetsStore.setState({ byProject: { p1: { presets, defaultId: null, subagentDefaultId: null } }, status: { p1: "ready" }, deleted: {}, version: 0 });
const storeHas = (...types: FleetType[]) => fleetTypesStore.setState({ byProject: { p1: { types } }, status: { p1: "ready" } });
const call = (name: string, args: Record<string, unknown> = {}, nodeId = "chef") => answer({ callId: 1, nodeId, method: "tools/call", params: { name, arguments: args } }) as Promise<{ content: { text: string }[]; isError?: boolean }>;
const textOf = (result: { content: { text: string }[] }) => result.content[0].text;
const missionNow = () => missionOf(nodesStore.getState().nodes.chef)!;
const sub = (title: string, extra: Record<string, unknown> = {}) => ({ title, brief: "Do it", agent: "new", budget_min: 20, ...extra });
const plan = (...subtasks: object[]) => ({ name: "Audit", task: "Audit the app", subtasks });
const task = (title: string, extra: Record<string, unknown> = {}) => ({ title, brief: "Do it", budget_min: 10, ...extra });

async function addFleet(options: { typeId?: string; agent?: "claude" | "codex" } = {}) {
  nodesStore.setState({ nodes: {} });
  await nodesStore.getState().create("chef", {
    workspaceId: "w1",
    kind: "fleet",
    payload: { name: "Chef", session: fleetSession("Chef", { cwd: "C:/code", shell: "default" }, options.agent ?? "claude"), ...(options.typeId ? { fleetTypeId: options.typeId } : {}) },
  });
  await nodesStore.getState().create("batman", { workspaceId: "w1", kind: "terminal", payload: { title: "Batman", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "" } });
  terminalStatusStore.getState().set("chef", { state: "running" });
}

beforeEach(async () => {
  modelRouterStore.setState({ on: false, levels: {} });
  mockIPC(() => undefined);
  workspacesStore.setState({ activeId: "w1", projectId: "p1", workspaces: [{ id: "w1", projectId: "p1", name: "A", position: 0, pantheon: null, kind: "canvas", folder: null }] });
  repoHas([AUDITOR_KIT, FRONTEND]);
  storeHas(AUDIT);
  await addFleet({ typeId: AUDIT.id });
});

describe("the Fleet's tools", () => {
  type Schema = { type: string; description?: string };
  type Tool = { name: string; description: string; inputSchema: { properties: Record<string, { items?: { properties: Record<string, Schema>; required: string[] } }> } };
  const tools = async () => ((await answer({ callId: 1, nodeId: "chef", method: "tools/list", params: {} })) as { tools: Tool[] }).tools;

  it("take a role on each sub-task of propose_plan and each task of add_tasks, and say what it is", async () => {
    const list = await tools();
    const planRole = list.find((tool) => tool.name === "propose_plan")!.inputSchema.properties.subtasks.items!.properties.role;
    const taskRole = list.find((tool) => tool.name === "add_tasks")!.inputSchema.properties.tasks.items!.properties.role;
    expect(planRole.type).toBe("string");
    expect(planRole.description).toContain("on a fleet with a type");
    expect(planRole.description).toContain("The role brings its preset");
    expect(planRole.description).toContain("null takes it away, with the preset it brought");
    expect(taskRole.type).toBe("string");
    expect(taskRole.description).toContain("a task whose role is at its cap waits in the queue");
    // Optional: the required lists did not move.
    expect(list.find((tool) => tool.name === "propose_plan")!.inputSchema.properties.subtasks.items!.required).toEqual(["title", "brief", "agent", "budget_min"]);
    expect(list.find((tool) => tool.name === "add_tasks")!.inputSchema.properties.tasks.items!.required).toEqual(["title", "brief", "budget_min"]);
  });
});

describe("propose_plan", () => {
  it("stores the role a new agent's sub-task names, with its preset and its level, whatever the case of its name", async () => {
    const result = await call("propose_plan", plan(sub("Login", { role: " auditor " }), sub("API")));
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toContain("Plan proposed: 2 sub-tasks.");
    expect(missionNow().plan).toEqual([
      expect.objectContaining({ title: "Login", role: planned, preset: { id: AUDITOR_KIT.id, name: "Auditor kit" }, level: "eleve" }),
      expect.not.objectContaining({ role: expect.anything() }),
    ]);
  });

  it("lets the level the plan gives win over the role's, and needs none from the router when the role has one", async () => {
    modelRouterStore.setState({ on: true, levels: {} });
    const result = await call("propose_plan", plan(sub("Login", { role: "Auditor" }), sub("Notes", { role: "Scribe", level: "extreme" }), sub("Walk", { role: "Scribe" })));
    expect(result.isError).toBeUndefined();
    expect(missionNow().plan?.map((s) => s.level)).toEqual(["eleve", "extreme", "faible"]);
    // A role with no level needs one from the plan, as any sub-task does.
    const refused = await call("propose_plan", plan(sub("Walk", { role: "Journey" })));
    expect(refused.isError).toBe(true);
    expect(textOf(refused)).toContain("a level");
  });

  it("refuses a role the roster lacks, listing its roles, and plans nothing", async () => {
    const result = await call("propose_plan", plan(sub("Login", { role: "Ghost" })));
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe('Task 1: this fleet type\'s roster has no role "Ghost". Its roles: Auditor, Journey, Scribe. Name one of them, or leave role out.');
    expect(missionNow().plan).toBeUndefined();
  });

  it("refuses a role beside a preset that is not its own, and one on a linked agent's sub-task", async () => {
    const preset = await call("propose_plan", plan(sub("Login", { role: "Auditor", preset: "Frontend" })));
    expect(preset.isError).toBe(true);
    expect(textOf(preset)).toBe('Task 1: role "Auditor" brings the preset "Auditor kit", not "Frontend": leave preset out (the role brings its own), or name a role that brings "Frontend".');
    const linked = await call("propose_plan", plan(sub("Login", { agent: "batman", role: "Auditor" })));
    expect(linked.isError).toBe(true);
    expect(textOf(linked)).toBe('Sub-task 1: role only goes with agent "new": a linked agent keeps its own setup.');
    expect(missionNow().plan).toBeUndefined();
  });

  it("accepts the preset the role brings, named beside it", async () => {
    const result = await call("propose_plan", plan(sub("Login", { role: "Auditor", preset: "Auditor kit" })));
    expect(result.isError).toBeUndefined();
    expect(missionNow().plan?.[0]).toMatchObject({ role: planned, preset: { id: AUDITOR_KIT.id } });
  });

  it("refuses a role that is no name, and takes an empty one for none", async () => {
    const shape = await call("propose_plan", plan(sub("Login", { role: 3 })));
    expect(shape.isError).toBe(true);
    expect(textOf(shape)).toContain("role is the name of one of the roles of this fleet type's roster");
    expect((await call("propose_plan", plan(sub("Login", { role: "" }), sub("API", { role: null })))).isError).toBeUndefined();
    expect(missionNow().plan?.some((s) => s.role)).toBe(false);
  });

  it("refuses a role on a Generic fleet, which has no roster, and says to name a preset", async () => {
    await addFleet();
    const result = await call("propose_plan", plan(sub("Login", { role: "Auditor" })));
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe("Task 1: this fleet has no roster, being Generic (it has no fleet type): name a preset instead, or leave role out.");
    expect(missionNow().plan).toBeUndefined();
  });

  it("says a deleted type has no roster any more, and that a type not read could not be", async () => {
    storeHas();
    expect(textOf(await call("propose_plan", plan(sub("Login", { role: "Auditor" }))))).toContain("this fleet's type was deleted, so it runs as Generic");
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    fleetTypesStore.setState({ byProject: {}, status: {} });
    const { readSavedFleetTypes } = await import("@/fleetTypes/ipc");
    vi.mocked(readSavedFleetTypes).mockRejectedValueOnce(new Error("no database"));
    expect(textOf(await call("propose_plan", plan(sub("Login", { role: "Auditor" }))))).toContain("this fleet's type could not be read");
  });

  it("leaves the preset a Generic plan names as it was, and reads no fleet type for it", async () => {
    await addFleet();
    fleetTypesStore.setState({ byProject: {}, status: {} });
    const { readSavedFleetTypes } = await import("@/fleetTypes/ipc");
    vi.mocked(readSavedFleetTypes).mockClear();
    const result = await call("propose_plan", plan(sub("Login", { preset: "Frontend" }), sub("API")));
    expect(result.isError).toBeUndefined();
    expect(missionNow().plan?.[0]).toMatchObject({ preset: { id: FRONTEND.id, name: "Frontend" } });
    expect(missionNow().plan?.[0]).not.toHaveProperty("role");
    expect(readSavedFleetTypes).not.toHaveBeenCalled();
    expect(fleetTypesStore.getState().status).toEqual({});
  });

  it("gives a role's roster nothing on a team that runs Codex, whose roles bring no preset", async () => {
    await addFleet({ typeId: AUDIT.id, agent: "codex" });
    const result = await call("propose_plan", plan(sub("Login", { role: "Auditor" })));
    expect(result.isError).toBeUndefined();
    expect(missionNow().plan?.[0]).toMatchObject({ role: planned, level: "eleve" });
    expect(missionNow().plan?.[0]).not.toHaveProperty("preset");
  });

  describe("on a mission that runs, as an amendment", () => {
    beforeEach(() => {
      nodesStore.getState().update("chef", {
        mission: { ...NEW_MISSION, state: "en_cours", maxAgents: 1, name: "Audit", members: [], plan: [{ title: "Login", brief: "b", agent: "Batman", budgetMin: 5 }], queue: [{ title: "API", brief: "Do API", budgetMin: 10, role: planned, preset: { id: AUDITOR_KIT.id, name: "Auditor kit" } }] },
      });
    });

    it("proposes a task that names a role, which the amendment stores with its kit", async () => {
      const result = await call("propose_plan", { task: "More", subtasks: [sub("Tests", { role: "Journey" })] });
      expect(result.isError).toBeUndefined();
      expect(textOf(result)).toContain("Amendment proposed");
      expect(missionNow().amendment?.tasks[0]).toMatchObject({ title: "Tests", role: { name: "Journey", maxAtOnce: 3 } });
    });

    it("takes a waiting task's role away with role null or empty, and the preset it brought: that edit names no role, so none is looked up", async () => {
      for (const given of [null, ""]) {
        nodesStore.getState().update("chef", { mission: { ...missionNow(), amendment: undefined } });
        const result = await call("propose_plan", { task: "More", subtasks: [sub("API", { role: given })] });
        expect(result.isError).toBeUndefined();
        expect(missionNow().amendment?.tasks[0]).toMatchObject({ title: "API" });
        expect(missionNow().amendment?.tasks[0]).not.toHaveProperty("role");
        expect(missionNow().amendment?.tasks[0]).not.toHaveProperty("preset");
      }
    });

    it("keeps a waiting task's role through an edit that leaves it out, and refuses a role the roster lacks", async () => {
      expect((await call("propose_plan", { task: "More", subtasks: [sub("API", { brief: "Do API v2" })] })).isError).toBeUndefined();
      expect(missionNow().amendment?.tasks[0]).toMatchObject({ title: "API", role: planned, preset: { id: AUDITOR_KIT.id } });
      const refused = await call("propose_plan", { task: "More", subtasks: [sub("API", { role: "Ghost" })] });
      expect(refused.isError).toBe(true);
      expect(textOf(refused)).toContain('no role "Ghost"');
    });
  });
});

describe("a typed fleet's first plan takes its type's Max active agents", () => {
  it("sets the mission's, which the user may change in the panel afterwards", async () => {
    expect(missionNow().maxAgents).toBe(4);
    expect((await call("propose_plan", plan(sub("Login")))).isError).toBeUndefined();
    expect(missionNow().maxAgents).toBe(6);
    expect(missionNow().state).toBe("plan");
  });

  it("is within what a mission takes", async () => {
    storeHas({ ...AUDIT, maxActive: 50 });
    await call("propose_plan", plan(sub("Login")));
    expect(missionNow().maxAgents).toBe(8);
  });

  it("leaves a change the user made after it: a second plan replacing the first keeps the user's", async () => {
    await call("propose_plan", plan(sub("Login")));
    setMission("chef", { maxAgents: 3 });
    expect((await call("propose_plan", plan(sub("Login"), sub("API")))).isError).toBeUndefined();
    expect(missionNow().maxAgents).toBe(3);
    expect(missionNow().plan).toHaveLength(2);
  });

  it("leaves a night's Max agents, which its dialog set", async () => {
    nodesStore.getState().update("chef", { mission: { ...NEW_MISSION, overnight: true, budgetMin: 600, maxAgents: 2 } });
    await call("propose_plan", plan(sub("Login")));
    expect(missionNow().maxAgents).toBe(2);
    expect(missionNow().plan).toHaveLength(1);
  });

  it("is not set by a type without one: the mission keeps its default", async () => {
    storeHas({ ...AUDIT, maxActive: null });
    await call("propose_plan", plan(sub("Login")));
    expect(missionNow().maxAgents).toBe(4);
  });

  it("is not set for a Generic fleet, nor for a deleted type: the mission keeps its Max agents", async () => {
    await addFleet();
    await call("propose_plan", plan(sub("Login")));
    expect(missionNow().maxAgents).toBe(4);
    await addFleet({ typeId: "gone" });
    await call("propose_plan", plan(sub("Login")));
    expect(missionNow().maxAgents).toBe(4);
  });

  it("is not set by a plan that is refused", async () => {
    await call("propose_plan", plan(sub("Login", { role: "Ghost" })));
    expect(missionNow().maxAgents).toBe(4);
    expect(missionNow().state).toBe("redaction");
  });
});

describe("add_tasks", () => {
  it("queues a task with the role it names, its preset and its level, and one without none", async () => {
    const result = await call("add_tasks", { tasks: [task("Docs", { role: " AUDITOR " }), task("Tests")] });
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toBe("2 tasks added. Waiting: 2.");
    expect(missionNow().queue).toEqual([
      expect.objectContaining({ title: "Docs", role: planned, level: "eleve", preset: { id: AUDITOR_KIT.id, name: "Auditor kit" } }),
      expect.not.objectContaining({ role: expect.anything() }),
    ]);
  });

  it("keeps the role's level with the router on, rather than medium, and does not count it as defaulted", async () => {
    modelRouterStore.setState({ on: true, levels: {} });
    const result = await call("add_tasks", { tasks: [task("Docs", { role: "Auditor" })] });
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toBe("1 task added. Waiting: 1.");
    expect(missionNow().queue?.[0].level).toBe("eleve");
  });

  it("keeps the level a task gives over its role's, with the router on", async () => {
    modelRouterStore.setState({ on: true, levels: {} });
    expect((await call("add_tasks", { tasks: [task("Docs", { role: "Auditor", level: "low" })] })).isError).toBeUndefined();
    expect(missionNow().queue?.[0].level).toBe("faible");
  });

  it("still gives medium, and says so, to a task with neither a level nor a role that has one", async () => {
    modelRouterStore.setState({ on: true, levels: {} });
    const result = await call("add_tasks", { tasks: [task("Docs", { role: "Journey" }), task("Tests", { role: "Auditor" }), task("Lint")] });
    expect(result.isError).toBeUndefined();
    expect(missionNow().queue?.map((q) => q.level)).toEqual(["moyen", "eleve", "moyen"]);
    // Two of the three took medium: the role's level counts as given.
    expect(textOf(result)).toContain("2");
    expect(textOf(result)).not.toBe("3 tasks added. Waiting: 3.");
  });

  it("refuses an unknown role and a Generic fleet's, queuing none of the call's tasks", async () => {
    const unknown = await call("add_tasks", { tasks: [task("Tests"), task("Docs", { role: "Ghost" })] });
    expect(unknown.isError).toBe(true);
    expect(textOf(unknown)).toContain('Task 2: this fleet type\'s roster has no role "Ghost". Its roles: Auditor, Journey, Scribe.');
    expect(missionNow().queue).toBeUndefined();
    await addFleet();
    const generic = await call("add_tasks", { tasks: [task("Docs", { role: "Auditor" })] });
    expect(generic.isError).toBe(true);
    expect(textOf(generic)).toContain("this fleet has no roster, being Generic");
  });

  it("is not told of a roster when no task names a role; its type is read once, for its phases (card 7)", async () => {
    fleetTypesStore.setState({ byProject: {}, status: {} });
    const { readSavedFleetTypes } = await import("@/fleetTypes/ipc");
    vi.mocked(readSavedFleetTypes).mockClear();
    expect((await call("add_tasks", { tasks: [task("Docs")] })).isError).toBeUndefined();
    // A typed fleet's tasks take a phase when its type has phases: the type is read for them, once, before a plan.
    expect(readSavedFleetTypes).toHaveBeenCalledTimes(1);
    expect(missionNow().queue?.map((queued) => queued.role)).toEqual([undefined]);
  });
});

describe("what mission and queue read back", () => {
  type Entry = { title: string; role?: string; preset?: string };
  const planEntries = async () => (JSON.parse(textOf(await call("mission"))) as { plan: Entry[] }).plan;
  const waiting = async () => (JSON.parse(textOf(await call("queue"))) as { waiting: Entry[] }).waiting;

  it("name the role of each task that has one, before its preset, and leave the key out of the others", async () => {
    await call("propose_plan", plan(sub("Login", { role: "Auditor" }), sub("API")));
    await call("add_tasks", { tasks: [task("Docs", { role: "Auditor" }), task("Tests", { preset: "Frontend" }), task("Lint")] });
    const entries = await planEntries();
    const login = entries.find((s) => s.title === "Login")!;
    expect(login).toMatchObject({ role: "Auditor", preset: "Auditor kit" });
    expect(Object.keys(login).indexOf("role")).toBeLessThan(Object.keys(login).indexOf("preset"));
    expect(entries.find((s) => s.title === "API")).not.toHaveProperty("role");
    const queue = await waiting();
    const docs = queue.find((s) => s.title === "Docs")!;
    expect(docs).toMatchObject({ role: "Auditor", preset: "Auditor kit" });
    expect(Object.keys(docs).indexOf("role")).toBeLessThan(Object.keys(docs).indexOf("preset"));
    expect(queue.find((s) => s.title === "Tests")).toMatchObject({ preset: "Frontend" });
    expect(queue.find((s) => s.title === "Tests")).not.toHaveProperty("role");
    expect(queue.find((s) => s.title === "Lint")).not.toHaveProperty("role");
  });

  it("name a role whose preset was deleted since, with the preset marked", async () => {
    await call("add_tasks", { tasks: [task("Docs", { role: "Auditor" })] });
    repoHas([FRONTEND]);
    expect((await waiting())[0]).toMatchObject({ role: "Auditor", preset: "Auditor kit (deleted: its agent starts without it)" });
  });

  it("say nothing of a role on a Generic fleet's tasks: the entries are what they were", async () => {
    await addFleet();
    await call("propose_plan", plan(sub("Login", { preset: "Frontend" }), sub("API")));
    await call("add_tasks", { tasks: [task("Docs")] });
    for (const entry of [...(await planEntries()), ...(await waiting())]) {
      expect(entry).not.toHaveProperty("role");
      expect(entry).not.toHaveProperty("held");
    }
  });
});
