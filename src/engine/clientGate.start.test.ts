// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { accountsStore } from "@/accounts/store";
import { agentPresetsStore, BLANK_PRESET } from "@/agentPresets/store";
import type { AgentPreset } from "@/agentPresets/types";
import { canvasAgentsStore } from "@/agents/canvasAgents";
import { engineModelsStore } from "@/agents/engineModels";
import { defaultLaunchOptions, launchAgentOn } from "@/agents/launchAgent";
import { forgetScene } from "@/canvas/sceneCache";
import { nodesStore, terminalOf } from "@/store/nodes";
import { projectsStore, type Project } from "@/store/projects";
import { workspacesStore } from "@/store/workspaces";
import { forgetReadProjects } from "./cardsAnywhere";
import { emptyShell } from "./shell";
import { shellStore } from "./roster";
import { chatChoices, kitShapeOf } from "./together/choices";

/*
 * A new chat is the same chat whether it is started on the canvas or in the Chat view: its preset, its account, its model,
 * its effort and its permission, on its card and in the kit it runs on.
 */
const world = vi.hoisted(() => ({
  defaults: {} as object,
  mayStart: true,
  asked: [] as unknown[][],
  kits: [] as unknown[][],
  noKit: null as Error | null,
}));
vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("./sessions", () => ({ connected: async () => ({ call: async () => ({}) }) }));
vi.mock("./link", async (original) => ({ ...(await original<typeof import("./link")>()), warmEngine: () => undefined }));
vi.mock("@/agents/naming", async (original) => ({ ...(await original<typeof import("@/agents/naming")>()), nameForNewAgent: async () => "Robin" }));
vi.mock("@/agents/personStart", () => ({
  personMayStart: async (...args: unknown[]) => {
    world.asked.push(args);
    return world.mayStart;
  },
}));
vi.mock("@/agents/terminals", async (original) => ({
  ...(await original<typeof import("@/agents/terminals")>()),
  addTerminal: async (workspaceId: string, payload: object) => {
    const id = crypto.randomUUID();
    await nodesStore.getState().create(id, { workspaceId, kind: "terminal", payload: payload as never });
    return id;
  },
}));
vi.mock("@/agents/closeAnywhere", () => ({
  takeOff: (_: string, ids: string[]) => {
    for (const id of ids) nodesStore.getState().close(id);
    return null;
  },
}));
vi.mock("@/ipc/claudeExtensions", async (original) => ({ ...(await original<typeof import("@/ipc/claudeExtensions")>()), claudeLaunchDefaults: async () => world.defaults }));
vi.mock("./engine", async (original) => ({
  ...(await original<typeof import("./engine")>()),
  chatKit: async (_: unknown, nodeId: string, cwd: string, shape: object, choices: object) => {
    if (world.noKit) throw world.noKit;
    world.kits.push([cwd, shape, choices]);
    return `dp-${nodeId}`;
  },
}));

const { judge } = await import("./clientGate");

const preset = (over: Partial<AgentPreset>): AgentPreset => ({ ...BLANK_PRESET, id: "careful", name: "Careful", ...over });
const presets = (one: AgentPreset | null, status = "ready") => {
  const a = { defaultId: one?.id ?? null, subagentDefaultId: null, presets: one ? [one] : [] };
  agentPresetsStore.setState({ byProject: { a }, status: { a: status }, load: async () => a } as never);
};

beforeEach(async () => {
  Object.assign(world, { defaults: {}, mayStart: true, asked: [], kits: [], noKit: null });
  mockIPC((cmd) => {
    if (cmd === "list_workspaces") return [{ id: "a1", projectId: "a", name: "a1", position: 0, pantheon: null, kind: "canvas", folder: null }];
    if (cmd === "agent_nodes" || cmd === "list_closed_workspaces") return [];
    if (cmd === "load_workspace") return { elementsJson: "[]", appStateJson: null, files: [], nodes: [] };
    return null;
  });
  forgetScene("a1");
  forgetReadProjects();
  nodesStore.setState({ nodes: {} });
  canvasAgentsStore.setState({ byProject: {} });
  accountsStore.setState({ profiles: [], active: null, loaded: true, unread: false });
  presets(null);
  projectsStore.setState({ projects: [{ id: "a", name: "a", path: "C:/api", lastOpenedAt: 0, missing: false } as Project], activeId: "a", view: "project" });
  workspacesStore.setState({ projectId: null, workspaces: [], held: {}, closed: [], activeId: null, lastCanvasId: null });
  await workspacesStore.getState().load("a");
  shellStore.setState({ shell: { ...emptyShell, projects: { "e-a": { id: "e-a", title: "a", workspaceRoot: "C:/api" } } } });
});
afterEach(clearMocks);

/** The page's own words for a chat nobody chose a model for: it runs on what the app starts one on. */
const AS_STARTED = [{ id: "dp-start", value: true }];
const launch = (over: object = {}, more: object = {}) =>
  judge({
    id: 1,
    tag: "orchestration.launchThread",
    command: null,
    threadId: "t-new",
    about: "launch",
    paired: false,
    payload: { threadId: "t-new", projectId: "e-a", runtimeMode: "auto", interactionMode: "default", modelSelection: { model: "claude-opus-5-5", instanceId: "claudeAgent", options: AS_STARTED }, ...over },
    ...more,
  } as never);

const cards = () => Object.entries(nodesStore.getState().nodes).filter(([id]) => !nodesStore.getState().isClosed(id));
/** A card, but for what is each chat's own or says how far it got. */
const cardOf = (id: string) => {
  const payload = terminalOf(nodesStore.getState().nodes[id])!;
  const { threadId: _t, instance: _i, launched: _l, ...engine } = payload.engine!;
  return { ...payload, engine };
};

/** The same start from both views: the canvas's card with the kit its first message is sent on, and the Chat view's. */
async function both() {
  const id = (await launchAgentOn("a1", "claude", defaultLaunchOptions("a1"), { x: 0, y: 0 }))!;
  const payload = terminalOf(nodesStore.getState().nodes[id])!;
  const canvas = { card: cardOf(id), kit: [payload.cwd, kitShapeOf(id, payload), await chatChoices(id, payload)] };
  nodesStore.setState({ nodes: {} });
  const answer = await launch();
  expect(answer).toMatchObject({ kind: "payload" });
  const [[placed]] = cards();
  return { canvas, view: { card: cardOf(placed), kit: world.kits.at(-1) }, sent: (answer as { payload: Record<string, unknown> }).payload };
}

const effortSent = (payload: Record<string, unknown>) => (payload.modelSelection as { options?: { id: string; value: unknown }[] }).options;

describe("a new chat starts the same from the canvas and from the Chat view", () => {
  it.each<[string, () => void, object, object]>([
    ["nothing set", () => undefined, { engine: { mode: "auto" } }, {}],
    ["a model and an effort in the person's Claude settings", () => (world.defaults = { model: "opus", effort: "high" }), { engine: { model: "opus", effort: "high" } }, {}],
    [
      "the project's Default preset",
      () => presets(preset({ model: "claude-haiku-5-5", effort: "low", permission: "ask", skills: ["review"], plugins: ["git@tools"], mcpServers: ["files"], instructions: "Be brief" })),
      { presetId: "careful", engine: { model: "claude-haiku-5-5", effort: "low", mode: "asks" } },
      { preset: { skills: ["review"], instructions: "Be brief" } },
    ],
    [
      "another account set for new agents",
      () => accountsStore.setState({ profiles: [{ id: "work", name: "Work", configDir: "C:/claude-work" }] as never, active: "work" }),
      { accountId: "work" },
      { configDir: "C:/claude-work" },
    ],
    ["presets that cannot be read, which might be stricter", () => presets(null, "error"), { engine: { mode: "asks" } }, {}],
  ])("%s", async (_case, set, card, choices) => {
    set();
    const { canvas, view, sent } = await both();
    expect(view.card).toEqual(canvas.card);
    expect(view.card).toMatchObject(card);
    expect(view.kit).toEqual(canvas.kit);
    expect(view.kit![2]).toMatchObject(choices);
    // What the engine is told is what the card says.
    const { model, effort, mode } = view.card.engine;
    expect(sent.modelSelection).toMatchObject({ model });
    expect(effortSent(sent)).toEqual([{ id: "effort", value: effort }]);
    expect(sent).toMatchObject({ title: "Robin", runtimeMode: mode === "asks" ? "approval-required" : "auto" });
  });

  it("puts the start's question first, as the canvas does, and places nothing when it is given up", async () => {
    world.mayStart = false;
    expect(await launch()).toMatchObject({ kind: "refuse" });
    expect(world.asked).toEqual([["a1", ["claude"], "C:/api"]]);
    expect(cards()).toEqual([]);
  });

  it("leaves no card of a chat that could not start, so that sending again starts it", async () => {
    world.noKit = new Error('engine-choices: {"missing":[{"kind":"skill","name":"review"}]}');
    const refused = await launch();
    expect(refused).toMatchObject({ kind: "refuse", words: expect.stringContaining('the skill "review"') });
    expect(cards()).toEqual([]);
    world.noKit = null;
    expect(await launch()).toMatchObject({ kind: "payload" });
    expect(cards()).toHaveLength(1);
  });
});

describe("what the person picked in the Chat view's own fields", () => {
  it("brings Fast, Ultracode and the context window too, to the card and to the engine, a model picked or not", async () => {
    const options = [{ id: "effort", value: "max" }, { id: "fastMode", value: true }, { id: "ultracode", value: false }, { id: "contextWindow", value: "1m" }];
    world.defaults = { model: "opus", effort: "high" };
    for (const model of ["claude-opus-4-8", "claude-opus-5-6"]) {
      nodesStore.setState({ nodes: {} });
      const answer = await launch({ modelSelection: { model, instanceId: "claudeAgent", options } });
      expect(effortSent((answer as { payload: Record<string, unknown> }).payload), model).toEqual(options);
      expect(cardOf(cards()[0][0]).engine, model).toMatchObject({ effort: "max", fast: true, ultracode: false, contextWindow: "1m" });
    }
  });

  it("leaves the name a chat starts on with a switch picked, told as the engine takes it, but where that name can take none", async () => {
    const models = [{ model: "claude-opus-5-6", aliases: ["opus"], levels: ["low", "high"] as const, switches: ["ultracode"] as const }];
    engineModelsStore.setState({ models: [...models, { ...models[0], model: "claude-opus-4-5", aliases: [] }] });
    const options = [{ id: "effort", value: "high" }, { id: "ultracode", value: true }];
    for (const [starts, page, holds, told] of [["opus[1m]", "claude-opus-5-6", "opus[1m]", "opus"], ["opus", "claude-opus-5-6", "opus", "opus"], ["claude-opus-4-5[1m]", "claude-opus-4-5", "claude-opus-4-5", "claude-opus-4-5"]]) {
      nodesStore.setState({ nodes: {} });
      world.defaults = { model: starts, effort: "low" };
      const answer = await launch({ modelSelection: { model: page, instanceId: "claudeAgent", options } });
      expect(answer, starts).toMatchObject({ payload: { modelSelection: { model: told, options } } });
      expect(cardOf(cards()[0][0]).engine, starts).toMatchObject({ model: holds, ultracode: true });
    }
    engineModelsStore.setState({ models: [] });
  });

  const picked = (model: string, effort?: string) => ({ modelSelection: { model, instanceId: "claudeAgent", ...(effort ? { options: [{ id: "effort", value: effort }] } : {}) } });

  it("wins over the preset's model and effort, whose skills and rules stay", async () => {
    presets(preset({ model: "claude-haiku-5-5", effort: "low", skills: ["review"] }));
    const answer = await launch(picked("claude-opus-5-6", "max"));
    expect(answer).toMatchObject({ payload: { modelSelection: { model: "claude-opus-5-6", options: [{ id: "effort", value: "max" }] } } });
    expect(cardOf(cards()[0][0])).toMatchObject({ presetId: "careful", engine: { model: "claude-opus-5-6", effort: "max" } });
    expect(world.kits.at(-1)![2]).toMatchObject({ preset: { skills: ["review"] } });
  });

  it("keeps the level the chat had when only another model is picked, as its card does", async () => {
    presets(preset({ model: "claude-haiku-5-5", effort: "low" }));
    await launch(picked("claude-opus-5-6"));
    expect(cardOf(cards()[0][0])).toMatchObject({ engine: { model: "claude-opus-5-6", effort: "low" } });
  });

  it("is a level alone where the page shows the model it starts on: \"opus\" stays the person's own word", async () => {
    world.defaults = { model: "opus", effort: "high" };
    await launch(picked("claude-opus-5-6", "max"));
    expect(cardOf(cards()[0][0])).toMatchObject({ engine: { model: "opus", effort: "max" } });
  });

  it("is no pick when it is another maker's model, which a Claude chat cannot run on", async () => {
    presets(preset({ model: "claude-haiku-5-5", effort: "low" }));
    await launch(picked("gpt-5.4", "max"));
    expect(cardOf(cards()[0][0])).toMatchObject({ engine: { model: "claude-haiku-5-5", effort: "low" } });
  });

  it("never goes past what the preset allows; a stricter permission is kept, planning alone too", async () => {
    presets(preset({ permission: "edits" }));
    const modeOf = async (over: object, more: object = {}) => {
      nodesStore.setState({ nodes: {} });
      const answer = (await launch(over, more)) as unknown as { payload: { runtimeMode: string; interactionMode: string } };
      return [cardOf(cards()[0][0]).engine.mode, answer.payload.runtimeMode, answer.payload.interactionMode];
    };
    expect(await modeOf({ runtimeMode: "auto" })).toEqual(["edits", "auto-accept-edits", "default"]);
    expect(await modeOf({ runtimeMode: "approval-required" })).toEqual(["asks", "approval-required", "default"]);
    expect(await modeOf({ runtimeMode: "approval-required", interactionMode: "plan" })).toEqual(["plan", "approval-required", "plan"]);
    // From a browser of theirs it asks first, whatever the preset allows.
    expect(await modeOf({ runtimeMode: "auto" }, { paired: true })).toEqual(["asks", "approval-required", "default"]);
  });
});
