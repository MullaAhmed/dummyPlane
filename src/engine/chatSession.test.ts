import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TerminalPayload } from "@/nodes/types";
import { EngineCallError, type EngineConnection, type EngineStream } from "./connection";
import { activeRun, chatPhase, type ChatMessage } from "./reducer";

const mocks = vi.hoisted(() => ({
  engineStart: vi.fn(),
  engineBindChat: vi.fn(),
  engineUnbindChat: vi.fn(),
  ensureEngine: vi.fn(),
  ensureProject: vi.fn(),
  workplaceOf: vi.fn(),
  chatKit: vi.fn(),
  turnKit: vi.fn(),
  standIn: vi.fn(),
  ensureKit: vi.fn(),
  forgetKit: vi.fn(),
  engineHoldChat: vi.fn(),
  claudeSessionLive: vi.fn(),
}));
vi.mock("./appCommands", () => ({ runAppCommand: vi.fn() }));
vi.mock("@/ipc/claudeSessions", () => ({ claudeSessionLive: mocks.claudeSessionLive }));
/** The chats dummyPlane stopped itself, owed a word of it. */
const owed = vi.hoisted(() => new Set<string>());
vi.mock("./unheardCalls", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./unheardCalls")>()),
  withOwedNote: (nodeId: string, text: string) => (owed.has(nodeId) ? `NOTE\n\n${text}` : text),
  noteTold: (nodeId: string) => void owed.delete(nodeId),
}));
vi.mock("@/ipc/engine", () => ({
  engineStart: mocks.engineStart,
  engineBindChat: mocks.engineBindChat,
  engineUnbindChat: mocks.engineUnbindChat,
  engineHoldChat: mocks.engineHoldChat,
}));
vi.mock("./workplace", () => ({ workplaceOf: mocks.workplaceOf }));
vi.mock("./upload", () => ({ uploadBytes: vi.fn(() => Promise.resolve()) }));
vi.mock("./engine", () => ({ ensureKit: mocks.ensureKit, forgetKit: mocks.forgetKit, ensureEngine: mocks.ensureEngine, ensureProject: mocks.ensureProject, chatKit: mocks.chatKit, turnKit: mocks.turnKit, standIn: mocks.standIn, modelSelection: (model: string, instanceId = "claudeAgent", effort?: string) => ({ instanceId, model, ...(effort ? { effort } : {}) }) }));

/** The session and the store it writes to: both fresh for each test, as the session keeps its chats in module state. */
let session: typeof import("./chatSession");
let store: typeof import("./chatStore");
/** The stores every agent is read from: the module instances the session writes to, fresh with it. */
let statuses: typeof import("@/store/terminalStatus");
let activities: typeof import("@/store/agentActivity");

/** What happened, in order, across the fakes: the bind must come before the subscribe. */
let order: string[] = [];

class FakeStream implements EngineStream {
  readonly done: Promise<void>;
  readonly cancel = vi.fn(() => this.settle.resolve());
  private settle!: { resolve(): void; reject(error: unknown): void };

  constructor(
    readonly tag: string,
    readonly payload: unknown,
    private readonly onValue: (value: unknown) => void,
  ) {
    this.done = new Promise<void>((resolve, reject) => {
      this.settle = { resolve, reject };
    });
  }

  emit(value: unknown): void {
    this.onValue(value);
  }

  fail(error: unknown): void {
    this.settle.reject(error);
  }
}

type Sent = Record<string, unknown>;

class FakeConnection implements EngineConnection {
  closed = false;
  readonly calls: { tag: string; payload: Sent }[] = [];
  readonly streams: FakeStream[] = [];
  readonly close = vi.fn();
  /** What a call answers: nothing, unless a test says otherwise. */
  respond: (tag: string, payload: Sent) => Promise<unknown> = () => Promise.resolve(undefined);
  private readonly listeners: ((reason: string) => void)[] = [];

  call<T = unknown>(tag: string, payload: unknown): Promise<T> {
    this.calls.push({ tag, payload: payload as Sent });
    return this.respond(tag, payload as Sent) as Promise<T>;
  }

  stream(tag: string, payload: unknown, onValue: (value: unknown) => void): EngineStream {
    order.push("subscribe");
    const stream = new FakeStream(tag, payload, onValue);
    this.streams.push(stream);
    return stream;
  }

  onClose(listener: (reason: string) => void): () => void {
    this.listeners.push(listener);
    return () => undefined;
  }

  fireClose(reason = "gone"): void {
    this.closed = true;
    for (const listener of this.listeners) listener(reason);
  }

  /** The commands sent as `orchestration.dispatchCommand`, of one `type` or all. */
  dispatches(type?: string): Sent[] {
    return this.calls.filter((c) => c.tag === "orchestration.dispatchCommand" && (!type || c.payload.type === type)).map((c) => c.payload);
  }

  launches(): Sent[] {
    return this.calls.filter((c) => c.tag === "orchestration.launchThread").map((c) => c.payload);
  }
}

const PAYLOAD = { agent: "claude", cwd: "C:/Work/App", engine: { threadId: "t1", model: "claude-sonnet-5-6" } } as unknown as TerminalPayload;
const SNAPSHOT = { kind: "snapshot", snapshotSequence: 1, projection: { thread: { id: "t1" } } };
const RUN_CREATED = { kind: "event", sequence: 2, event: { type: "run.created", payload: { id: "run:t1:ordinal:1", ordinal: 1, status: "running" } } };

const link = (node = "n1") => store.chatStore.getState().links[node];
const chat = (node = "n1") => store.chatOf(node);
const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
const deferred = <T = void>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
};

/** Opens the chat of "n1" and waits until it subscribed (and so was bound). */
async function opened(): Promise<FakeConnection> {
  const connection = new FakeConnection();
  mocks.ensureEngine.mockResolvedValue(connection);
  session.openChat("n1", PAYLOAD);
  await vi.waitFor(() => expect(connection.streams).toHaveLength(1));
  return connection;
}

/** A chat the engine knows: its snapshot came. */
async function openedKnown(): Promise<FakeConnection> {
  const connection = await opened();
  connection.streams[0].emit(SNAPSHOT);
  await vi.waitFor(() => expect(link()).toEqual({ state: "ready" }));
  return connection;
}

/** What the engine answers a subscribe to a thread it does not have (measured on 0.1.16, trimmed). */
const NO_SUCH_THREAD = new EngineCallError("Failed to load orchestration V2 thread t1", [
  {
    _tag: "Fail",
    error: {
      _tag: "OrchestrationV2GetThreadProjectionError",
      message: "Failed to load orchestration V2 thread t1",
      cause: { name: "OrchestratorProjectionError", cause: { name: "ProjectionStoreThreadNotFoundError", message: "No orchestration projection exists for thread t1." } },
    },
  },
]);

/** A new chat: the engine has no such thread, so the first subscribe fails before an item. */
async function openedNew(): Promise<FakeConnection> {
  const connection = await opened();
  connection.streams[0].fail(NO_SUCH_THREAD);
  await vi.waitFor(() => expect(link()).toEqual({ state: "ready" }));
  return connection;
}

const userTexts = () => chat().entries.filter((entry): entry is ChatMessage => entry.kind === "message" && entry.role === "user").map((entry) => entry.text);

beforeEach(async () => {
  vi.resetModules();
  order = [];
  for (const mock of Object.values(mocks)) mock.mockReset();
  mocks.ensureProject.mockResolvedValue("p1");
  mocks.chatKit.mockResolvedValue("claudeAgent");
  mocks.ensureKit.mockResolvedValue(undefined);
  mocks.standIn.mockResolvedValue(() => Promise.resolve());
  mocks.workplaceOf.mockImplementation(async (cwd: string) => ({ project: cwd, worktree: null }));
  mocks.engineBindChat.mockImplementation(async () => {
    order.push("bind");
  });
  mocks.engineUnbindChat.mockResolvedValue(undefined);
  session = await import("./chatSession");
  store = await import("./chatStore");
  statuses = await import("@/store/terminalStatus");
  activities = await import("@/store/agentActivity");
}, 30_000);

// Each test's link is its own (a fresh module): let go, or it would go on reconnecting into the next test.
afterEach(async () => (await import("./link")).engineLink.release());

describe("openChat", () => {
  it("binds the chat to its thread before it subscribes to the thread", async () => {
    const connection = await opened();

    expect(mocks.engineBindChat).toHaveBeenCalledExactlyOnceWith("n1", "t1", "C:/Work/App");
    expect(order).toEqual(["bind", "subscribe"]);
    expect(mocks.ensureProject).toHaveBeenCalledExactlyOnceWith(connection, "C:/Work/App");
    expect(connection.streams[0].tag).toBe("orchestration.subscribeThread");
    // The recent turns are enough to open it.
    expect(connection.streams[0].payload).toEqual({ threadId: "t1", acceptTextDeltas: true, acceptBoundedSnapshot: true });
  });

  it("asks git for its folder while the engine starts, and binds the chat beside the project's lookup", async () => {
    const engine = deferred<FakeConnection>();
    const project = deferred<string>();
    mocks.ensureEngine.mockReturnValue(engine.promise);
    mocks.ensureProject.mockReturnValue(project.promise);
    session.openChat("n1", PAYLOAD);
    // No engine yet: the folder is being looked at all the same.
    expect(mocks.workplaceOf).toHaveBeenCalledExactlyOnceWith("C:/Work/App");

    const connection = new FakeConnection();
    engine.resolve(connection);
    // The project not found yet: the chat is bound already, and nothing is followed.
    await vi.waitFor(() => expect(mocks.engineBindChat).toHaveBeenCalledExactlyOnceWith("n1", "t1", "C:/Work/App"));
    expect(connection.streams).toHaveLength(0);

    project.resolve("p1");
    await vi.waitFor(() => expect(connection.streams).toHaveLength(1));
    // Looked at once, not again once connected.
    expect(mocks.workplaceOf).toHaveBeenCalledTimes(1);
  });

  it("reads Starting until the engine said what it holds of the thread, then ready", async () => {
    const connection = await opened();
    expect(link()).toEqual({ state: "connecting" });

    connection.streams[0].emit(SNAPSHOT);
    await vi.waitFor(() => expect(link()).toEqual({ state: "ready" }));
    expect(chat().launched).toBe(true);
  });

  it("reads the older turns of a long chat when asked, once, and whole from then on", async () => {
    const connection = await opened();
    connection.streams[0].emit({ ...SNAPSHOT, hasMoreHistory: true, historyCursor: "c" });
    await vi.waitFor(() => expect(link()).toEqual({ state: "ready" }));
    expect(chat().more).toBe(true);

    session.wholeChat("n1");
    session.wholeChat("n1");
    expect(connection.streams).toHaveLength(2);
    expect(connection.streams[1].payload).toEqual({ threadId: "t1", acceptTextDeltas: true });
    connection.streams[1].emit(SNAPSHOT);
    await vi.waitFor(() => expect(chat().more).toBeUndefined());
    expect(link()).toEqual({ state: "ready" });
    session.wholeChat("n1");
    expect(connection.streams).toHaveLength(2);
  });

  it("opens a chat once, and nothing for a payload that has no thread", async () => {
    await opened();
    session.openChat("n1", PAYLOAD);
    session.openChat("n2", { ...PAYLOAD, engine: undefined });
    await flush();
    expect(mocks.ensureEngine).toHaveBeenCalledTimes(1);
    expect(link("n2")).toBeUndefined();
  });

  it("is ready, with nothing launched, when the subscribe fails before any item", async () => {
    const connection = await openedNew();

    expect(link()).toEqual({ state: "ready" });
    expect(chat().launched).toBe(false);
    expect(chat().errors).toEqual([]);
    expect(connection.streams[0].cancel).not.toHaveBeenCalled();
  });

  it("says a subscribe that fails before any item for another reason: the link is an error, nothing is launched", async () => {
    const connection = await opened();
    connection.streams[0].fail(new EngineCallError("database locked", [{ _tag: "Fail", error: { message: "database locked" } }]));
    await vi.waitFor(() => expect(link()).toEqual({ state: "error", message: "database locked" }));
    expect(chat().launched).toBe(false);
  });

  it("tells the engine's missing thread from any other failure", () => {
    expect(session.isMissingThread(NO_SUCH_THREAD)).toBe(true);
    expect(session.isMissingThread(new EngineCallError("database locked", { message: "locked" }))).toBe(false);
    expect(session.isMissingThread(new Error("ProjectionStoreThreadNotFoundError"))).toBe(false);
  });

  it("takes up a stream that breaks after its items, and says it in the chat once it keeps breaking", async () => {
    const connection = await openedKnown();
    for (const index of [0, 1, 2]) {
      expect(chat().errors).toEqual([]);
      connection.streams[index].fail(new Error("stream broke"));
      await vi.waitFor(() => expect(connection.streams).toHaveLength(index + 2), 3000);
    }
    expect(chat().errors).toEqual(["stream broke"]);
    expect(link()).toEqual({ state: "ready" });
  });

  it("reads the thread again, once, when a piece of live text was lost", async () => {
    const connection = await openedKnown();
    const piece = (sequence: number, offset: number, chunk: string) => connection.streams[0].emit({ kind: "text-delta", sequence, target: "message", id: "m1", offset, chunk });
    piece(2, 0, "Hello");
    piece(3, 40, "lost before this");
    piece(4, 60, "and this");
    await vi.waitFor(() => expect(connection.streams).toHaveLength(2));
    expect(connection.streams[0].cancel).toHaveBeenCalled();
    connection.streams[1].emit({ kind: "snapshot", snapshotSequence: 5, projection: { thread: { id: "t1" }, messages: [{ id: "m1", role: "assistant", text: "Hello, whole" }] } });
    expect(chat().entries).toEqual([expect.objectContaining({ id: "m1", text: "Hello, whole" })]);
    await flush();
    expect(connection.streams).toHaveLength(2);
    expect(link()).toEqual({ state: "ready" });
  });

  it("still reads it again soon when the PC's clock went back in between", async () => {
    const connection = await openedKnown();
    const lose = (stream: number, sequence: number) => connection.streams[stream]!.emit({ kind: "text-delta", sequence, target: "message", id: "m9", offset: 40, chunk: "lost before this" });
    lose(0, 2);
    await vi.waitFor(() => expect(connection.streams).toHaveLength(2));
    connection.streams[1]!.emit({ kind: "snapshot", snapshotSequence: 5, projection: { thread: { id: "t1" } } });
    // An hour back, as a clock set right after a sleep: the next read waits two seconds at most, not the hour.
    vi.spyOn(Date, "now").mockReturnValue(Date.now() - 3_600_000);
    lose(1, 6);
    await vi.waitFor(() => expect(connection.streams).toHaveLength(3), 4_000);
    vi.restoreAllMocks();
  });

  it("says a stream that breaks from the first as the link's error, and is ready when it comes back", async () => {
    const connection = await opened();
    for (const index of [0, 1, 2]) {
      expect(link()).toEqual({ state: "connecting" });
      connection.streams[index].fail(new Error("cannot read the request"));
      await vi.waitFor(() => expect(connection.streams).toHaveLength(index + 2), 3000);
    }
    expect(link()).toEqual({ state: "error", message: "cannot read the request" });
    connection.streams[3].emit(SNAPSHOT);
    expect(link()).toEqual({ state: "ready" });
  });

  it("says nothing of a stream that ended because the connection did", async () => {
    const connection = await openedKnown();
    connection.fireClose();
    connection.streams[0].fail(new Error("socket gone"));
    await flush();
    expect(chat().errors).toEqual([]);
  });

  it("sets the link to missing, with the path, when the engine is not installed", async () => {
    mocks.ensureEngine.mockRejectedValue(new Error("engine-missing: C:/x/t3.exe"));
    session.openChat("n1", PAYLOAD);
    await vi.waitFor(() => expect(link()).toEqual({ state: "missing", path: "C:/x/t3.exe" }));
    expect(mocks.engineBindChat).not.toHaveBeenCalled();
  });

  it("says how far the engine is while it is being got, then that the chat connects", async () => {
    const { engineGetting } = await import("./getting");
    const engine = deferred<FakeConnection>();
    mocks.ensureEngine.mockReturnValue(engine.promise);
    session.openChat("n1", PAYLOAD);
    engineGetting.setState({ now: { step: "download", share: 0.4 } });
    expect(link()).toEqual({ state: "getting", step: "download", share: 0.4 });
    // A chat opened meanwhile reads the same.
    session.openChat("n2", PAYLOAD);
    expect(link("n2")).toEqual({ state: "getting", step: "download", share: 0.4 });
    expect(activities.agentActivityStore.getState().activities.n1).toBeUndefined();
    engineGetting.setState({ now: null });
    expect(link()).toEqual({ state: "connecting" });
    const connection = new FakeConnection();
    engine.resolve(connection);
    await vi.waitFor(() => expect(connection.streams.length).toBeGreaterThan(0));
  });

  it("says in words why the engine could not be got, and waits for Try again", async () => {
    for (const [why, words] of [
      ["offline", "This PC is offline, or cannot reach GitHub"],
      ["refused 404", "The download was refused (404)"],
      ["cut", "The download was cut"],
      ["wrong", "What came was not the engine: it was deleted"],
      ["room 1164", "There is not enough room on the disk: it needs 1164 MB"],
      ["disk C:/x: denied", "It could not be written on the disk: C:/x: denied"],
      ["something new", "something new"],
    ]) {
      mocks.ensureEngine.mockRejectedValueOnce(`engine-fetch: ${why}`);
      session.retryChat("n1", PAYLOAD);
      await vi.waitFor(() => expect(link()).toEqual({ state: "getFailed", reason: words }));
    }
    const calls = mocks.ensureEngine.mock.calls.length;
    await new Promise((resolve) => setTimeout(resolve, 1_200));
    expect(mocks.ensureEngine).toHaveBeenCalledTimes(calls);
    expect(statuses.terminalStatusStore.getState().statuses.n1).toEqual({ state: "stopped", unreached: true });
  });

  it("sets the link to error, with the engine's words, for any other failure", async () => {
    mocks.ensureEngine.mockRejectedValue(new Error("engine-failed: port in use"));
    session.openChat("n1", PAYLOAD);
    await vi.waitFor(() => expect(link()).toEqual({ state: "error", message: "port in use" }));

    mocks.ensureEngine.mockRejectedValue("a plain string");
    session.openChat("n2", PAYLOAD);
    await vi.waitFor(() => expect(link("n2")).toEqual({ state: "error", message: "a plain string" }));
  });

  it("sets the link to error when the project or the bind fails, and does not subscribe", async () => {
    const connection = new FakeConnection();
    mocks.ensureEngine.mockResolvedValue(connection);
    mocks.ensureProject.mockRejectedValueOnce(new Error("no project"));
    session.openChat("n1", PAYLOAD);
    await vi.waitFor(() => expect(link()).toEqual({ state: "error", message: "no project" }));

    mocks.engineBindChat.mockRejectedValueOnce(new Error("bind refused"));
    session.openChat("n2", PAYLOAD);
    await vi.waitFor(() => expect(link("n2")).toEqual({ state: "error", message: "bind refused" }));
    expect(connection.streams).toHaveLength(0);
  });

  it("reconnects by itself when the engine's connection closes: the words stay, and the thread is followed again", async () => {
    const connection = await openedKnown();
    connection.streams[0].emit(RUN_CREATED);
    const before = chat();
    const again = new FakeConnection();
    mocks.ensureEngine.mockResolvedValue(again);
    connection.fireClose("The engine stopped");
    expect(link()).toEqual({ state: "reconnecting" });
    expect(chat()).toBe(before);

    await vi.waitFor(() => expect(again.streams).toHaveLength(1));
    // Connected, but what the engine holds is not known yet: a message now could launch a thread it has.
    expect(link()).toEqual({ state: "reconnecting" });
    again.streams[0].emit(SNAPSHOT);
    expect(link()).toEqual({ state: "ready" });
    expect(chat().errors).toEqual([]);
    // Bound once: the engine's new key acts as the same node.
    expect(mocks.engineBindChat).toHaveBeenCalledTimes(1);
    await session.sendChat("n1", "hello");
    expect(again.dispatches("message.dispatch")).toEqual([expect.objectContaining({ text: "hello" })]);
  });

  it("sends nothing while it reconnects, and draws nothing: the text is the person's to send again", async () => {
    const connection = await openedKnown();
    mocks.ensureEngine.mockReturnValue(new Promise(() => undefined));
    connection.fireClose();
    await expect(session.sendChat("n1", "hello")).resolves.toBe(false);
    await expect(session.answerChat("n1", "r1", "accept")).resolves.toBe(false);
    expect(userTexts()).toEqual([]);
    expect(connection.calls).toEqual([]);
  });

  it("opens a new chat again after a loss, its thread still not launched", async () => {
    const connection = await openedNew();
    const again = new FakeConnection();
    mocks.ensureEngine.mockResolvedValue(again);
    connection.fireClose();
    await vi.waitFor(() => expect(again.streams).toHaveLength(1));
    again.streams[0].fail(NO_SUCH_THREAD);
    await vi.waitFor(() => expect(link()).toEqual({ state: "ready" }));
    await session.sendChat("n1", "hello");
    expect(again.launches()).toHaveLength(1);
  });

  it("sets up a chat lost while it was being set up, on the next connection", async () => {
    const connection = new FakeConnection();
    mocks.ensureEngine.mockResolvedValue(connection);
    mocks.ensureProject.mockReturnValueOnce(new Promise((_, reject) => connection.onClose(() => reject(new Error("closed")))));
    session.openChat("n1", PAYLOAD);
    await vi.waitFor(() => expect(mocks.ensureProject).toHaveBeenCalledTimes(1));
    const again = new FakeConnection();
    mocks.ensureEngine.mockResolvedValue(again);
    connection.fireClose();
    await vi.waitFor(() => expect(again.streams).toHaveLength(1));
    expect(link()?.state).not.toBe("error");
    // Bound beside the lookup on each connection, to the same thread.
    expect(mocks.engineBindChat.mock.calls).toEqual([
      ["n1", "t1", "C:/Work/App"],
      ["n1", "t1", "C:/Work/App"],
    ]);
  });

  it("says why the engine will not start, and is ready without a click once it does", async () => {
    mocks.ensureEngine.mockRejectedValueOnce(new Error("engine-failed: boom"));
    const connection = new FakeConnection();
    mocks.ensureEngine.mockResolvedValue(connection);
    const seen: (string | undefined)[] = [];
    store.chatStore.subscribe((state) => seen.push(state.links.n1?.state));
    session.openChat("n1", PAYLOAD);
    await vi.waitFor(() => expect(connection.streams).toHaveLength(1));
    connection.streams[0].emit(SNAPSHOT);
    // The error stays in view through the next try: no flicker back to Starting.
    expect(seen.filter((state, at) => state !== seen[at - 1])).toEqual(["connecting", "error", "ready"]);
  });

  it("says that the engine is of another version, and which", async () => {
    mocks.ensureEngine.mockRejectedValue(new Error("engine-version: found 0.2.0, needs 0.1.16"));
    session.openChat("n1", PAYLOAD);
    await vi.waitFor(() => expect(link()).toEqual({ state: "error", message: "The engine is not the version this dummyPlane needs (found 0.2.0, needs 0.1.16)" }));
  });

  it("says in words that another dummyPlane holds the engine, and waits for Retry", async () => {
    mocks.ensureEngine.mockRejectedValue(new Error("engine-owned: C:/data/engine/home"));
    session.openChat("n1", PAYLOAD);
    await vi.waitFor(() => expect(link()).toEqual({ state: "error", message: "Another dummyPlane is using the engine. Close it, then retry", told: true }));
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(mocks.ensureEngine).toHaveBeenCalledTimes(1);
  });

  it("opens again from the start on retry", async () => {
    mocks.ensureEngine.mockRejectedValueOnce(new Error("engine-missing: C:/x/t3.exe"));
    session.openChat("n1", PAYLOAD);
    await vi.waitFor(() => expect(link()?.state).toBe("missing"));

    const connection = new FakeConnection();
    mocks.ensureEngine.mockResolvedValue(connection);
    session.retryChat("n1", PAYLOAD);
    expect(link()).toEqual({ state: "connecting" });
    await vi.waitFor(() => expect(connection.streams).toHaveLength(1));
    connection.streams[0].emit(SNAPSHOT);
    await vi.waitFor(() => expect(link()).toEqual({ state: "ready" }));
    expect(mocks.ensureEngine).toHaveBeenCalledTimes(2);
  });
});

describe("missingEnginePath", () => {
  it("reads the path out of engine_start's error", async () => {
    const { missingEnginePath } = await import("./failedLink");
    expect(missingEnginePath(new Error("engine-missing: C:/x/t3.exe"))).toBe("C:/x/t3.exe");
    expect(missingEnginePath("engine-missing:   D:/Program Files/t3.exe \n")).toBe("D:/Program Files/t3.exe");
  });

  it("is null for any other failure", async () => {
    const { missingEnginePath } = await import("./failedLink");
    expect(missingEnginePath(new Error("engine-failed: boom"))).toBeNull();
    expect(missingEnginePath(undefined)).toBeNull();
  });
});

describe("sendChat", () => {
  it("never sends a command the app has its own place for, and empties the field (/resume)", async () => {
    const connection = await openedKnown();
    store.chatStore.getState().setDraft("n1", "/resume");
    await expect(session.sendDraft("n1")).resolves.toBe(true);
    expect(connection.dispatches("message.dispatch")).toEqual([]);
    expect(store.chatStore.getState().drafts.n1 ?? "").toBe("");
  });

  it("goes on with a thread the engine has already, its message sent as any other", async () => {
    const connection = await openedNew();
    const there = new EngineCallError("The thread was not launched", [{ _tag: "Fail", error: { cause: { name: "OrchestratorThreadAlreadyExistsError" } } }]);
    connection.respond = (tag) => (tag === "orchestration.launchThread" ? Promise.reject(there) : Promise.resolve(undefined));
    await expect(session.sendChat("n1", "Hello")).resolves.toBe(true);
    expect(connection.dispatches("message.dispatch")).toEqual([expect.objectContaining({ text: "Hello", messageId: (connection.launches()[0].initialMessage as { messageId: string }).messageId })]);
    expect(chat()).toMatchObject({ launched: true, errors: [] });
  });

  it("tells the agent dummyPlane stopped its turn, with whichever message comes first: what the person typed too", async () => {
    const connection = await openedKnown();
    owed.add("n1");
    store.chatStore.getState().setDraft("n1", "go on");
    await expect(session.sendDraft("n1")).resolves.toBe(true);
    await session.sendChat("n1", "and this");
    expect(connection.dispatches("message.dispatch").map(({ text }) => text)).toEqual(["NOTE\n\ngo on", "and this"]);
  });

  it("hands over another agent's line as that agent's word, the person's as theirs", async () => {
    const connection = await openedKnown();
    connection.streams[0].emit(RUN_CREATED);
    await session.sendChatLine("n1", "From the command bar");
    await session.sendChatLine("n1", "[dummyPlane] Storm reported", { by: "agent" });
    expect(connection.dispatches("message.dispatch").map(({ text, createdBy, creationSource }) => [text, createdBy, creationSource])).toEqual([
      ["From the command bar", "user", "web"],
      ["[dummyPlane] Storm reported", "agent", "mcp"],
    ]);
  });

  it("launches a chat of a worktree there, under the project of its main checkout", async () => {
    const worktree = { path: "C:/Work/App.worktrees/login", branch: "feat/login" };
    mocks.workplaceOf.mockResolvedValue({ project: "C:/Work/App", worktree });
    const connection = await openedNew();
    await session.sendChat("n1", "Hello");
    expect(mocks.ensureProject).toHaveBeenCalledExactlyOnceWith(connection, "C:/Work/App");
    expect(connection.launches()[0]).toMatchObject({ projectId: "p1", workspaceStrategy: { type: "existing_worktree", worktreePath: worktree.path, branch: worktree.branch } });
  });

  it("launches the thread with the first message, then subscribes to it again", async () => {
    const connection = await openedNew();

    await expect(session.sendChat("n1", "Hello\nsecond line")).resolves.toBe(true);

    expect(connection.launches()).toHaveLength(1);
    expect(connection.launches()[0]).toEqual({
      commandId: expect.any(String),
      threadId: "t1",
      projectId: "p1",
      title: "Hello",
      // A chat with no level of its own is told one: the engine would pick another by itself.
      modelSelection: { instanceId: "claudeAgent", model: "claude-sonnet-5-6", effort: "medium" },
      runtimeMode: "approval-required",
      interactionMode: "default",
      workspaceStrategy: { type: "root" },
      initialMessage: { messageId: expect.any(String), text: "Hello\nsecond line", attachments: [] },
    });
    const [message] = chat().entries;
    expect(message).toMatchObject({ kind: "message", role: "user", text: "Hello\nsecond line", pending: true });
    expect((connection.launches()[0].initialMessage as { messageId: string }).messageId).toBe(message.id);
    expect(connection.dispatches()).toEqual([]);

    expect(chat().launched).toBe(true);
    expect(connection.streams).toHaveLength(2);
    expect(connection.streams[1].tag).toBe("orchestration.subscribeThread");
    expect(connection.streams[1].payload).toEqual({ threadId: "t1", acceptTextDeltas: true });
  });

  it("keeps the level its card was given, on the node and in the engine", async () => {
    const connection = await openedNew();
    const cards = await import("@/store/nodes");
    cards.nodesStore.setState({ nodes: { n1: { workspaceId: "w1", kind: "terminal", payload: { ...PAYLOAD, engine: { ...PAYLOAD.engine!, effort: "low" } } } } });
    await session.sendChat("n1", "Hello");
    expect(connection.launches()[0].modelSelection).toMatchObject({ effort: "low" });
    expect(cards.terminalOf(cards.nodesStore.getState().nodes.n1)!.engine!.effort).toBe("low");
  });

  it("makes a message sent while the launch is pending wait, then dispatches it: never a second launch", async () => {
    const connection = await openedNew();
    const launch = deferred();
    connection.respond = (tag) => (tag === "orchestration.launchThread" ? launch.promise : Promise.resolve(undefined));

    const first = session.sendChat("n1", "one");
    const second = session.sendChat("n1", "two");
    await flush();
    expect(connection.launches()).toHaveLength(1);
    expect(connection.dispatches()).toEqual([]);
    // Both are drawn at once, the second waiting.
    expect(userTexts()).toEqual(["one", "two"]);

    launch.resolve();
    await expect(Promise.all([first, second])).resolves.toEqual([true, true]);

    expect(connection.launches()).toHaveLength(1);
    expect(connection.dispatches()).toEqual([
      {
        type: "message.dispatch",
        createdBy: "user",
        creationSource: "web",
        commandId: expect.any(String),
        threadId: "t1",
        messageId: chat().entries.find((entry) => entry.kind === "message" && entry.text === "two")?.id,
        text: "two",
        attachments: [],
        dispatchMode: { type: "queue_after_active" },
      },
    ]);
  });

  describe("with a mode picked while its thread is launched", () => {
    const card = () => cards.terminalOf(cards.nodesStore.getState().nodes.n1)!.engine!;
    let cards: typeof import("@/store/nodes");
    let picker: typeof import("./chatModePicker");
    let stop: () => void;
    const held = () => mocks.engineHoldChat.mock.calls.at(-1);

    /** A new chat in auto, its first message on its way, the kit and the launch as slow as the test wants. */
    async function launchingInAuto() {
      const [connection, kit, launch] = [await openedNew(), deferred<string>(), deferred()];
      mocks.chatKit.mockReturnValue(kit.promise);
      mocks.engineHoldChat.mockResolvedValue(undefined);
      connection.respond = (tag) => (tag === "orchestration.launchThread" ? launch.promise : Promise.resolve(undefined));
      cards = await import("@/store/nodes");
      picker = await import("./chatModePicker");
      cards.nodesStore.setState({ nodes: { n1: { workspaceId: "w1", kind: "terminal", payload: { ...PAYLOAD, engine: { ...PAYLOAD.engine!, mode: "auto" } } } } });
      stop = picker.installModeWatcher();
      const sent = session.sendChat("n1", "Go");
      await flush();
      return { connection, kit, launch, sent };
    }
    /** The thread as the engine says it once it is there, in the mode it was launched in. */
    const said = (connection: FakeConnection) => {
      const { runtimeMode, interactionMode } = connection.launches()[0];
      connection.streams.at(-1)!.emit({ kind: "snapshot", snapshotSequence: 1, projection: { thread: { id: "t1", runtimeMode, interactionMode }, runs: [{ id: "r1", ordinal: 1, status: "running" }] } });
    };
    afterEach(() => stop());

    it("starts in it when it comes before the launch itself, and holds the chat to nothing", async () => {
      const { connection, kit, launch, sent } = await launchingInAuto();
      await picker.setChatMode("n1", "plan");
      kit.resolve("claudeAgent");
      await flush();
      expect(connection.launches()[0]).toMatchObject({ runtimeMode: "approval-required", interactionMode: "plan" });
      launch.resolve();
      await expect(sent).resolves.toBe(true);
      said(connection);
      await flush();
      expect(card()).toMatchObject({ mode: "plan" });
      expect(card().next).toBeUndefined();
      expect(held()).toEqual(["t1", null]);
      expect(connection.dispatches()).toEqual([]);
    });

    it("is held to it when the thread has started in the one before, until it rests and takes it", async () => {
      const { connection, kit, launch, sent } = await launchingInAuto();
      kit.resolve("claudeAgent");
      await flush();
      expect(connection.launches()[0]).toMatchObject({ runtimeMode: "auto" });
      await picker.setChatMode("n1", "asks");
      // Before the engine has answered: its first call may come any moment.
      expect(held()).toEqual(["t1", "asks"]);
      launch.resolve();
      await expect(sent).resolves.toBe(true);
      said(connection);
      await flush();
      expect(card().next).toBe("asks");
      expect(held()).toEqual(["t1", "asks"]);
      // No run is ended for it.
      expect(connection.dispatches()).toEqual([]);
    });

    it("is the mode of its next try when the launch fails, and is held no more", async () => {
      const { connection, kit, launch, sent } = await launchingInAuto();
      kit.resolve("claudeAgent");
      await flush();
      await picker.setChatMode("n1", "asks");
      launch.reject(new Error("launch refused"));
      await expect(sent).resolves.toBe(false);
      await flush();
      expect(card()).toMatchObject({ mode: "asks" });
      expect(card().next).toBeUndefined();
      expect(held()).toEqual(["t1", null]);
      connection.respond = () => Promise.resolve(undefined);
      await expect(session.sendChat("n1", "Again")).resolves.toBe(true);
      expect(connection.launches()[1]).toMatchObject({ runtimeMode: "approval-required", interactionMode: "default" });
    });
  });

  it("dispatches, never launches, once a snapshot of the thread came", async () => {
    const connection = await openedKnown();

    await expect(session.sendChat("n1", "again")).resolves.toBe(true);

    expect(connection.launches()).toEqual([]);
    expect(connection.dispatches("message.dispatch")).toHaveLength(1);
    expect(connection.dispatches()[0]).toMatchObject({ text: "again", threadId: "t1", dispatchMode: { type: "queue_after_active" } });
  });

  it("dispatches after a snapshot that comes on the stream a launch opened", async () => {
    const connection = await openedNew();
    await session.sendChat("n1", "first");
    connection.streams[1].emit(SNAPSHOT);
    await session.sendChat("n1", "second");
    expect(connection.launches()).toHaveLength(1);
    expect(connection.dispatches()).toHaveLength(1);
  });

  it("sends nothing before the chat is open, or for a blank message", async () => {
    await expect(session.sendChat("n1", "hello")).resolves.toBe(false);
    const connection = await openedNew();
    await expect(session.sendChat("n1", "  \n ")).resolves.toBe(false);
    expect(connection.calls).toEqual([]);
    expect(userTexts()).toEqual([]);
  });

  it("takes a message back and says why when its launch fails, and launches again on the next", async () => {
    const connection = await openedNew();
    connection.respond = () => Promise.reject(new Error("launch refused"));

    await expect(session.sendChat("n1", "hello")).resolves.toBe(false);
    expect(userTexts()).toEqual([]);
    expect(chat().errors).toEqual(["launch refused"]);
    expect(chat().launched).toBe(false);

    connection.respond = () => Promise.resolve(undefined);
    await expect(session.sendChat("n1", "hello")).resolves.toBe(true);
    expect(connection.launches()).toHaveLength(2);
    expect(userTexts()).toEqual(["hello"]);
  });

  it("keeps the account a chat starts on, the profile new agents start with when it names none", async () => {
    const { accountsStore } = await import("@/accounts/store");
    const { nodesStore, terminalOf } = await import("@/store/nodes");
    accountsStore.setState({ active: "work" });
    nodesStore.setState({ nodes: { n1: { workspaceId: "w1", kind: "terminal", payload: PAYLOAD } } });
    try {
      await openedNew();
      await session.sendChat("n1", "Hello");
      expect(terminalOf(nodesStore.getState().nodes.n1)?.accountId).toBe("work");
    } finally {
      accountsStore.setState({ active: null });
    }
  });

  it("launches nothing without its kit, and gives the message back with the reason", async () => {
    const connection = await openedNew();
    mocks.chatKit.mockRejectedValue(new Error("engine-failed: the chat's choices: its plugin is gone"));
    await expect(session.sendChat("n1", "hello")).resolves.toBe(false);
    expect(connection.launches()).toEqual([]);
    expect(userTexts()).toEqual([]);
    expect(chat().errors).toEqual(["engine-failed: the chat's choices: its plugin is gone"]);
  });

  it("says in the chat what its choices lack, and gives the message back", async () => {
    const connection = await openedNew();
    mocks.chatKit.mockRejectedValue(new Error('engine-choices: {"missing":[{"kind":"skill","name":"review"}],"why":null}'));
    await expect(session.sendChat("n1", "hello")).resolves.toBe(false);
    expect(connection.launches()).toEqual([]);
    expect(chat().errors[0]).toContain('the skill "review"');
    const { refusals } = await import("./together/choices");
    expect(refusals.getState().byNode.n1?.missing).toEqual([{ kind: "skill", name: "review" }]);
  });

  it("takes a message back and says why when its dispatch fails", async () => {
    const connection = await openedKnown();
    connection.respond = () => Promise.reject(new Error("dispatch refused"));
    await expect(session.sendChat("n1", "hello")).resolves.toBe(false);
    expect(userTexts()).toEqual([]);
    expect(chat().errors).toEqual(["dispatch refused"]);
  });

  it("says nothing in the chat of another agent's line that was refused, only to its sender", async () => {
    const connection = await openedKnown();
    connection.respond = () => Promise.reject(new Error("dispatch refused"));
    await expect(session.sendChatLine("n1", "hello", { by: "agent" })).rejects.toThrow();
    expect(userTexts()).toEqual([]);
    expect(chat().errors).toEqual([]);
  });

  it("takes an error away when the person closes it, or when a later message goes", async () => {
    const connection = await openedKnown();
    const answers = connection.respond;
    connection.respond = () => Promise.reject(new Error("dispatch refused"));
    await session.sendChat("n1", "hello");
    session.clearErrors("n1");
    expect(chat().errors).toEqual([]);
    await session.sendChat("n1", "hello");
    connection.respond = answers;
    await session.stopChat("n1", "person");
    await expect(session.command("n1", { type: "thread.test" })).resolves.toBe(true);
    expect(chat().errors).toEqual([]);
  });
});

describe("the kit of a turn", () => {
  const onKit = (instanceId: string) => ({ kind: "snapshot", snapshotSequence: 1, projection: { thread: { id: "t1", modelSelection: { instanceId, model: "m" } } } });

  async function openedOn(instanceId: string): Promise<FakeConnection> {
    const { nodesStore } = await import("@/store/nodes");
    nodesStore.setState({ nodes: { n1: { workspaceId: "w", kind: "terminal", payload: { ...PAYLOAD, engine: { ...PAYLOAD.engine!, instance: instanceId, launched: true } } } } as never });
    const connection = await opened();
    connection.streams[0].emit(onKit(instanceId));
    await vi.waitFor(() => expect(link()).toEqual({ state: "ready" }));
    return connection;
  }

  it("is asked for what the folder holds now, and the chat stays on its own while that is the same", async () => {
    const connection = await openedOn("dp-1");
    mocks.turnKit.mockResolvedValue("dp-1");
    await expect(session.sendChat("n1", "hello")).resolves.toBe(true);
    expect(mocks.turnKit).toHaveBeenCalledWith(connection, "n1", "dp-1", "C:/Work/App", true);
    expect(connection.dispatches("provider.switch")).toEqual([]);
    expect(connection.dispatches("message.dispatch")).toHaveLength(1);
  });

  it("has a chat at rest moved before its message when something there waits for the user", async () => {
    const connection = await openedOn("dp-1");
    mocks.turnKit.mockResolvedValue("dp-held");
    await expect(session.sendChat("n1", "hello")).resolves.toBe(true);
    expect(connection.dispatches().map(({ type }) => type)).toEqual(["provider.switch", "message.dispatch"]);
    expect(connection.dispatches("provider.switch")[0]).toMatchObject({ threadId: "t1", modelSelection: { instanceId: "dp-held" } });
    const { nodesStore, terminalOf } = await import("@/store/nodes");
    expect(terminalOf(nodesStore.getState().nodes.n1)?.engine?.instance).toBe("dp-held");
  });

  it("never moves a chat whose turn began while its kit was asked for: the move would cut that turn", async () => {
    const connection = await openedOn("dp-1");
    const kit = deferred();
    mocks.turnKit.mockImplementationOnce(async () => {
      await kit.promise;
      return "dp-held";
    });
    const line = session.sendChatLine("n1", "Your board: nothing changed", { by: "agent" });
    await flush();
    // Another message began a turn meanwhile.
    connection.streams[0].emit(RUN_CREATED);
    kit.resolve();
    await expect(line).resolves.toBeUndefined();
    expect(connection.dispatches("provider.switch")).toEqual([]);
    expect(connection.dispatches("message.dispatch")).toHaveLength(1);
    const { nodesStore, terminalOf } = await import("@/store/nodes");
    // It stays on its own kit, which the next turn at rest moves.
    expect(terminalOf(nodesStore.getState().nodes.n1)?.engine?.instance).toBe("dp-1");
  });

  it("leaves a chat at work on what it started with", async () => {
    const connection = await openedOn("dp-1");
    connection.streams[0].emit(RUN_CREATED);
    await expect(session.sendChat("n1", "more")).resolves.toBe(true);
    expect(mocks.turnKit).not.toHaveBeenCalled();
    expect(connection.dispatches().map(({ type }) => type)).toEqual(["message.dispatch"]);
  });

  it("sends nothing when the kit cannot be had, and says why", async () => {
    const connection = await openedOn("dp-1");
    mocks.turnKit.mockRejectedValue(new Error("engine-failed: the chat's kit: no room"));
    await expect(session.sendChat("n1", "hello")).resolves.toBe(false);
    expect(connection.dispatches()).toEqual([]);
    expect(chat().errors).toEqual(["engine-failed: the chat's kit: no room"]);
    // A line handed to it, and a held queue let go, start a turn too.
    await expect(session.kitReady("n1")).rejects.toThrow("no room");
    await expect(session.turnReady("n1")).resolves.toBe(false);
  });
});

describe("a message that would run without a check nobody decided on", () => {
  const PLACE = { projectId: "p1", folder: "C:/Work/App", program: "claude", message: true };
  const onKit = { kind: "snapshot", snapshotSequence: 1, projection: { thread: { id: "t1", modelSelection: { instanceId: "dp-1", model: "m" } } } };

  /** A chat whose check waits until the person `answer`s: `asked` hears the question. */
  async function withCheck(launched: boolean, answer: () => Promise<"start" | "cancelled">) {
    const { nodesStore } = await import("@/store/nodes");
    const { workspacesStore } = await import("@/store/workspaces");
    const { answerStartsWith } = await import("@/agents/startQuestion");
    const { Undecided } = await import("./undecided");
    nodesStore.setState({ nodes: { n1: { workspaceId: "w", kind: "terminal", payload: { ...PAYLOAD, engine: { ...PAYLOAD.engine!, instance: "dp-1", launched } } } } as never });
    workspacesStore.setState({ workspaces: [{ id: "w", projectId: "p1" }] as never });
    const asked = vi.fn(answer);
    answerStartsWith(asked);
    // As `engine.ts` does: refused for the person's message alone, what is undecided left as it is.
    mocks.turnKit.mockImplementation(async (...args: unknown[]) => {
      if (args[4]) throw new Undecided();
      return "dp-held";
    });
    mocks.chatKit.mockImplementation(async (...args: unknown[]) => {
      if (args[5]) throw new Undecided();
      return "dp-held";
    });
    const connection = await opened();
    if (launched) connection.streams[0].emit(onKit);
    else connection.streams[0].fail(NO_SUCH_THREAD);
    await vi.waitFor(() => expect(link()).toEqual({ state: "ready" }));
    return { connection, asked };
  }

  it("is held until the person answers, then goes once, whatever still waits", async () => {
    const question = deferred<"start" | "cancelled">();
    const { connection, asked } = await withCheck(true, () => question.promise);
    const sent = session.sendChat("n1", "hello");
    await vi.waitFor(() => expect(asked).toHaveBeenCalledWith(PLACE));
    expect(connection.dispatches()).toEqual([]);
    question.resolve("start");
    await expect(sent).resolves.toBe(true);
    expect(asked).toHaveBeenCalledOnce();
    expect(connection.dispatches().map(({ type }) => type)).toEqual(["provider.switch", "message.dispatch"]);
  });

  it("written in a browser that was removed meanwhile is not sent, whatever is answered", async () => {
    const { connection } = await withCheck(true, async () => "start");
    const ids = { messageId: "m", commandId: "c" };
    const stays = vi.fn(async () => false);
    await expect(session.sendWords("n1", "hello", ids, { name: "Chrome", stays })).resolves.toBe(false);
    expect(connection.dispatches("message.dispatch")).toEqual([]);
    stays.mockResolvedValue(true);
    await expect(session.sendWords("n1", "hello", ids, { name: "Chrome", stays })).resolves.toBe(true);
    expect(connection.dispatches("message.dispatch")).toHaveLength(1);
  });

  it("is back in the field when they give up, with its files, and nothing is called a failure", async () => {
    const { connection } = await withCheck(true, async () => "cancelled");
    const file = { type: "image", id: "f1", name: "shot.png", mimeType: "image/png", sizeBytes: 3 } as never;
    store.chatStore.getState().setSending("n1", { ...store.sendingOf("n1"), field: { ...store.sendingOf("n1").field, text: "hello" } });
    store.chatStore.getState().setFiles("n1", [{ id: "f1", name: "shot.png", size: 3, state: "ready", sent: file }] as never);
    await expect(session.sendDraft("n1")).resolves.toBe(false);
    expect(connection.dispatches()).toEqual([]);
    expect(store.sendingOf("n1").field.text).toBe("hello");
    expect(store.chatStore.getState().files.n1).toHaveLength(1);
    expect(store.sendingOf("n1").sent).toEqual([]);
    expect(userTexts()).toEqual([]);
    expect(chat().errors).toEqual([]);
  });

  it("is held before it launches its chat too, which is launched once", async () => {
    const answers: ("start" | "cancelled")[] = ["cancelled", "start"];
    const { connection, asked } = await withCheck(false, async () => answers.shift()!);
    await expect(session.sendChat("n1", "hello")).resolves.toBe(false);
    expect(connection.launches()).toEqual([]);
    expect(chat().errors).toEqual([]);
    await expect(session.sendChat("n1", "hello")).resolves.toBe(true);
    expect(asked).toHaveBeenCalledTimes(2);
    expect(connection.launches()).toHaveLength(1);
  });

  it("lets an agent's line go, unasked, also while the person is being asked", async () => {
    const question = deferred<"start" | "cancelled">();
    const { connection, asked } = await withCheck(true, () => question.promise);
    await expect(session.sendChatLine("n1", "from an agent", { by: "agent" })).resolves.toBeUndefined();
    expect(asked).not.toHaveBeenCalled();
    const sent = session.sendChat("n1", "hello");
    await vi.waitFor(() => expect(asked).toHaveBeenCalledOnce());
    await expect(session.kitReady("n1")).resolves.toBeUndefined();
    await expect(session.sendChatLine("n1", "another", { by: "agent" })).resolves.toBeUndefined();
    expect(connection.dispatches("message.dispatch").map(({ text }) => text)).toEqual(["from an agent", "another"]);
    question.resolve("cancelled");
    await expect(sent).resolves.toBe(false);
    expect(asked).toHaveBeenCalledOnce();
  });

  it("does not refuse an agent's line that came while the person's kit was read, nor lets that one's go unasked", async () => {
    const { asked } = await withCheck(true, async () => "cancelled");
    const { Undecided } = await import("./undecided");
    const first = deferred();
    mocks.turnKit.mockImplementationOnce(async () => {
      await first.promise;
      throw new Undecided();
    });
    const person = session.sendChat("n1", "hello");
    const line = session.sendChatLine("n1", "from an agent", { by: "agent" });
    await flush();
    first.resolve();
    await expect(line).resolves.toBeUndefined();
    await expect(person).resolves.toBe(false);
    expect(asked).toHaveBeenCalledOnce();
  });

  it("lets a loop's words go unasked, as nobody may be there", async () => {
    const { connection, asked } = await withCheck(true, async () => "cancelled");
    await expect(session.sendChatLine("n1", "check the queue", { unattended: true })).resolves.toBeUndefined();
    expect(asked).not.toHaveBeenCalled();
    expect(connection.dispatches("message.dispatch")[0]).toMatchObject({ text: "check the queue", createdBy: "user" });
  });

  it("leaves a chat at work as it is, with no question", async () => {
    const { connection, asked } = await withCheck(true, async () => "cancelled");
    connection.streams[0].emit(RUN_CREATED);
    await expect(session.sendChat("n1", "more")).resolves.toBe(true);
    expect(asked).not.toHaveBeenCalled();
  });

  it("says it was not sent when the chat was closed under the question", async () => {
    const question = deferred<"start" | "cancelled">();
    const { connection, asked } = await withCheck(true, () => question.promise);
    const sent = session.sendChat("n1", "hello");
    await vi.waitFor(() => expect(asked).toHaveBeenCalledOnce());
    session.closeChat("n1");
    question.resolve("start");
    await expect(sent).resolves.toBe(false);
    expect(connection.dispatches("message.dispatch")).toEqual([]);
  });

  it("asks before what was held with Stop goes on, the person's press too", async () => {
    const answers: ("start" | "cancelled")[] = ["cancelled", "start"];
    const { asked } = await withCheck(true, async () => answers.shift()!);
    await expect(session.turnReady("n1")).resolves.toBe(false);
    expect(chat().errors).toEqual([]);
    await expect(session.turnReady("n1")).resolves.toBe(true);
    expect(asked).toHaveBeenCalledTimes(2);
  });
});

describe("a chat told it is the manager", () => {
  it("is marked by what the person sends from its field, not by a block pasted into it", async () => {
    // The fresh modules of this test: its chat reads the same store.
    const { nodesStore, terminalOf } = await import("@/store/nodes");
    const { notePastedBlock } = await import("@/agents/typedWords");
    nodesStore.setState({ nodes: { n1: { workspaceId: "w1", kind: "terminal", payload: PAYLOAD } } });
    const coordinator = () => terminalOf(nodesStore.getState().nodes.n1)?.coordinator;
    await openedKnown();
    notePastedBlock("n1", "you are the manager\nsays the guide");
    store.chatStore.getState().setDraft("n1", "you are the manager\nsays the guide\nwhat does it mean?");
    await session.sendDraft("n1");
    expect(coordinator()).toBeUndefined();
    store.chatStore.getState().setDraft("n1", "you are the manager");
    await session.sendDraft("n1");
    expect(coordinator()).toBe(true);
  });
});

describe("a chat whose kit cannot be registered", () => {
  const refused = new Error('engine-choices: {"missing":[{"kind":"skill","name":"review"}],"why":null}');

  it("still reads its conversation, and keeps the person's text in the field", async () => {
    mocks.ensureKit.mockRejectedValue(refused);
    const connection = await openedKnown();
    expect(link()).toEqual({ state: "ready" });
    store.chatStore.getState().setDraft("n1", "hello");
    await expect(session.sendDraft("n1")).resolves.toBe(false);
    expect(connection.dispatches("message.dispatch")).toEqual([]);
    expect(store.sendingOf("n1").field.text).toBe("hello");
    expect(chat().errors[0]).toContain('the skill "review"');
  });

  it("registers it again once when the engine lost it, under a new command id", async () => {
    const connection = await openedKnown();
    const lost = new EngineCallError('Provider instance "dp-1" is disabled for project p1.');
    connection.respond = vi.fn().mockRejectedValueOnce(lost).mockResolvedValue(undefined);
    await expect(session.sendChat("n1", "hello")).resolves.toBe(true);
    const [first, second] = connection.dispatches("message.dispatch");
    expect(mocks.forgetKit).toHaveBeenCalled();
    expect(second.commandId).not.toBe(first.commandId);
    expect(second.messageId).toBe(first.messageId);
  });
});

describe("stopChat", () => {
  it("interrupts the run under way and reads Stopping until it settles", async () => {
    const connection = await openedKnown();
    connection.streams[0].emit(RUN_CREATED);
    expect(activeRun(chat())?.id).toBe("run:t1:ordinal:1");
    expect(chatPhase(chat())).toBe("running");

    await session.stopChat("n1", "person");

    expect(connection.dispatches("run.interrupt")).toEqual([
      { type: "run.interrupt", commandId: expect.any(String), threadId: "t1", runId: "run:t1:ordinal:1", holdQueue: true },
    ]);
    expect(chatPhase(chat())).toBe("stopping");

    connection.streams[0].emit({ kind: "event", sequence: 3, event: { type: "run.updated", payload: { id: "run:t1:ordinal:1", status: "interrupted" } } });
    expect(chatPhase(chat())).toBe("interrupted");
  });

  it("goes back to running, with the error said, when the stop does not reach the engine", async () => {
    const connection = await openedKnown();
    connection.streams[0].emit(RUN_CREATED);
    connection.respond = () => Promise.reject(new Error("stop refused"));

    await session.stopChat("n1", "person");

    expect(chatPhase(chat())).toBe("running");
    expect(chat().errors).toEqual(["stop refused"]);
  });

  it("does nothing when no run is under way", async () => {
    const connection = await openedKnown();
    await session.stopChat("n1", "person");
    expect(connection.calls).toEqual([]);
  });
});

describe("a message for a chat whose agent is being ended after its report", () => {
  const read = { providerSessions: [{ id: "s1", status: "ready" }], providerThreads: [{ id: "pt", driver: "claudeAgent", nativeThreadRef: { nativeId: "claude-1" } }], runs: [] };

  it.each<[string, () => Promise<unknown>, boolean]>([
    ["the person's, in its card", () => session.sendChat("n1", "Go on"), true],
    ["another agent's", () => session.sendChatLine("n1", "Go on", { by: "agent" }), true],
    ["the Chat view's or a browser page's, at the gate", () => session.turnReady("n1"), false],
  ])("%s, waits until it has ended, then goes, once", async (_whose, say, sends) => {
    const live = deferred<boolean>();
    mocks.claudeSessionLive.mockReturnValue(live.promise);
    const { endAgent } = await import("./endAgent");
    const connection = await openedKnown();
    connection.respond = (tag) => Promise.resolve(tag === "orchestration.getThreadProjection" ? read : undefined);
    const ending = endAgent(connection, "n1", "t1", () => true);
    await vi.waitFor(() => expect(connection.dispatches("provider-session.detach")).toHaveLength(1));

    let gone = false;
    const said = say().then(() => (gone = true));
    await flush();
    expect(gone).toBe(false);
    expect(connection.dispatches("message.dispatch")).toHaveLength(0);

    live.resolve(false);
    await Promise.all([ending, said]);
    expect(connection.dispatches("message.dispatch")).toHaveLength(sends ? 1 : 0);
    // Its message may still be on its way: the agent it starts is not ended.
    await expect(endAgent(connection, "n1", "t1", () => true)).resolves.toBe("held");
  });
});

describe("restartChat", () => {
  it("ends its agent's open sessions at rest, and stops no run: the next message starts one anew", async () => {
    const connection = await openedKnown();
    connection.respond = (tag) => Promise.resolve(tag === "orchestration.getThreadProjection" ? { providerSessions: [{ id: "s1", status: "ready" }, { id: "s2", status: "stopped" }] } : undefined);
    await expect(session.restartChat("n1")).resolves.toBe(true);
    expect(connection.dispatches().map((sent) => sent.type)).toEqual(["provider-session.detach"]);
    expect(connection.dispatches("provider-session.detach")).toEqual([{ type: "provider-session.detach", commandId: expect.any(String), threadId: "t1", providerSessionId: "s1" }]);
  });

  it("restarts nothing while a run is under way: Stop comes first", async () => {
    const connection = await openedKnown();
    connection.streams[0].emit(RUN_CREATED);
    expect(session.restartable("n1")).toBe(false);
    await expect(session.restartChat("n1")).resolves.toBe(false);
    expect(connection.dispatches()).toEqual([]);
  });

  it("says in the chat why, when the engine refuses", async () => {
    const connection = await openedKnown();
    connection.respond = () => Promise.reject(new Error("detach refused"));
    await expect(session.restartChat("n1")).resolves.toBe(false);
    expect(chat().errors).toEqual(["detach refused"]);
  });
});

describe("answerChat", () => {
  it("sends Allow as accept and Deny as decline", async () => {
    const connection = await openedKnown();

    await expect(session.answerChat("n1", "req-1", "accept")).resolves.toBe(true);
    await expect(session.answerChat("n1", "req-2", "decline")).resolves.toBe(true);

    expect(connection.dispatches("runtime-request.respond")).toEqual([
      { type: "runtime-request.respond", commandId: expect.any(String), threadId: "t1", requestId: "req-1", decision: "accept" },
      { type: "runtime-request.respond", commandId: expect.any(String), threadId: "t1", requestId: "req-2", decision: "decline" },
    ]);
  });

  it("is false, with the error said in the chat, when the answer does not reach the engine", async () => {
    const connection = await openedKnown();
    connection.respond = () => Promise.reject(new Error("answer refused"));
    await expect(session.answerChat("n1", "req-1", "accept")).resolves.toBe(false);
    expect(chat().errors).toEqual(["answer refused"]);
  });

  it("is false for a chat that is not open", async () => {
    await expect(session.answerChat("n9", "req-1", "accept")).resolves.toBe(false);
  });
});

describe("a chat the engine no longer has", () => {
  const card = async (engine: object) => {
    const { nodesStore } = await import("@/store/nodes");
    nodesStore.setState({ nodes: { n1: { workspaceId: "w1", kind: "terminal", payload: { ...PAYLOAD, engine: { ...PAYLOAD.engine!, ...engine } } } } });
    return () => (nodesStore.getState().nodes.n1.payload as TerminalPayload).engine;
  };

  it("is remembered as launched once the engine said it has it", async () => {
    const engine = await card({});
    await openedNew();
    expect(engine()).not.toHaveProperty("launched");
    await session.sendChat("n1", "Hello");
    const { engineLink } = await import("./link");
    (engineLink.connection as unknown as FakeConnection).streams[1].emit(SNAPSHOT);
    expect(engine()).toMatchObject({ threadId: "t1", launched: true });
  });

  it("reads as gone when its card comes back after a delete, and launches nothing", async () => {
    await card({ launched: true });
    const connection = await opened();
    connection.streams[0].fail(NO_SUCH_THREAD);
    await vi.waitFor(() => expect(link()).toEqual({ state: "gone" }));
    await expect(session.sendChat("n1", "Hello")).resolves.toBe(false);
    expect(connection.launches()).toEqual([]);
  });

  describe("started from the Chat view's page, whose card stands before the engine has the thread", () => {
    const early = async () => {
      const { expectThread } = await import("./comingThreads");
      const { shellStore } = await import("./roster");
      const came = expectThread("t1");
      await card({ launched: true });
      const connection = await opened();
      connection.streams[0].fail(NO_SUCH_THREAD);
      await flush();
      return { connection, came, arrives: () => shellStore.setState(({ shell }) => ({ shell: { ...shell, records: { ...shell.records, t1: { id: "t1" } } } }) as never) };
    };

    it("waits for it, and follows it once it is there: never a deleted chat", async () => {
      const { connection, came, arrives } = await early();
      expect(link()).toEqual({ state: "connecting" });
      came(true);
      expect(connection.streams).toHaveLength(1);
      arrives();
      await vi.waitFor(() => expect(connection.streams).toHaveLength(2));
      connection.streams[1].emit(SNAPSHOT);
      expect(link()).toEqual({ state: "ready" });
    });

    it("forgives one answer that was on its way when the thread came; the next is a deleted chat's", async () => {
      const { connection, came, arrives } = await early();
      came(true);
      arrives();
      await vi.waitFor(() => expect(connection.streams).toHaveLength(2));
      connection.streams[1].fail(NO_SUCH_THREAD);
      await vi.waitFor(() => expect(connection.streams).toHaveLength(3));
      expect(link()).toEqual({ state: "connecting" });
      connection.streams[2].fail(NO_SUCH_THREAD);
      await vi.waitFor(() => expect(link()).toEqual({ state: "gone" }));
    });

    it("says at once that it was deleted, once it was there", async () => {
      const { connection, came, arrives } = await early();
      came(true);
      arrives();
      await vi.waitFor(() => expect(connection.streams).toHaveLength(2));
      connection.streams[1].emit(SNAPSHOT);
      connection.streams[1].emit({ kind: "event", sequence: 5, event: { type: "thread.deleted", payload: { id: "t1" } } });
      expect(link()).toEqual({ state: "gone" });
    });

    it("reads as gone when the launch was refused, as nothing comes of it", async () => {
      const { connection, came } = await early();
      came(false);
      await vi.waitFor(() => expect(connection.streams).toHaveLength(2));
      connection.streams[1].fail(NO_SUCH_THREAD);
      await vi.waitFor(() => expect(link()).toEqual({ state: "gone" }));
    });
  });

  it("reads as gone the moment it is deleted, and stays so through a lost connection", async () => {
    const connection = await openedKnown();
    connection.streams[0].emit({ kind: "event", sequence: 5, event: { type: "thread.deleted", payload: { id: "t1", deletedAt: "2026-12-20" } } });
    expect(link()).toEqual({ state: "gone" });
    const next = new FakeConnection();
    mocks.ensureEngine.mockResolvedValue(next);
    connection.fireClose();
    const { engineLink } = await import("./link");
    await vi.waitFor(() => expect(engineLink.connection).toBe(next), { timeout: 5_000 });
    await flush();
    expect([link(), next.streams]).toEqual([{ state: "gone" }, []]);
  });
});

describe("closeChat", () => {
  it("stops the run under way: no agent goes on working for a node that is gone", async () => {
    const connection = await openedKnown();
    connection.streams[0].emit(RUN_CREATED);
    await vi.waitFor(() => expect(activeRun(chat())?.id).toBe("run:t1:ordinal:1"));

    session.closeChat("n1");

    await vi.waitFor(() => expect(stops(connection)).toEqual([{ type: "thread.stop", commandId: expect.any(String), threadId: "t1" }]));
  });

  const stops = (connection: FakeConnection) => connection.dispatches("thread.stop");

  it("stops what a chat that looks idle left at work: a command in the background, a run not told yet", async () => {
    const connection = await openedNew();
    await session.sendChat("n1", "work long");
    session.closeChat("n1");
    await vi.waitFor(() => expect(stops(connection)).toHaveLength(1));
  });

  it("ends the agent's open sessions after the stop, and with them what it left in the background", async () => {
    const connection = await openedKnown();
    const sessions = [{ id: "s1", status: "ready" }, { id: "s2", status: "stopped" }];
    connection.respond = (tag) => Promise.resolve(tag === "orchestration.getThreadProjection" ? { thread: { id: "t1" }, providerSessions: sessions } : undefined);
    session.closeChat("n1");
    const ended = () => connection.dispatches("provider-session.detach").map((detach) => detach.providerSessionId);
    await vi.waitFor(() => expect(ended()).toEqual(["s1"]));
    expect(connection.dispatches().map((sent) => sent.type)).toEqual(["thread.stop", "provider-session.detach"]);
  });

  it("ends no session of a chat an undo brought back meanwhile", async () => {
    const connection = await openedKnown();
    const read = deferred<unknown>();
    connection.respond = (tag) => (tag === "orchestration.getThreadProjection" ? read.promise : Promise.resolve(undefined));
    session.closeChat("n1");
    await vi.waitFor(() => expect(stops(connection)).toHaveLength(1));
    session.openChat("n1", PAYLOAD);
    read.resolve({ providerSessions: [{ id: "s1", status: "ready" }] });
    await flush();
    expect(connection.dispatches("provider-session.detach")).toEqual([]);
  });

  it("stops the agent of a first message still on its way, once the engine has the thread", async () => {
    const connection = await openedNew();
    const launch = deferred<unknown>();
    connection.respond = (tag) => (tag === "orchestration.launchThread" ? launch.promise : Promise.resolve(undefined));
    void session.sendChat("n1", "work long");
    await vi.waitFor(() => expect(connection.launches()).toHaveLength(1));
    session.closeChat("n1");
    await flush();
    expect(stops(connection)).toEqual([]);
    launch.resolve({ threadId: "t1" });
    await vi.waitFor(() => expect(stops(connection)).toHaveLength(1));
  });

  it.each([
    ["stops it once on the next connection when the engine is out of reach", false],
    ["stops nothing when an undo brought the node back before the engine heard of its end", true],
  ])("%s", async (_, back) => {
    const connection = await openedKnown();
    const next = new FakeConnection();
    mocks.ensureEngine.mockResolvedValue(next);
    connection.fireClose();
    session.closeChat("n1");
    if (back) session.openChat("n1", PAYLOAD);
    const { engineLink } = await import("./link");
    await vi.waitFor(() => expect(engineLink.connection).toBe(next), { timeout: 5_000 });
    await flush();
    expect([stops(connection).length, stops(next).length]).toEqual([0, back ? 0 : 1]);
  });

  it("says nothing of a chat that was never launched, and stops one nobody opened here", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const connection = await openedNew();
    connection.respond = () => Promise.reject(NO_SUCH_THREAD);
    session.closeChat("n1");
    await vi.waitFor(() => expect(stops(connection)).toHaveLength(1));
    await flush();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
    const { nodesStore } = await import("@/store/nodes");
    nodesStore.setState({ nodes: { n2: { workspaceId: "w1", kind: "terminal", payload: { ...PAYLOAD, engine: { threadId: "t2", model: "m" } } } } });
    session.closeChat("n2");
    await vi.waitFor(() => expect(stops(connection).map((stop) => stop.threadId)).toEqual(["t1", "t2"]));
  });

  it("cancels the stream, unbinds the node and drops what the engine said, keeping what was written", async () => {
    const connection = await openedKnown();
    store.chatStore.getState().setDraft("n1", "half a thought");
    expect(store.chatStore.getState().chats.n1).toBeDefined();

    session.closeChat("n1");

    expect(connection.streams[0].cancel).toHaveBeenCalledTimes(1);
    expect(mocks.engineUnbindChat).toHaveBeenCalledExactlyOnceWith("n1");
    const state = store.chatStore.getState();
    expect(state.chats.n1).toBeUndefined();
    expect(state.links.n1).toBeUndefined();
    expect(state.drafts.n1).toBe("half a thought");
    await expect(session.sendChat("n1", "hello")).resolves.toBe(false);
  });

  it("gives an Undo back what was typed, and a message that was not sent, drawn as before", async () => {
    await openedKnown();
    store.chatStore.getState().setSending("n1", { field: { text: "the next one" }, sent: [{ messageId: "m1", commandId: "c1", text: "not gone", state: "failed" }] });

    session.closeChat("n1");
    session.openChat("n1", PAYLOAD);

    expect(store.chatStore.getState().drafts.n1).toBe("the next one");
    expect(store.chatOf("n1").entries.filter((entry) => entry.kind === "message" && entry.unsent).map((entry) => entry.id)).toEqual(["m1"]);
  });

  it("leaves a message that was on its way for the engine to judge", async () => {
    await openedKnown();
    store.chatStore.getState().setSending("n1", { field: { text: "" }, sent: [{ messageId: "m1", commandId: "c1", text: "on its way", state: "sending" }] });

    session.closeChat("n1");

    expect(store.chatStore.getState().outbox.n1!.sent.map((message) => message.state)).toEqual(["cut"]);
  });

  it("lets the engine's late news of a closed chat change nothing", async () => {
    const connection = await openedKnown();
    session.closeChat("n1");
    connection.streams[0].emit(RUN_CREATED);
    connection.fireClose();
    await flush();
    expect(store.chatStore.getState().chats.n1).toBeUndefined();
    expect(store.chatStore.getState().links.n1).toBeUndefined();
  });

  it("closes a chat still connecting: when the engine comes it is not bound or subscribed", async () => {
    const connection = new FakeConnection();
    const engineUp = deferred<FakeConnection>();
    mocks.ensureEngine.mockReturnValue(engineUp.promise);
    session.openChat("n1", PAYLOAD);
    session.closeChat("n1");

    engineUp.resolve(connection);
    await flush();

    expect(mocks.engineBindChat).not.toHaveBeenCalled();
    expect(connection.streams).toHaveLength(0);
    expect(link()).toBeUndefined();
  });

  it("only warns when the engine side cannot unbind", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    mocks.engineUnbindChat.mockRejectedValue(new Error("unbind failed"));
    expect(() => session.closeChat("n1")).not.toThrow();
    await vi.waitFor(() => expect(warn).toHaveBeenCalledTimes(1));
    warn.mockRestore();
  });
});

describe("sendChatLine", () => {
  it("resolves once the chat took the line, as a message of the person's", async () => {
    const connection = await openedKnown();
    await expect(session.sendChatLine("n1", "[dummyPlane] Batman reported")).resolves.toBeUndefined();
    expect(connection.dispatches("message.dispatch")).toEqual([expect.objectContaining({ threadId: "t1", text: "[dummyPlane] Batman reported" })]);
    expect(userTexts()).toEqual(["[dummyPlane] Batman reported"]);
  });

  it("rejects when the line did not reach the engine, for its sender to keep it", async () => {
    const connection = await openedKnown();
    connection.respond = () => Promise.reject(new Error("dispatch refused"));
    await expect(session.sendChatLine("n1", "hello")).rejects.toThrow("The chat did not take the message");
    expect(userTexts()).toEqual([]);
  });

  it("rejects for a chat that is not open, and for a blank line", async () => {
    await expect(session.sendChatLine("n9", "hello")).rejects.toThrow("The chat did not take the message");
    const connection = await openedKnown();
    await expect(session.sendChatLine("n1", "  ")).rejects.toThrow("The chat did not take the message");
    expect(connection.calls).toEqual([]);
  });
});

describe("the chat as an agent of the app", () => {
  const RUN = "run:t1:ordinal:1";
  const REQUEST_PENDING = { kind: "event", sequence: 3, event: { type: "runtime-request.updated", runId: RUN, payload: { id: "r1", kind: "file-change", status: "pending", responseCapability: { type: "live" } } } };
  const APPROVAL_ITEM = {
    kind: "event",
    sequence: 4,
    event: { type: "turn-item.updated", payload: { id: "ti1", type: "approval_request", requestId: "r1", requestKind: "file-change", prompt: "hello.txt", runId: RUN } },
  };
  const REQUEST_ANSWERED = { kind: "event", sequence: 5, event: { type: "runtime-request.updated", runId: RUN, payload: { id: "r1", kind: "file-change", status: "resolved", decision: "accept" } } };
  const status = (node = "n1") => statuses.terminalStatusStore.getState().statuses[node];
  const activityOf = (node = "n1") => activities.agentActivityStore.getState().activities[node];

  it("tells neither a status nor an activity while it connects", async () => {
    await opened();
    expect(link()).toEqual({ state: "connecting" });
    expect(status()).toBeUndefined();
    expect(activityOf()).toBeUndefined();
  });

  it("is running and idle once the chat is ready", async () => {
    await openedKnown();
    expect(status()).toEqual({ state: "running" });
    expect(activityOf()).toMatchObject({ activity: "idle" });
    expect(activityOf()?.message).toBeUndefined();
  });

  it("is running and idle for a new chat, whose thread the engine does not have yet", async () => {
    await openedNew();
    expect(status()).toEqual({ state: "running" });
    expect(activityOf()).toMatchObject({ activity: "idle" });
  });

  it("is working while a run is under way, and idle when it settles", async () => {
    const connection = await openedKnown();
    connection.streams[0].emit(RUN_CREATED);
    await vi.waitFor(() => expect(activityOf()).toMatchObject({ activity: "working" }));
    expect(status()).toEqual({ state: "running" });

    connection.streams[0].emit({ kind: "event", sequence: 3, event: { type: "run.updated", payload: { id: RUN, status: "completed" } } });
    await vi.waitFor(() => expect(activityOf()).toMatchObject({ activity: "idle" }));
  });

  it("is waiting, with what it asks, while an approval is pending, and works again once it is answered", async () => {
    const connection = await openedKnown();
    connection.streams[0].emit(RUN_CREATED);
    await vi.waitFor(() => expect(activityOf()).toMatchObject({ activity: "working" }));

    connection.streams[0].emit(REQUEST_PENDING);
    await vi.waitFor(() => expect(activityOf()).toMatchObject({ activity: "waiting" }));
    const since = activityOf()?.since;

    // Its words come with the turn item: the same wait, with a message.
    connection.streams[0].emit(APPROVAL_ITEM);
    await vi.waitFor(() => expect(activityOf()?.message).toContain("hello.txt"));
    expect(activityOf()).toMatchObject({ activity: "waiting", since });
    expect(status()).toEqual({ state: "running" });

    connection.streams[0].emit(REQUEST_ANSWERED);
    await vi.waitFor(() => expect(activityOf()).toMatchObject({ activity: "working" }));
    expect(activityOf()?.message).toBeUndefined();
  });

  describe("a reply that ends on a question", () => {
    const REPLY = { kind: "snapshot", snapshotSequence: 5, projection: { thread: { id: "t1" }, messages: [{ id: "m1", role: "assistant", text: "Done.\n\nShould I push it?" }] } };
    const ask = async () => (await import("@/store/textQuestions")).textQuestionsStore.getState().asks.n1;
    const place = async () => {
      const { nodesStore } = await import("@/store/nodes");
      nodesStore.setState({ nodes: { n1: { kind: "terminal", workspaceId: "w1", payload: PAYLOAD } } as never });
    };

    it("is kept for the person, its own activity still at rest", async () => {
      await place();
      const connection = await openedKnown();
      connection.streams[0].emit(REPLY);
      await vi.waitFor(async () => expect(await ask()).toMatchObject({ question: "Should I push it?" }));
      expect(activityOf()).toMatchObject({ activity: "idle" });
      expect(activities.personActivities().n1).toMatchObject({ activity: "waiting", asks: true });
    });

    it("is kept too when the conversation was read before its node was on the canvas", async () => {
      const connection = await openedKnown();
      connection.streams[0].emit(REPLY);
      await vi.waitFor(() => expect(chat().entries).toHaveLength(1));
      expect(await ask()).toBeUndefined();
      await place();
      expect(await ask()).toMatchObject({ question: "Should I push it?" });
    });

    it("goes when the chat closes", async () => {
      await place();
      const connection = await openedKnown();
      connection.streams[0].emit(REPLY);
      await vi.waitFor(async () => expect(await ask()).toBeDefined());
      session.closeChat("n1");
      expect(await ask()).toBeUndefined();
    });
  });

  it("keeps its last state through a short loss, and reads stopped once the engine cannot be reached", async () => {
    const connection = await openedKnown();
    connection.streams[0].emit(RUN_CREATED);
    await vi.waitFor(() => expect(activityOf()).toMatchObject({ activity: "working" }));
    const held = activityOf();

    mocks.ensureEngine.mockRejectedValue(new Error("engine-failed: port in use"));
    connection.fireClose();
    expect(status()).toEqual({ state: "running" });
    expect(activityOf()).toBe(held);

    await vi.waitFor(() => expect(status()).toEqual({ state: "stopped", unreached: true }));
    expect(activityOf()).toBeUndefined();
  });

  it("reads stopped, with no activity, when the engine cannot be reached", async () => {
    mocks.ensureEngine.mockRejectedValue(new Error("engine-failed: port in use"));
    session.openChat("n1", PAYLOAD);
    await vi.waitFor(() => expect(status()).toEqual({ state: "stopped", unreached: true }));
    expect(activityOf()).toBeUndefined();
  });

  it("is running again once Retry reaches the engine", async () => {
    mocks.ensureEngine.mockRejectedValue(new Error("engine-missing: C:/x/t3.exe"));
    session.openChat("n1", PAYLOAD);
    await vi.waitFor(() => expect(status()).toEqual({ state: "stopped", unreached: true }));

    const again = new FakeConnection();
    mocks.ensureEngine.mockResolvedValue(again);
    session.retryChat("n1", PAYLOAD);
    await vi.waitFor(() => expect(again.streams).toHaveLength(1));
    again.streams[0].emit(SNAPSHOT);
    await vi.waitFor(() => expect(status()).toEqual({ state: "running" }));
    expect(activityOf()).toMatchObject({ activity: "idle" });
  });

  it("loses its activity when the chat is closed", async () => {
    const connection = await openedKnown();
    connection.streams[0].emit(RUN_CREATED);
    await vi.waitFor(() => expect(activityOf()).toMatchObject({ activity: "working" }));

    session.closeChat("n1");

    expect(activityOf()).toBeUndefined();
    // Late news of the closed chat writes nothing back.
    connection.streams[0].emit({ kind: "event", sequence: 3, event: { type: "run.updated", payload: { id: RUN, status: "running" } } });
    await flush();
    expect(activityOf()).toBeUndefined();
  });

  it("tells each chat apart", async () => {
    const connection = new FakeConnection();
    mocks.ensureEngine.mockResolvedValue(connection);
    session.openChat("n1", PAYLOAD);
    session.openChat("n2", { ...PAYLOAD, engine: { threadId: "t2", model: "claude-sonnet-5-6" } } as unknown as TerminalPayload);
    await vi.waitFor(() => expect(connection.streams).toHaveLength(2));
    connection.streams[0].emit(SNAPSHOT);
    await vi.waitFor(() => expect(activityOf("n1")).toMatchObject({ activity: "idle" }));
    expect(activityOf("n2")).toBeUndefined();
    expect(status("n2")).toBeUndefined();
  });
});

describe("a message written while the engine starts", () => {
  /** A chat whose engine is held back: `start` lets it come. */
  function starting(payload: TerminalPayload = PAYLOAD) {
    const engine = deferred<FakeConnection>();
    mocks.ensureEngine.mockReturnValue(engine.promise);
    session.openChat("n1", payload);
    expect(link()).toEqual({ state: "connecting" });
    const connection = new FakeConnection();
    return {
      connection,
      fail: (error: Error) => engine.reject(error),
      /** The engine came; it has no such thread, or it has it (`known`). */
      start: async (known = false) => {
        engine.resolve(connection);
        await vi.waitFor(() => expect(connection.streams).toHaveLength(1));
        if (known) connection.streams[0].emit(SNAPSHOT);
        else connection.streams[0].fail(NO_SUCH_THREAD);
      },
    };
  }
  const write = (text: string) => {
    store.chatStore.getState().setDraft("n1", text);
    return session.sendDraft("n1");
  };
  const field = () => store.chatStore.getState().drafts.n1 ?? "";
  const states = () => store.sendingOf("n1").sent.map((message) => message.state);
  const waits = () => chat().entries.filter((entry): entry is ChatMessage => entry.kind === "message" && entry.waits === true).map((entry) => entry.text);

  it("waits in the conversation, its field empty, and launches the thread once the chat can talk: once, with its kit", async () => {
    const { connection, start } = starting();
    expect(await write("Fix the login")).toBe(true);
    expect(field()).toBe("");
    expect(waits()).toEqual(["Fix the login"]);
    expect(states()).toEqual(["waiting"]);
    await flush();
    expect(connection.calls).toEqual([]);

    await start();
    await vi.waitFor(() => expect(connection.launches()).toHaveLength(1));
    expect(connection.launches()[0]).toMatchObject({ threadId: "t1", initialMessage: { text: "Fix the login" } });
    expect(mocks.chatKit).toHaveBeenCalledTimes(1);
    // The person's own message: what waits for their yes is asked before it (`asks`).
    expect(mocks.chatKit.mock.calls[0]!.at(-1)).toBe(true);
    await vi.waitFor(() => expect(states()).toEqual([]));
    expect(waits()).toEqual([]);
    expect(userTexts()).toEqual(["Fix the login"]);
    // The chat's stream is taken up again after a launch: nothing goes twice.
    connection.streams.at(-1)!.emit(SNAPSHOT);
    await flush();
    expect(connection.launches()).toHaveLength(1);
    expect(connection.dispatches("message.dispatch")).toHaveLength(0);
  });

  it("goes in the order written, one sent just as they go behind them", async () => {
    const { connection, start } = starting();
    await write("one");
    await write("two");
    const launch = deferred<unknown>();
    connection.respond = (tag) => (tag === "orchestration.launchThread" ? launch.promise : Promise.resolve(undefined));
    await start();
    await vi.waitFor(() => expect(connection.launches()).toHaveLength(1));
    expect(await write("three")).toBe(true);
    launch.resolve(undefined);
    await vi.waitFor(() => expect(connection.dispatches("message.dispatch")).toHaveLength(2));
    expect(connection.launches()[0]).toMatchObject({ initialMessage: { text: "one" } });
    expect(connection.dispatches("message.dispatch").map((sent) => sent.text)).toEqual(["two", "three"]);
  });

  it("is kept through a start that fails, and goes once when the person tries again", async () => {
    const { fail } = starting();
    await write("Fix the login");
    fail(new Error("engine-version: 0.1.15"));
    await vi.waitFor(() => expect(link()?.state).toBe("error"));
    expect(waits()).toEqual(["Fix the login"]);
    // What is written now stays in the field: nothing is sent to an engine that did not start.
    expect(await write("and the logout")).toBe(false);
    expect(field()).toBe("and the logout");

    const connection = new FakeConnection();
    mocks.ensureEngine.mockResolvedValue(connection);
    session.retryChat("n1", PAYLOAD);
    await vi.waitFor(() => expect(connection.streams).toHaveLength(1));
    connection.streams[0].fail(NO_SUCH_THREAD);
    await vi.waitFor(() => expect(connection.launches()).toHaveLength(1));
    await flush();
    expect(connection.launches()).toHaveLength(1);
    expect(field()).toBe("and the logout");
  });

  it("takes its pictures along: up first, then the message with the engine's ids", async () => {
    const files = await import("./chatFiles");
    const { connection, start } = starting();
    Object.assign(connection, { url: "http://engine" });
    connection.respond = (tag) => Promise.resolve(tag === "attachments.createUploadUrl" ? { attachmentId: "up-1", relativeUrl: "/up" } : undefined);
    files.attachFile("n1", new File(["x"], "screen.png", { type: "image/png" }));
    expect(await write("Look")).toBe(true);
    expect(store.chatStore.getState().files.n1).toBeUndefined();
    await start();
    await vi.waitFor(() => expect(connection.launches()).toHaveLength(1));
    expect(connection.launches()[0]!.initialMessage).toMatchObject({ text: "Look", attachments: [{ type: "image", id: "up-1", name: "screen.png" }] });
    expect(JSON.stringify(connection.launches()[0])).not.toContain("here");
    expect(connection.calls.filter(({ tag }) => tag === "attachments.createUploadUrl")).toHaveLength(1);
  });

  it("comes back to the field, those behind it held as not sent, when its kit is refused", async () => {
    const { connection, start } = starting();
    await write("one");
    await write("two");
    mocks.chatKit.mockRejectedValue(new Error("the kit cannot be written"));
    await start();
    await vi.waitFor(() => expect(field()).toBe("one"));
    expect(states()).toEqual(["failed"]);
    expect(chat().entries.filter((entry) => entry.kind === "message" && entry.unsent)).toHaveLength(1);
    expect(connection.launches()).toHaveLength(0);
    expect(chat().errors.join()).toContain("the kit cannot be written");
  });

  it("goes nowhere once its card is closed: its words are kept for an Undo, not sent", async () => {
    const { connection, start } = starting();
    await write("Fix the login");
    session.closeChat("n1");
    expect(field()).toBe("Fix the login");
    expect(states()).toEqual([]);
    session.openChat("n1", PAYLOAD);
    await start();
    await vi.waitFor(() => expect(link()).toEqual({ state: "ready" }));
    await flush();
    expect(connection.launches()).toHaveLength(0);
    expect(field()).toBe("Fix the login");
  });

  it("is dropped by its own Remove before it goes", async () => {
    const { connection, start } = starting();
    await write("Never mind");
    session.discardUnsent("n1", store.sendingOf("n1").sent[0]!.messageId);
    expect(userTexts()).toEqual([]);
    await start();
    await vi.waitFor(() => expect(link()).toEqual({ state: "ready" }));
    await flush();
    expect(connection.launches()).toHaveLength(0);
  });

  it("keeps a stricter mode picked before the thread is read, and gives it to the thread before the message", async () => {
    const { nodesStore } = await import("@/store/nodes");
    const picker = await import("./chatModePicker");
    // Kept as "edits"; what an unread chat is taken for is "asks", the very mode picked.
    const payload = { ...PAYLOAD, engine: { ...PAYLOAD.engine, launched: true, mode: "edits" } } as TerminalPayload;
    nodesStore.setState({ nodes: { n1: { workspaceId: "w1", kind: "terminal", payload } } } as never);
    mocks.engineHoldChat.mockResolvedValue(undefined);
    const stop = picker.installModeWatcher();
    const { connection } = starting(payload);
    await picker.setChatMode("n1", "asks");
    expect(mocks.engineHoldChat).toHaveBeenLastCalledWith("t1", "asks");
    await write("Go on");
    mocks.ensureEngine.mockResolvedValue(connection);
    const thread = { kind: "snapshot", snapshotSequence: 1, projection: { thread: { id: "t1", runtimeMode: "auto-accept-edits", interactionMode: "default" } } };
    session.retryChat("n1", payload);
    (await import("./link")).engineLink.release();
    (await import("./link")).engineLink.want();
    await vi.waitFor(() => expect(connection.streams.length).toBeGreaterThan(0));
    connection.streams[0].emit(thread);
    // The mode is changed on a fresh reading of the thread.
    await vi.waitFor(() => expect(connection.streams.length).toBeGreaterThan(1));
    connection.streams.slice(1).forEach((stream) => stream.emit(thread));
    await vi.waitFor(() => expect(connection.dispatches("message.dispatch")).toHaveLength(1));
    const order = connection.dispatches().map((sent) => sent.type);
    expect(order.indexOf("thread.runtime-mode.set")).toBeGreaterThanOrEqual(0);
    expect(order.indexOf("thread.runtime-mode.set")).toBeLessThan(order.indexOf("message.dispatch"));
    stop();
    nodesStore.setState({ nodes: {} });
  });

  it("goes to a thread the engine has as any message, after the model picked meanwhile", async () => {
    const { nodesStore } = await import("@/store/nodes");
    const { setChatModel } = await import("./chatCommands");
    const payload = { ...PAYLOAD, engine: { ...PAYLOAD.engine, launched: true, instance: "claudeAgent" } } as TerminalPayload;
    nodesStore.setState({ nodes: { n1: { workspaceId: "w1", kind: "terminal", payload } } } as never);
    mocks.chatKit.mockResolvedValue("dp-1");
    const { connection, start } = starting(payload);
    await setChatModel("n1", "claude-opus-5-6");
    await write("Go on");
    await start(true);
    await vi.waitFor(() => expect(connection.dispatches("message.dispatch")).toHaveLength(1));
    const order = connection.dispatches().map((sent) => sent.type);
    expect(order.indexOf("thread.model-selection.set")).toBeGreaterThanOrEqual(0);
    expect(order.indexOf("thread.model-selection.set")).toBeLessThan(order.indexOf("message.dispatch"));
    expect(connection.dispatches("thread.model-selection.set")[0]).toMatchObject({ modelSelection: { model: "claude-opus-5-6" } });
    expect(connection.launches()).toHaveLength(0);
    nodesStore.setState({ nodes: {} });
  });
});
