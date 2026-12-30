// @vitest-environment happy-dom
/** The page's model and effort are the card's: the same list and words, the same change by the same code, and it shows what holds. */
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { engineModelsStore } from "@/agents/engineModels";
import { subagentSettingsStore } from "@/app/subagentSettings";
import { chatStore } from "@/engine/chatStore";
import { emptyChat, type ChatState } from "@/engine/reducer";
import { threadCommand } from "@/engine/threadCommand";
import { messages } from "@/i18n";
import { MODEL_CHOICES } from "@/mission/router";
import { proxyModelsStore } from "@/modelProxy/models";
import type { EngineChat } from "@/nodes/types";
import { nodesStore, terminalOf, type NodeRecord } from "@/store/nodes";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import { readModels } from "../../../t3/model";
import { chatMessages } from "../messages";
import { switchWords } from "../switchWords";
import { agentsMessage } from "./bridge";
import { modelsMessage, pickModel, sayModels } from "./models";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" } }));
vi.mock("@/engine/threadCommand", () => ({ threadCommand: vi.fn(() => Promise.resolve()) }));
vi.mock("@/engine/cardsAnywhere", async (original) => ({ ...(await original<object>()), readCardsOf: vi.fn(() => Promise.resolve()) }));

const LEVELS = ["low", "medium", "high", "xhigh", "max"] as const;
const FABLE = "claude-fable-5-2";
const card = (engine: Partial<EngineChat> = {}) =>
  nodesStore.setState({ nodes: { ada: { workspaceId: "w", kind: "terminal", payload: { title: "", name: "Ada", agent: "claude", cwd: "C:/code", shell: "default", command: "", engine: { threadId: "t-ada", model: FABLE, effort: "high", ...engine } } } as NodeRecord } });
const engine = () => terminalOf(nodesStore.getState().nodes.ada)!.engine!;
const told = () => (agentsMessage().agents[0] as { model?: unknown }).model;
const pick = (change: unknown) => pickModel({ threadId: "t-ada", change, ask: 7 });

beforeEach(() => {
  engineModelsStore.setState({ models: [{ model: FABLE, levels: LEVELS, switches: ["fast", "ultracode"] }, { model: "claude-opus-4-8", levels: ["low", "high"], switches: ["fast"] }] });
  workspacesStore.setState({ projectId: "p", activeId: "w", workspaces: [{ id: "w", kind: "canvas", name: "w" } as unknown as Workspace] });
  chatStore.setState({ chats: {}, links: {} });
  card();
});
afterEach(() => {
  engineModelsStore.setState({ models: [] });
  proxyModelsStore.setState({ list: { state: "unread" } });
  vi.clearAllMocks();
});

it("tells the page the card's own list, by its names, with what each model can do, in the card's words", () => {
  const { models } = modelsMessage();
  expect(readModels(models)).toBe(models);
  expect(models.own.map(({ name }) => name)).toEqual(MODEL_CHOICES.map(({ modelLabel }) => modelLabel));
  expect(models.own.at(-1)).toEqual({ model: FABLE, name: "Fable 5.2", levels: LEVELS, usual: "medium", switches: ["fast", "ultracode"] });
  expect(models.older).toEqual([{ model: "claude-opus-4-8", name: "Opus 4.8", levels: ["low", "high"], usual: "high", switches: ["fast"] }]);
  const { modelHint, modelLater, effortHint, effortLater } = messages(chatMessages).field;
  expect(models.words).toMatchObject({ modelHint, modelLater, effortHint, effortLater, switches: switchWords(), effort: "Effort", efforts: { xhigh: "Extra high" } });
});

it("tells it again when the proxy's list or the engine's changes, and no more once ended", () => {
  const tell = vi.fn();
  const changed = vi.fn();
  const end = sayModels(tell, changed);
  expect(tell).toHaveBeenCalledTimes(1);
  proxyModelsStore.setState({ list: { state: "ready", names: ["house/one"] } });
  expect(tell.mock.lastCall![0].models).toMatchObject({ own: [], proxy: [{ name: "house/one" }], older: [] });
  engineModelsStore.setState({ models: [] });
  expect([tell, changed].map((one) => one.mock.calls.length)).toEqual([3, 2]);
  end();
  engineModelsStore.setState({ models: [] });
  expect(tell).toHaveBeenCalledTimes(3);
});

it("says of Ultracode what comes of it, as sub-agents open as terminals or not, and says it again when that changes", () => {
  const tell = vi.fn();
  const end = sayModels(tell, vi.fn());
  const said = () => tell.mock.lastCall![0].models.words.switches.ultracode;
  expect(said()).toEqual({ name: "Ultracode", does: "Asks it to split big tasks among sub-agents, each on its own card. Uses far more tokens" });
  subagentSettingsStore.setState({ terminals: false });
  expect(said()).toEqual({ name: "Ultracode", does: "Splits big tasks among many agents" });
  end();
  subagentSettingsStore.setState({ terminals: true });
  expect(tell).toHaveBeenCalledTimes(2);
});

it("says what the chat runs on as its card does, and that it works", () => {
  card({ fast: true });
  expect(told()).toMatchObject({ model: FABLE, name: "Fable 5.2", effort: "high", fast: true });
  expect(told()).not.toHaveProperty("works");
  chatStore.setState({ chats: { ada: { ...emptyChat, launched: true, runs: { r: { id: "r", ordinal: 1, status: "running", begun: true } } } as unknown as ChatState } });
  expect(told()).toMatchObject({ works: true });
});

it("makes a pick on the card, which keeps what it does not name, and answers with what the chat runs on now", async () => {
  card({ fast: true });
  expect(await pick({ effort: "low" })).toMatchObject({ dp: "modelAnswer", ask: 7, why: null, now: { model: FABLE, effort: "low", fast: true } });
  expect(engine()).toMatchObject({ model: FABLE, effort: "low", fast: true });
  expect(await pick({ ultracode: true })).toMatchObject({ why: null, now: { effort: "low", fast: true, ultracode: true } });
  expect(await pick({ model: "claude-opus-4-8" })).toMatchObject({ why: null, now: { name: "Opus 4.8", effort: "low" } });
  expect(engine()).toMatchObject({ model: "claude-opus-4-8", effort: "low", fast: true, ultracode: true });
});

it("shows a chat on an alias as the model it runs, and turns off there the Ultracode it was started with", async () => {
  engineModelsStore.setState({ models: [{ model: "claude-opus-5-6", aliases: ["opus"], levels: LEVELS, switches: ["ultracode"] }] });
  card({ model: "opus", ultracode: true });
  expect(told()).toMatchObject({ model: "claude-opus-5-6", name: "Opus 5.6", levels: LEVELS, switches: ["ultracode"], ultracode: true });
  expect((await pick({ ultracode: false }))?.now).not.toHaveProperty("ultracode");
  // What the person picked as the model stays.
  expect(engine()).toMatchObject({ model: "opus", ultracode: false });
  card({ model: "opus[1m]", ultracode: true });
  expect(told()).toMatchObject({ model: "opus[1m]", name: "Opus 5.6 · 1M", levels: LEVELS, switches: ["ultracode"], ultracode: true });
  await pick({ ultracode: false });
  expect(engine()).toMatchObject({ model: "opus[1m]", ultracode: false });
});

it("tells and takes the thinking of a model that takes no level", async () => {
  engineModelsStore.setState({ models: [{ model: "claude-haiku-4-5", levels: [], switches: ["thinking"] }] });
  card({ model: "claude-haiku-4-5" });
  expect(told()).toMatchObject({ levels: [], switches: ["thinking"] });
  expect(told()).not.toHaveProperty("thinking");
  expect(await pick({ thinking: false })).toMatchObject({ why: null, now: { thinking: false } });
  expect(engine().thinking).toBe(false);
  expect(await pick({ thinking: true })).toMatchObject({ why: null });
  expect(told()).not.toHaveProperty("thinking");
});

it("answers why a pick was not made: of no chat, or of nothing a chat has", async () => {
  expect((await pickModel({ threadId: "t-none", change: { effort: "low" }, ask: 1 }))?.why).toBeTruthy();
  for (const change of [{}, { effort: "ultrathink" }, { model: "" }, { fast: "yes" }]) expect((await pick(change))?.why, JSON.stringify(change)).toBeTruthy();
  expect(await pickModel("low")).toBeNull();
  expect(engine()).toMatchObject({ model: FABLE, effort: "high" });
  expect(threadCommand).not.toHaveBeenCalled();
});

it("tells and takes the context window of a model with a choice of them, and refuses one it does not have", async () => {
  const windows = [{ id: "200k", name: "200k", usual: true as const }, { id: "1m", name: "1M" }];
  engineModelsStore.setState({ models: [{ model: "claude-opus-4-6", levels: LEVELS, switches: [], windows }, { model: FABLE, levels: LEVELS, switches: ["fast"] }] });
  expect(modelsMessage().models.older[0]).toMatchObject({ model: "claude-opus-4-6", windows });
  expect((await pick({ contextWindow: "1m" }))?.why).toBeTruthy();
  card({ model: "claude-opus-4-6" });
  expect(told()).toMatchObject({ windows, contextWindow: "200k" });
  expect(await pick({ contextWindow: "1m" })).toMatchObject({ why: null, now: { contextWindow: "1m", effort: "high" } });
  expect((await pick({ contextWindow: "2m" }))?.why).toBeTruthy();
  expect(engine().contextWindow).toBe("1m");
});
