// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore, terminalOf } from "@/store/nodes";
import { editQueued, moveQueued, removeQueued, resumeQueue, setChatEffort, setChatModel, settleEffort, showStep, steerWithQueued } from "./chatCommands";
import { closeChat, openChat, sendChat } from "./chatSession";
import { chatOf, chatStore } from "./chatStore";
import { EngineCallError } from "./connection";
import { FakeConnection } from "./ported/fakeConnection";
import { superviseEngine, type EngineSupervisor } from "./supervisor";
import { threadCommand } from "./threadCommand";

vi.mock("@excalidraw/excalidraw", () => ({}));
const mocks = vi.hoisted(() => ({ link: null as unknown }));
vi.mock("./link", () => ({
  get engineLink() {
    return mocks.link;
  },
}));
vi.mock("./engine", () => ({ ensureKit: () => Promise.resolve(), ensureProject: () => Promise.resolve("project-1"), chatKit: () => Promise.resolve("claudeAgent"), modelSelection: (model: string, instanceId = "claudeAgent", effort?: string) => ({ instanceId, model, ...(effort ? { effort } : {}) }) }));
const defaults = vi.hoisted(() => ({ read: (): Promise<{ effort?: string }> => Promise.resolve({}) }));
vi.mock("@/ipc/claudeExtensions", async (original) => ({ ...(await original<object>()), claudeLaunchDefaults: () => defaults.read() }));
vi.mock("@/ipc/engine", () => ({ engineBindChat: () => Promise.resolve(), engineUnbindChat: () => Promise.resolve(), engineStart: vi.fn() }));

const PAYLOAD = { agent: "claude", cwd: "C:/Work/example-project", engine: { threadId: "t1", model: "claude-sonnet-5-6" } } as unknown as TerminalPayload;
const run = (ordinal: number, status: string, more = {}) => ({ id: `run-${ordinal}`, ordinal, status, ...more });
const snapshot = (...runs: unknown[]) => ({ kind: "snapshot", snapshotSequence: 1, projection: { thread: { id: "t1" }, runs } });

let connection: FakeConnection;
let call: MockInstance<FakeConnection["call"]>;
/** The last command sent, without the id each one gets. */
const last = () => {
  const [tag, payload] = (call.mock.calls.at(-1) ?? []) as unknown as [string, Record<string, unknown>];
  const { commandId, ...command } = payload;
  expect(tag).toBe("orchestration.dispatchCommand");
  expect(commandId).toMatch(/^[0-9a-f-]{36}$/);
  return command;
};

async function open(...runs: unknown[]) {
  openChat("n1", PAYLOAD);
  await vi.waitFor(() => expect(connection.streams).toHaveLength(1));
  if (runs.length > 0) connection.streams[0].give(snapshot(...runs));
  else connection.streams[0].end([{ _tag: "Fail", error: { message: "No orchestration projection exists for thread t1." } }]);
  await vi.waitFor(() => expect(chatStore.getState().links.n1).toEqual({ state: "ready" }));
}

beforeEach(() => {
  connection = new FakeConnection();
  call = vi.spyOn(connection, "call");
  mocks.link = superviseEngine({ connect: () => Promise.resolve(connection), probe: () => Promise.resolve(), isBlocked: () => false });
  nodesStore.setState({ nodes: { n1: { workspaceId: "w1", kind: "terminal", payload: PAYLOAD } } });
});

afterEach(() => {
  closeChat("n1");
  (mocks.link as EngineSupervisor).release();
  nodesStore.setState({ nodes: {} });
});

describe("the queue of a chat", () => {
  it("changes a waiting message's words, takes it out, moves it, and lets a held queue go on", async () => {
    await open(run(1, "running"), run(2, "queued"), run(3, "queued"));
    await expect(editQueued("n1", "run-2", "Only the tests")).resolves.toBe(true);
    expect(last()).toEqual({ type: "queued-run.edit", threadId: "t1", runId: "run-2", text: "Only the tests" });
    const file = { id: "up-1", type: "image" as const, name: "a.png", mimeType: "image/png", sizeBytes: 5 };
    await expect(editQueued("n1", "run-2", "", [file])).resolves.toBe(true);
    expect(last()).toEqual({ type: "queued-run.edit", threadId: "t1", runId: "run-2", text: "", attachments: [file] });
    await expect(removeQueued("n1", "run-2")).resolves.toBe(true);
    expect(last()).toEqual({ type: "queued-run.cancel", threadId: "t1", runId: "run-2" });
    await expect(moveQueued("n1", "run-3", "run-2")).resolves.toBe(true);
    expect(last()).toEqual({ type: "queued-run.reorder", threadId: "t1", runId: "run-3", beforeRunId: "run-2" });
    await moveQueued("n1", "run-2", null);
    expect(last()).toMatchObject({ beforeRunId: null });
    await expect(resumeQueue("n1")).resolves.toBe(true);
    expect(last()).toEqual({ type: "queue.resume", threadId: "t1" });
  });

  it("hands a waiting message to the work under way, and leaves it alone when nothing works", async () => {
    await open(run(1, "running"), run(2, "queued"));
    await expect(steerWithQueued("n1", "run-2")).resolves.toBe(true);
    expect(last()).toEqual({ type: "queued-message.promote-to-steer", threadId: "t1", queuedRunId: "run-2", targetRunId: "run-1" });
    connection.streams[0].give({ kind: "event", sequence: 2, event: { type: "run.updated", payload: run(1, "completed") } });
    const before = call.mock.calls.length;
    await expect(steerWithQueued("n1", "run-2")).resolves.toBe(false);
    expect(call.mock.calls).toHaveLength(before);
  });

  it("does not blank a message: an empty edit is refused before it leaves", async () => {
    await open(run(1, "running"), run(2, "queued"));
    const before = call.mock.calls.length;
    await expect(editQueued("n1", "run-2", "  ")).resolves.toBe(false);
    expect(call.mock.calls).toHaveLength(before);
  });

  it("says in the chat why the engine refused, and sends nothing while it is out of reach", async () => {
    await open(run(1, "running"), run(2, "queued"));
    call.mockRejectedValueOnce(new EngineCallError("The run has already started"));
    await expect(removeQueued("n1", "run-2")).resolves.toBe(false);
    expect(chatOf("n1").errors).toEqual(["The run has already started"]);
    connection.lose("socket closed");
    const before = call.mock.calls.length;
    await expect(removeQueued("n1", "run-2")).resolves.toBe(false);
    expect(call.mock.calls).toHaveLength(before);
  });
});

describe("a message for the work under way", () => {
  it("steers the run that works, and is an ordinary message when none does", async () => {
    await open(run(1, "running"), run(2, "queued"));
    await sendChat("n1", "Use the other file", { steer: true });
    expect(last()).toMatchObject({ type: "message.dispatch", text: "Use the other file", dispatchMode: { type: "steer_active", targetRunId: "run-1" } });
    connection.streams[0].give({ kind: "event", sequence: 2, event: { type: "run.updated", payload: run(1, "completed") } });
    await sendChat("n1", "And now?", { steer: true });
    expect(last()).toMatchObject({ dispatchMode: { type: "queue_after_active" } });
  });
});

describe("a step opened in a chat", () => {
  it("asks the engine, on the chat's own thread, for what it held back", async () => {
    await open(run(1, "completed"));
    const item = { id: "s1", type: "command_execution", input: "ls", output: "a", outputOmitted: true, runId: "run-1", ordinal: 1_000_001, status: "completed" };
    connection.streams[0].give({ kind: "event", sequence: 2, event: { type: "turn-item.updated", payload: item } });
    call.mockRejectedValueOnce(new EngineCallError("gone"));
    // What it shows is `toolResult.ts`'s; here, only who is asked.
    await showStep("n1", "s1").catch(() => null);
    expect(call).toHaveBeenLastCalledWith("orchestration.getTurnItem", { threadId: "t1", itemId: "s1" });
  });
});

describe("a command by thread", () => {
  it("needs no open node, and gives the engine's refusal in its own words", async () => {
    (mocks.link as EngineSupervisor).want();
    await vi.waitFor(() => expect((mocks.link as EngineSupervisor).connection).toBe(connection));
    await threadCommand("t9", { type: "thread.pin" }, "command-1");
    expect(call).toHaveBeenLastCalledWith("orchestration.dispatchCommand", { type: "thread.pin", commandId: "command-1", threadId: "t9" });
    call.mockRejectedValueOnce(new EngineCallError("This chat is running"));
    await expect(threadCommand("t9", { type: "thread.settle" })).rejects.toThrow("This chat is running");
    connection.lose("socket closed");
    await expect(threadCommand("t9", { type: "thread.settle" })).rejects.toThrow("out of reach");
  });
});

describe("the model of a chat", () => {
  const model = () => terminalOf(nodesStore.getState().nodes.n1)?.engine?.model;

  it("changes for the next turns, on the node and in the engine", async () => {
    await open(run(1, "completed"));
    await expect(setChatModel("n1", "claude-opus-5-6")).resolves.toBe(true);
    expect(last()).toEqual({ type: "thread.model-selection.set", threadId: "t1", modelSelection: { instanceId: "claudeAgent", model: "claude-opus-5-6" } });
    expect(model()).toBe("claude-opus-5-6");
  });

  it("is the one a new chat starts with, when it changes before the first message", async () => {
    await open();
    const before = call.mock.calls.length;
    await expect(setChatModel("n1", "claude-haiku-4-5")).resolves.toBe(true);
    expect(call.mock.calls).toHaveLength(before);
    expect(model()).toBe("claude-haiku-4-5");
    await sendChat("n1", "Hello");
    expect(call).toHaveBeenLastCalledWith("orchestration.launchThread", expect.objectContaining({ modelSelection: { instanceId: "claudeAgent", model: "claude-haiku-4-5", effort: "medium" } }));
  });

  it("goes back on the node when the engine refused it", async () => {
    await open(run(1, "completed"));
    call.mockRejectedValueOnce(new EngineCallError("No such model"));
    await expect(setChatModel("n1", "claude-nope")).resolves.toBe(false);
    expect(model()).toBe("claude-sonnet-5-6");
    expect(chatOf("n1").errors).toEqual(["No such model"]);
  });
});

describe("a chat with no effort of its own", () => {
  const effort = () => terminalOf(nodesStore.getState().nodes.n1)?.engine?.effort;
  const picks = () => (call.mock.calls as unknown as [string, { type?: string }][]).filter(([, payload]) => payload.type === "thread.model-selection.set");

  beforeEach(() => void (defaults.read = () => Promise.resolve({ effort: "low" })));

  it("is given one, once, on its card and in the engine", async () => {
    await open(run(1, "completed"));
    await Promise.all([settleEffort("n1"), settleEffort("n1")]);
    await settleEffort("n1");
    expect(effort()).toBe("low");
    expect(picks()).toHaveLength(1);
    expect(last()).toMatchObject({ type: "thread.model-selection.set", modelSelection: { effort: "low" } });
  });

  it("is given one again when it has lost it", async () => {
    await open(run(1, "completed"));
    await settleEffort("n1");
    nodesStore.setState({ nodes: { n1: { workspaceId: "w1", kind: "terminal", payload: PAYLOAD } } });
    await settleEffort("n1");
    expect(picks()).toHaveLength(2);
  });

  it("takes the level its thread has already over the settings', and tells the engine nothing", async () => {
    await open(run(1, "completed"));
    connection.streams[0].give({ kind: "event", sequence: 2, event: { type: "thread.updated", payload: { id: "t1", projectId: "p", modelSelection: { options: [{ id: "effort", value: "max" }] } } } });
    await settleEffort("n1");
    expect(effort()).toBe("max");
    expect(picks()).toHaveLength(0);
  });

  it("keeps the level the person picked while the settings were read", async () => {
    await open(run(1, "completed"));
    let answer = (_: { effort?: string }) => {};
    defaults.read = () => new Promise((resolve) => (answer = resolve));
    const settled = settleEffort("n1");
    await setChatEffort("n1", "max");
    answer({ effort: "low" });
    await settled;
    expect(effort()).toBe("max");
    expect(picks()).toHaveLength(1);
  });

  it("is asked later when its link is down, not counted as refused", async () => {
    await open(run(1, "completed"));
    connection.lose("socket closed");
    await settleEffort("n1");
    expect(effort()).toBeUndefined();
    expect(picks()).toHaveLength(0);
    await vi.waitFor(() => expect(chatStore.getState().links.n1).not.toEqual({ state: "ready" }));
  });

  it("leaves a refused pick's newer successor alone", async () => {
    await open(run(1, "completed"));
    let refuse = (_: Error) => {};
    call.mockImplementationOnce(() => new Promise((_, reject) => (refuse = reject)));
    const first = setChatEffort("n1", "low");
    await setChatEffort("n1", "max");
    refuse(new EngineCallError("No"));
    await first;
    expect(effort()).toBe("max");
  });

  // Last: a refusal is remembered for this chat.
  it("is not asked again once the engine refused, so nothing loops", async () => {
    await open(run(1, "completed"));
    call.mockRejectedValueOnce(new EngineCallError("No"));
    await settleEffort("n1");
    await settleEffort("n1");
    expect(effort()).toBeUndefined();
    expect(picks()).toHaveLength(1);
  });
});
