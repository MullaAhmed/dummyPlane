// @vitest-environment happy-dom
/** Fast, Ultracode and the context window are the chat's, whoever sets them: no pick made in one view drops what the other set. */
import { afterEach, beforeEach, expect, it, vi, type MockInstance } from "vitest";
import { engineModelsStore } from "@/agents/engineModels";
import { readEngineChat, type TerminalPayload } from "@/nodes/types";
import { nodesStore, terminalOf } from "@/store/nodes";
import { setChatEffort, setChatModel, setChatSwitch } from "./chatCommands";
import { closeChat, openChat } from "./chatSession";
import { chatOf, chatStore } from "./chatStore";
import { EngineCallError } from "./connection";
import { FakeConnection } from "./ported/fakeConnection";
import { shellStore } from "./roster";
import { emptyShell } from "./shell";
import { superviseEngine, type EngineSupervisor } from "./supervisor";
import { followThreadSelections } from "./threadSelection";

vi.mock("@excalidraw/excalidraw", () => ({}));
const mocks = vi.hoisted(() => ({ link: null as unknown }));
vi.mock("./link", () => ({
  get engineLink() {
    return mocks.link;
  },
}));
vi.mock("./engine", async (original) => ({ ...(await original<object>()), ensureKit: () => Promise.resolve(), ensureProject: () => Promise.resolve("project-1"), chatKit: () => Promise.resolve("claudeAgent") }));
vi.mock("@/ipc/engine", () => ({ engineBindChat: () => Promise.resolve(), engineUnbindChat: () => Promise.resolve(), engineStart: vi.fn() }));

const BOTH = "claude-fable-5-2";
const NEITHER = "claude-opus-5-6";
/** No real one has both, a choice of windows and Fast. */
const WINDOWS = "claude-next-9-1";
const PAYLOAD = { agent: "claude", cwd: "C:/Work/example-project", engine: { threadId: "t1", model: BOTH, effort: "high", launched: true } } as unknown as TerminalPayload;
let connection: FakeConnection;
let call: MockInstance<FakeConnection["call"]>;
let stop: () => void;
const engine = () => terminalOf(nodesStore.getState().nodes.n1)!.engine!;
/** What the last pick told the engine to run the chat with. */
const sent = () => (call.mock.calls.at(-1) as unknown as [string, { modelSelection: { model: string; options: { id: string; value: unknown }[] } }])[1].modelSelection;
/** The engine says what the thread runs with, as after a pick in the Chat view's page. */
const threadSays = (model: string, options: { id: string; value: unknown }[]) =>
  shellStore.setState({ shell: { ...emptyShell, records: { t1: { id: "t1", modelSelection: { instanceId: "claudeAgent", model, options } } } } });

beforeEach(async () => {
  engineModelsStore.setState({ models: [{ model: BOTH, levels: ["low", "medium", "high", "xhigh", "max"], switches: ["fast", "ultracode"] }, { model: NEITHER, levels: ["low", "medium", "high", "xhigh", "max"], switches: [] }, { model: WINDOWS, levels: ["low", "medium", "high"], switches: ["fast"], windows: [{ id: "200k", name: "200k", usual: true }, { id: "1m", name: "1M" }] }] });
  connection = new FakeConnection();
  call = vi.spyOn(connection, "call");
  mocks.link = superviseEngine({ connect: () => Promise.resolve(connection), probe: () => Promise.resolve(), isBlocked: () => false });
  shellStore.setState({ shell: emptyShell });
  nodesStore.setState({ nodes: { n1: { workspaceId: "w1", kind: "terminal", payload: PAYLOAD } } });
  stop = followThreadSelections();
  openChat("n1", PAYLOAD);
  await vi.waitFor(() => expect(connection.streams).toHaveLength(1));
  connection.streams[0].give({ kind: "snapshot", snapshotSequence: 1, projection: { thread: { id: "t1" }, runs: [{ id: "run-1", ordinal: 1, status: "completed" }] } });
  await vi.waitFor(() => expect(chatStore.getState().links.n1).toEqual({ state: "ready" }));
});
afterEach(() => {
  stop();
  closeChat("n1");
  (mocks.link as EngineSupervisor).release();
  nodesStore.setState({ nodes: {} });
  engineModelsStore.setState({ models: [] });
});

it("keeps Fast and Ultracode set in the Chat view when the level is changed on the card", async () => {
  threadSays(BOTH, [{ id: "effort", value: "high" }, { id: "fastMode", value: true }, { id: "ultracode", value: true }]);
  expect(engine()).toMatchObject({ fast: true, ultracode: true });
  await expect(setChatEffort("n1", "low")).resolves.toBe(true);
  expect(sent().options).toEqual([{ id: "effort", value: "low" }, { id: "fastMode", value: true }, { id: "ultracode", value: true }]);
});

it("keeps the level when Fast is set on the card, and says so in the thread, which the Chat view shows", async () => {
  await expect(setChatSwitch("n1", "fast", true)).resolves.toBe(true);
  expect(sent()).toMatchObject({ model: BOTH, options: [{ id: "effort", value: "high" }, { id: "fastMode", value: true }] });
  await setChatSwitch("n1", "fast", false);
  expect(sent().options).toContainEqual({ id: "fastMode", value: false });
});

it("takes up the Chat view's Fast turned off", () => {
  threadSays(BOTH, [{ id: "effort", value: "high" }, { id: "fastMode", value: true }]);
  threadSays(BOTH, [{ id: "effort", value: "high" }]);
  expect(engine().fast).toBeUndefined();
});

it("sends none to a model without them, and has them again on the way back", async () => {
  await setChatSwitch("n1", "fast", true);
  await setChatModel("n1", NEITHER);
  expect(sent()).toMatchObject({ model: NEITHER, options: [{ id: "effort", value: "high" }] });
  threadSays(NEITHER, [{ id: "effort", value: "high" }]);
  expect(engine().fast).toBe(true);
  await setChatModel("n1", BOTH);
  expect(sent().options).toContainEqual({ id: "fastMode", value: true });
});

it("turns off on the card what a chat on an alias was started with in the Chat view, and tells the engine so under that name", async () => {
  engineModelsStore.setState((state) => ({ models: state.models.map((one) => (one.model === BOTH ? { ...one, aliases: ["fable"] } : one)) }));
  threadSays("fable", [{ id: "effort", value: "high" }, { id: "ultracode", value: true }]);
  expect(engine()).toMatchObject({ model: "fable", ultracode: true });
  await setChatSwitch("n1", "ultracode", false);
  expect(sent()).toMatchObject({ model: "fable", options: [{ id: "effort", value: "high" }, { id: "ultracode", value: false }] });
  // Turned off in the Chat view: its thread no longer names it.
  threadSays("fable", [{ id: "effort", value: "high" }]);
  expect(engine().ultracode).toBeUndefined();
});

it("keeps the name picked where it says its window, which the engine is told besides the model, and follows a window picked in the other view", async () => {
  threadSays(`${WINDOWS}[1m]`, [{ id: "effort", value: "high" }]);
  expect(engine().model).toBe(`${WINDOWS}[1m]`);
  await setChatSwitch("n1", "fast", true);
  expect(sent()).toMatchObject({ model: WINDOWS, options: [{ id: "effort", value: "high" }, { id: "fastMode", value: true }, { id: "contextWindow", value: "1m" }] });
  threadSays(WINDOWS, [{ id: "effort", value: "high" }, { id: "fastMode", value: true }, { id: "contextWindow", value: "1m" }]);
  expect(engine()).toMatchObject({ model: `${WINDOWS}[1m]`, fast: true });
  threadSays(WINDOWS, [{ id: "effort", value: "high" }, { id: "contextWindow", value: "200k" }]);
  expect(engine()).toMatchObject({ model: `${WINDOWS}[1m]`, contextWindow: "200k" });
  expect(engine().fast).toBeUndefined();
  // Another model picked there is another model.
  threadSays(BOTH, [{ id: "effort", value: "high" }]);
  expect(engine().model).toBe(BOTH);
});

it("keeps Haiku 4.5's thinking off, set in either view, and over a restart of the app", async () => {
  engineModelsStore.setState((state) => ({ models: [...state.models, { model: "claude-haiku-4-5", levels: [], switches: ["thinking"] }] }));
  threadSays("claude-haiku-4-5", [{ id: "thinking", value: false }]);
  expect(readEngineChat(JSON.parse(JSON.stringify(engine())))).toMatchObject({ thinking: false });
  await setChatSwitch("n1", "thinking", true);
  expect(sent()).toMatchObject({ model: "claude-haiku-4-5", options: [{ id: "thinking", value: true }] });
  call.mockRejectedValueOnce(new EngineCallError("No"));
  await expect(setChatSwitch("n1", "thinking", false)).resolves.toBe(false);
  expect(engine().thinking).toBe(true);
});

it("goes back when the engine refuses it", async () => {
  call.mockRejectedValueOnce(new EngineCallError("No"));
  await expect(setChatSwitch("n1", "fast", true)).resolves.toBe(false);
  expect(engine().fast).toBeUndefined();
  expect(chatOf("n1").errors).toEqual(["No"]);
});

it("keeps the context window picked in either view, whatever is picked in the other", async () => {
  threadSays(WINDOWS, [{ id: "effort", value: "high" }, { id: "contextWindow", value: "1m" }]);
  expect(engine()).toMatchObject({ model: WINDOWS, contextWindow: "1m" });
  await setChatSwitch("n1", "fast", true);
  expect(sent().options).toEqual([{ id: "effort", value: "high" }, { id: "fastMode", value: true }, { id: "contextWindow", value: "1m" }]);
  await setChatSwitch("n1", "contextWindow", "200k");
  expect(sent().options).toContainEqual({ id: "contextWindow", value: "200k" });
  call.mockRejectedValueOnce(new EngineCallError("No"));
  await expect(setChatSwitch("n1", "contextWindow", "1m")).resolves.toBe(false);
  expect(engine().contextWindow).toBe("200k");
  // And over a restart of the app.
  expect(readEngineChat(JSON.parse(JSON.stringify(engine())))).toMatchObject({ contextWindow: "200k" });
  threadSays(WINDOWS, [{ id: "effort", value: "high" }]);
  expect(engine().contextWindow).toBeUndefined();
});
