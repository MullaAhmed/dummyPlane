// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TerminalPayload } from "@/nodes/types";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { chatStore } from "./chatStore";
import { closeChat, openChat, sendChatLine } from "./chatSession";
import { FakeConnection } from "./ported/fakeConnection";
import { installRoster, projectOfFolder, rowAgentState, shellStore, wantChatList } from "./roster";
import { emptyShell, type ChatRow } from "./shell";
import { superviseEngine, type EngineSupervisor } from "./supervisor";

vi.mock("@excalidraw/excalidraw", () => ({}));
const mocks = vi.hoisted(() => ({ link: null as unknown, connect: vi.fn(), engineStart: vi.fn() }));
vi.mock("./link", () => ({
  get engineLink() {
    return mocks.link;
  },
}));
vi.mock("./engine", async (original) => ({ sameFolder: (await original<typeof import("./engine")>()).sameFolder, ensureProject: () => Promise.resolve("project-1"), ensureKit: () => Promise.resolve(), modelSelection: (model: string) => ({ instanceId: "claudeAgent", model }) }));
vi.mock("@/ipc/engine", () => ({ engineBindChat: () => Promise.resolve(), engineUnbindChat: () => Promise.resolve(), engineStart: mocks.engineStart }));

const payloadOf = (threadId: string) => ({ agent: "claude", cwd: "C:/Work/example-project", engine: { threadId, model: "claude-sonnet-5-6" } }) as unknown as TerminalPayload;
const chatNode = (threadId: string): NodeRecord => ({ workspaceId: "w1", kind: "terminal", payload: payloadOf(threadId) });
const row = (id: string, more: Record<string, unknown> = {}) => ({ id, projectId: "project-1", title: id, status: "idle", activeRunId: null, pendingRuntimeRequest: null, lastError: null, updatedAt: "", ...more });
const list = (...threads: unknown[]) => ({ kind: "snapshot", snapshot: { snapshotSequence: 1, threads, projects: [] } });

let connections: FakeConnection[] = [];
let stop: () => void = () => undefined;
const link = () => mocks.link as EngineSupervisor;
const status = (id = "n1") => terminalStatusStore.getState().statuses[id]?.state;
const activity = (id = "n1") => agentActivityStore.getState().activities[id];
const shellStreams = (at = connections.length - 1) => connections[at].streams.filter((stream) => stream.tag === "orchestration.subscribeShell");
const settle = () => vi.advanceTimersByTimeAsync(0);

async function start(nodes: Record<string, NodeRecord>) {
  nodesStore.setState({ nodes });
  stop = installRoster();
  await settle();
}

beforeEach(() => {
  vi.useFakeTimers();
  connections = [];
  mocks.connect.mockReset().mockImplementation(async () => {
    const connection = new FakeConnection();
    connections.push(connection);
    return connection;
  });
  mocks.link = superviseEngine({ connect: mocks.connect, probe: () => Promise.resolve(), isBlocked: (error) => String(error).includes("engine-missing") });
});

afterEach(() => {
  stop();
  for (const id of ["n1", "n2"]) closeChat(id);
  link().release();
  nodesStore.setState({ nodes: {} });
  terminalStatusStore.setState({ statuses: {} });
  agentActivityStore.setState({ activities: {} });
  vi.useRealTimers();
});

describe("a chat's state from its row in the engine's list", () => {
  const up = { phase: "connected", generation: 1 } as const;
  const rowOf = (more: Partial<ChatRow>): ChatRow => ({ id: "t1", projectId: "p", title: "", status: "idle", activeRunId: null, pendingRequest: null, stopAsked: false, lastError: null, updatedAt: "", ...more });

  it("works while its run does, waits while it asks, is ready at rest, and failed when its last run failed", () => {
    for (const status of ["preparing", "queued", "starting", "running"]) {
      expect(rowAgentState(up, true, rowOf({ status }))).toEqual({ status: "running", activity: { activity: "working" } });
    }
    expect(rowAgentState(up, true, rowOf({ status: "waiting", pendingRequest: { id: "r", kind: "command" } }))).toEqual({
      status: "running",
      activity: { activity: "waiting", message: "Wants to run a command" },
    });
    for (const status of ["idle", "completed", "cancelled"]) {
      expect(rowAgentState(up, true, rowOf({ status }))).toEqual({ status: "running", activity: { activity: "idle" } });
    }
    expect(rowAgentState(up, true, rowOf({ status: "interrupted" }))).toEqual({ status: "running", activity: { activity: "idle", interrupted: true } });
    expect(rowAgentState(up, true, rowOf({ status: "failed", lastError: "Overloaded" }))).toEqual({ status: "running", activity: { activity: "idle", failed: "Overloaded" } });
  });

  it("is ready when the engine has no such chat yet, and says nothing before the list came", () => {
    expect(rowAgentState(up, true, undefined)).toEqual({ status: "running", activity: { activity: "idle" } });
    expect(rowAgentState(up, false, undefined)).toEqual({ status: null, activity: null });
  });

  it("keeps its state through a short loss, and reads stopped once the engine cannot be reached", () => {
    const working = rowOf({ status: "running" });
    expect(rowAgentState({ phase: "waiting", attempt: 1, error: null }, true, working).status).toBe("running");
    expect(rowAgentState({ phase: "connecting", attempt: 1 }, true, working).activity).toEqual({ activity: "working" });
    expect(rowAgentState({ phase: "waiting", attempt: 2, error: "no answer" }, true, working)).toEqual({ status: "stopped", unreached: true, activity: null });
    expect(rowAgentState({ phase: "blocked", error: "engine-missing: C:/x" }, true, working)).toEqual({ status: "stopped", unreached: true, activity: null });
  });
});

describe("every chat of the canvas, shown or not", () => {
  it("does not start the engine for a canvas without a chat, and does for its first one", async () => {
    const terminal = { workspaceId: "w1", kind: "terminal", payload: { agent: "claude", cwd: "C:/Work" } } as unknown as NodeRecord;
    await start({ other: terminal });
    expect(mocks.connect).not.toHaveBeenCalled();
    nodesStore.setState({ nodes: { other: terminal, n1: chatNode("t1") } });
    await settle();
    expect(mocks.connect).toHaveBeenCalledTimes(1);
    expect(status("other")).toBeUndefined();
  });

  it("reads right though its node was never shown: nothing is opened for it", async () => {
    await start({ n1: chatNode("t1"), n2: chatNode("t2") });
    expect(status()).toBeUndefined();
    shellStreams()[0].give(list(row("t1", { status: "running", activeRunId: "r1" }), row("t2", { status: "waiting", pendingRuntimeRequest: { id: "q", kind: "file-change" } })));
    expect(status("n1")).toBe("running");
    expect(activity("n1")).toMatchObject({ activity: "working" });
    expect(activity("n2")).toMatchObject({ activity: "waiting", message: "Wants to change a file" });
    expect(connections[0].streams).toHaveLength(1);

    shellStreams()[0].give({ kind: "thread.patched", sequence: 2, location: "active", threadId: "t1", patch: { status: "completed", activeRunId: null } });
    expect(activity("n1")).toMatchObject({ activity: "idle" });
  });

  it("reads right as soon as its node comes, from the list already here", async () => {
    await start({ n1: chatNode("t1") });
    shellStreams()[0].give(list(row("t1"), row("t2", { status: "running" })));
    nodesStore.setState({ nodes: { n1: chatNode("t1"), n2: chatNode("t2") } });
    expect(activity("n2")).toMatchObject({ activity: "working" });
  });

  it("keeps what the list said while the chat is being opened: no moment of nothing", async () => {
    await start({ n1: chatNode("t1") });
    shellStreams()[0].give(list(row("t1", { status: "running" })));
    const before = activity();
    openChat("n1", payloadOf("t1"));
    expect(chatStore.getState().links.n1).toEqual({ state: "connecting" });
    expect(status()).toBe("running");
    expect(activity()).toBe(before);
  });

  it("leaves an opened chat to itself: it knows more than its row", async () => {
    await start({ n1: chatNode("t1") });
    shellStreams()[0].give(list(row("t1")));
    openChat("n1", payloadOf("t1"));
    await settle();
    const thread = connections[0].streams.find((stream) => stream.tag === "orchestration.subscribeThread")!;
    thread.give({ kind: "snapshot", snapshotSequence: 1, projection: { thread: { id: "t1" }, runs: [{ id: "r1", ordinal: 1, status: "running" }] } });
    expect(activity()).toMatchObject({ activity: "working" });
    shellStreams()[0].give({ kind: "cursor", sequence: 9 });
    shellStreams()[0].give({ kind: "thread.patched", sequence: 10, location: "active", threadId: "t1", patch: { title: "Late" } });
    expect(activity()).toMatchObject({ activity: "working" });
  });

  it("asks for the fields that changed alone, each time it reads the list", async () => {
    await start({ n1: chatNode("t1") });
    shellStreams()[0].give({ kind: "snapshot", snapshot: { snapshotSequence: 1, threads: [], projects: [] } });
    shellStreams()[0].give({ kind: "thread.patched", sequence: 2, location: "active", threadId: "ghost", patch: { status: "running" } });
    await settle();
    expect(shellStreams().map(({ payload }) => payload)).toEqual([{ acceptShellDeltas: true }, { acceptShellDeltas: true }]);
  });

  it("reads the whole list again when a change was missed, and after a lost connection", async () => {
    await start({ n1: chatNode("t1") });
    shellStreams()[0].give(list(row("t1")));
    shellStreams()[0].give({ kind: "thread.patched", sequence: 2, location: "active", threadId: "ghost", patch: { status: "running" } });
    await settle();
    expect(shellStreams()).toHaveLength(2);
    expect(shellStreams()[0].cancelled).toBe(true);
    shellStreams()[1].give(list(row("t1", { status: "running" })));
    expect(activity()).toMatchObject({ activity: "working" });

    connections[0].lose("socket closed");
    expect(activity()).toMatchObject({ activity: "working" });
    await vi.advanceTimersByTimeAsync(250);
    shellStreams(1)[0].give(list(row("t1")));
    expect(activity()).toMatchObject({ activity: "idle" });
  });

  it("closes the browser tabs of a chat archived while the list was not heard: the list read again leaves it out", async () => {
    await start({ n1: chatNode("t1") });
    const calls: [string, unknown][] = [];
    connections[0].call = (async (tag: string, payload: unknown) => {
      calls.push([tag, payload]);
      return tag === "preview.list" ? { sessions: [{ threadId: "t2", tabId: "a" }] } : undefined;
    }) as never;
    shellStreams()[0].give(list(row("t1"), row("t2")));
    await settle();
    expect(calls.filter(([tag]) => tag.startsWith("preview."))).toEqual([]);
    shellStreams()[0].give(list(row("t1")));
    await settle();
    expect(calls.filter(([tag]) => tag.startsWith("preview."))).toEqual([
      ["preview.list", { threadId: "t2" }],
      ["preview.close", { threadId: "t2", tabId: "a" }],
    ]);
  });

  it("closes the browser tabs of a chat the list says is gone: the engine leaves an archived chat's open", async () => {
    await start({ n1: chatNode("t1") });
    const calls: [string, unknown][] = [];
    connections[0].call = (async (tag: string, payload?: unknown) => {
      calls.push([tag, payload]);
      return tag === "preview.list" ? { sessions: [{ threadId: "t2", tabId: "a" }] } : undefined;
    }) as never;
    shellStreams()[0].give(list(row("t1"), row("t2")));
    shellStreams()[0].give({ kind: "thread.removed", sequence: 2, location: "active", threadId: "t2" });
    await settle();
    expect(calls).toEqual([
      ["preview.list", { threadId: "t2" }],
      ["preview.close", { threadId: "t2", tabId: "a" }],
    ]);
  });

  it("reads stopped, every one, when the engine is not there", async () => {
    mocks.connect.mockReset().mockRejectedValue(new Error("engine-missing: C:/x/t3.exe"));
    await start({ n1: chatNode("t1"), n2: chatNode("t2") });
    expect([status("n1"), status("n2")]).toEqual(["stopped", "stopped"]);
  });

  it("forgets a chat whose node is gone", async () => {
    await start({ n1: chatNode("t1") });
    shellStreams()[0].give(list(row("t1", { status: "running" })));
    nodesStore.setState({ nodes: {} });
    expect(activity()).toBeUndefined();
  });
});

describe("the list of chats, shown with no chat on the canvas", () => {
  it("is read when the engine is on this PC", async () => {
    mocks.engineStart.mockResolvedValue({});
    await start({});
    void wantChatList();
    await settle();
    shellStreams()[0].give(list(row("t1")));
    expect(Object.keys(shellStore.getState().shell.rows)).toEqual(["t1"]);
  });

  it("never gets the engine by being looked at: with none there, there is no chat to list", async () => {
    mocks.engineStart.mockRejectedValue("engine-absent: 198");
    await start({});
    await wantChatList();
    await settle();
    expect(mocks.connect).not.toHaveBeenCalled();
  });
});

describe("the engine's project of a folder", () => {
  it("is found however the folder is written, and never made", () => {
    shellStore.setState({ shell: { ...emptyShell, projects: { p1: { id: "p1", title: "example-project", workspaceRoot: "C:/Work/example-project" } } } });
    expect(projectOfFolder("C:\\Work\\example-project\\")).toBe("p1");
    expect(projectOfFolder("C:/Work/another")).toBeNull();
    expect(mocks.engineStart).not.toHaveBeenCalled();
  });
});

describe("a line handed to a chat nobody opened", () => {
  it("opens the chat and is sent once the chat can take it", async () => {
    await start({ n1: chatNode("t1") });
    shellStreams()[0].give(list(row("t1")));
    const call = vi.spyOn(connections[0], "call");
    const sent = sendChatLine("n1", "[dummyPlane] Batman reported");
    await settle();
    const thread = connections[0].streams.find((stream) => stream.tag === "orchestration.subscribeThread")!;
    thread.give({ kind: "snapshot", snapshotSequence: 1, projection: { thread: { id: "t1" } } });
    await expect(sent).resolves.toBeUndefined();
    expect(call).toHaveBeenCalledWith("orchestration.dispatchCommand", expect.objectContaining({ type: "message.dispatch", threadId: "t1", text: "[dummyPlane] Batman reported" }));
  });

  it("is refused when the engine cannot be reached, for its sender to keep it", async () => {
    mocks.connect.mockReset().mockRejectedValue(new Error("engine-missing: C:/x/t3.exe"));
    await start({ n1: chatNode("t1") });
    await expect(sendChatLine("n1", "hello")).rejects.toThrow("The chat did not take the message");
  });
});
