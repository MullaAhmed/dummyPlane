// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { messages } from "@/i18n";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { answerApproval, answerQuestion, dismissQuestion, rewindChat, secretsAsked, sendSecret } from "./chatAnswers";
import { answerChat, closeChat, forgetWritten, openChat, sendDraft, stopChat } from "./chatSession";
import { chatOf, chatStore } from "./chatStore";
import { rewindable, waitingOn } from "./chatView";
import { EngineCallError } from "./connection";
import { engineMessages } from "./messages";
import { pendingApprovals } from "./reducer";
import { FakeConnection } from "./ported/fakeConnection";
import { superviseEngine, type EngineSupervisor } from "./supervisor";

vi.mock("@excalidraw/excalidraw", () => ({}));
const mocks = vi.hoisted(() => ({ link: null as unknown }));
vi.mock("./link", () => ({
  get engineLink() {
    return mocks.link;
  },
}));
vi.mock("./engine", () => ({ ensureKit: () => Promise.resolve(), ensureProject: () => Promise.resolve("project-1"), modelSelection: (model: string) => ({ instanceId: "claudeAgent", model }) }));
const up = vi.hoisted(() => vi.fn(async (_url: string, _file: File) => undefined));
vi.mock("./upload", () => ({ uploadBytes: up }));
vi.mock("@/ipc/engine", () => ({ engineBindChat: () => Promise.resolve(), engineUnbindChat: () => Promise.resolve(), engineStart: vi.fn() }));

const PAYLOAD = { agent: "claude", cwd: "C:/Work/example-project", engine: { threadId: "t1", model: "claude-sonnet-5-6" } } as unknown as TerminalPayload;
const thread = (more = {}) => ({ id: "t1", projectId: "project-1", worktreePath: "C:/w", ...more });
const run = (ordinal: number, status = "completed") => ({ id: `run-${ordinal}`, ordinal, status, startedAt: "2026-06-20T00:00:00.000Z" });
const said = (ordinal: number) => ({ id: `item-${ordinal}`, type: "user_message", messageId: `m-${ordinal}`, runId: `run-${ordinal}`, ordinal: ordinal * 1_000_000 + 1, inputIntent: ordinal === 1 ? "turn_start" : "queued_turn", status: "completed" });
const message = (ordinal: number) => ({ id: `m-${ordinal}`, role: "user", text: `Question ${ordinal}`, runId: `run-${ordinal}` });
const root = "checkpoint-scope:thread:t1:name:root";
const checkpoint = (ordinal: number, status = "ready") => ({ id: `cp-${ordinal}`, scopeId: root, runId: ordinal ? `run-${ordinal}` : null, appRunOrdinal: ordinal || null, ordinalWithinScope: ordinal, status });
const approval = (id: string, more = {}) => ({ id, kind: "command", status: "pending", responseCapability: { type: "live", supportsFeedback: true }, ...more });

let connection: FakeConnection;
let call: MockInstance<FakeConnection["call"]>;
let sequence: number;
const commands = (): Record<string, unknown>[] => (call.mock.calls as unknown as [string, Record<string, unknown>][]).map(([tag, { commandId: _id, threadId: _thread, ...rest }]) => ({ tag, ...rest }));
const news = (type: string, payload: object, runId?: string) => connection.streams[0].give({ kind: "event", sequence: ++sequence, event: { type, runId, payload } });

async function open(projection: object) {
  openChat("n1", PAYLOAD);
  await vi.waitFor(() => expect(connection.streams).toHaveLength(1));
  connection.streams[0].give({ kind: "snapshot", snapshotSequence: (sequence = 1), projection: { thread: thread(), ...projection } });
  await vi.waitFor(() => expect(chatStore.getState().links.n1).toEqual({ state: "ready" }));
}
const twoTurns = { runs: [run(1), run(2)], messages: [message(1), message(2)], turnItems: [said(1), said(2)], checkpoints: [checkpoint(0), checkpoint(1), checkpoint(2)] };

beforeEach(() => {
  connection = new FakeConnection();
  call = vi.spyOn(connection, "call");
  mocks.link = superviseEngine({ connect: () => Promise.resolve(connection), probe: () => Promise.resolve(), isBlocked: () => false });
  nodesStore.setState({ nodes: { n1: { workspaceId: "w1", kind: "terminal", payload: PAYLOAD } } });
});

afterEach(() => {
  closeChat("n1");
  // A closed card keeps what was written: the next case starts clean.
  forgetWritten("n1");
  (mocks.link as EngineSupervisor).release();
  vi.unstubAllGlobals();
  nodesStore.setState({ nodes: {} });
});

describe("what a chat waits on the person for", () => {
  it("offers what the agent can still be told, and not what a settled run left behind", async () => {
    await open({ runs: [run(1, "interrupted"), run(2, "running")], runtimeRequests: [approval("old"), approval("now"), approval("gone", { responseCapability: { type: "not_resumable" } })] });
    news("turn-item.updated", { id: "i1", type: "approval_request", requestId: "old", runId: "run-1", prompt: "rm old" });
    news("turn-item.updated", { id: "i2", type: "approval_request", requestId: "now", runId: "run-2", prompt: "ls" });
    expect(waitingOn("t1", chatOf("n1")).approvals).toEqual([expect.objectContaining({ requestId: "now", prompt: "ls", supportsFeedback: true })]);
  });

  it("is told yes for this once, yes for the chat, or no with the person's words", async () => {
    await open({ runs: [run(1, "running")], runtimeRequests: [approval("r1")] });
    await answerChat("n1", "r1", "accept");
    await answerChat("n1", "r1", "acceptForSession");
    await answerChat("n1", "r1", "decline", "Use the other folder");
    expect(commands().map(({ decision, feedback }) => [decision, feedback])).toEqual([["accept", undefined], ["acceptForSession", undefined], ["decline", "Use the other folder"]]);
  });

  it("answers a question by its id, or lets it go", async () => {
    await open({ runs: [run(1, "running")] });
    await expect(answerQuestion("n1", "q1", { next: "continue" })).resolves.toBe(true);
    await expect(dismissQuestion("n1", { requestId: "q1", viaMessage: true })).resolves.toBe(true);
    // One a live agent waits on: the engine refuses to dismiss it, and takes a cancel with no answers.
    await expect(dismissQuestion("n1", { requestId: "q2", viaMessage: false })).resolves.toBe(true);
    expect(commands()).toEqual([
      { tag: "orchestration.dispatchCommand", type: "runtime-request.respond", requestId: "q1", answers: { next: "continue" } },
      { tag: "orchestration.dispatchCommand", type: "thread.user-input.dismiss", requestId: "q1" },
      { tag: "orchestration.dispatchCommand", type: "runtime-request.respond", requestId: "q2", decision: "cancel", answers: {} },
    ]);
  });

  it("declines what is asked before a new message goes, and keeps the message when it cannot", async () => {
    await open({ runs: [run(1, "running")], runtimeRequests: [approval("r1"), approval("r2")] });
    chatStore.getState().setDraft("n1", "Do it another way");
    call.mockRejectedValueOnce(new EngineCallError("no"));
    await expect(sendDraft("n1")).resolves.toBe(false);
    expect(chatStore.getState().drafts.n1).toBe("Do it another way");
    call.mockClear();
    await expect(sendDraft("n1")).resolves.toBe(true);
    expect(commands().map(({ type, requestId, decision }) => [type, requestId, decision])).toEqual([
      ["runtime-request.respond", "r1", "decline"],
      ["runtime-request.respond", "r2", "decline"],
      ["message.dispatch", undefined, undefined],
    ]);
  });
});

describe("Allow or Deny with the engine away", () => {
  /** A link that is lost by hand, and comes back to a connection of its own when `back` is called. */
  async function lost() {
    let back: () => void = () => undefined;
    let next = connection;
    mocks.link = superviseEngine({ connect: () => Promise.resolve(next), probe: () => Promise.resolve(), isBlocked: () => false });
    await open({ runs: [run(1, "running")], runtimeRequests: [approval("r1")] });
    const again = new FakeConnection();
    const waiting = new Promise<FakeConnection>((resolve) => (back = () => resolve(again)));
    const link = mocks.link as EngineSupervisor;
    next = waiting as unknown as FakeConnection;
    connection.lose("gone");
    return {
      link,
      async returns(projection: object) {
        back();
        await vi.waitFor(() => expect(again.streams).toHaveLength(1), 3000);
        again.streams[0].give({ kind: "snapshot", snapshotSequence: 20, projection: { thread: thread(), ...projection } });
        await vi.waitFor(() => expect(chatStore.getState().links.n1).toEqual({ state: "ready" }));
        return again;
      },
    };
  }
  const t = () => messages(engineMessages).approval;

  it("says it is not connected, keeps the request, and then that the agent still waits", async () => {
    const away = await lost();
    await expect(answerApproval("n1", "r1", "accept")).resolves.toBe(false);
    expect(chatOf("n1").errors).toEqual([t().away]);
    expect(pendingApprovals(chatOf("n1")).map((one) => one.id)).toEqual(["r1"]);
    await away.returns({ runs: [run(1, "running")], runtimeRequests: [approval("r1")] });
    expect(chatOf("n1").errors).toEqual([t().stillWaits]);
    await expect(answerApproval("n1", "r1", "accept")).resolves.toBe(true);
  });

  it("says the request lapsed when the engine no longer waits for it", async () => {
    const away = await lost();
    await answerApproval("n1", "r1", "decline");
    await away.returns({ runs: [run(1, "interrupted")], runtimeRequests: [approval("r1", { status: "expired" })] });
    expect(chatOf("n1").errors).toEqual([t().lapsed]);
  });

  it("says nothing more of a request that was answered for them meanwhile", async () => {
    const away = await lost();
    await answerApproval("n1", "r1", "accept");
    await away.returns({ runs: [run(1, "running")], runtimeRequests: [approval("r1", { status: "resolved", decision: "accept" })] });
    expect(chatOf("n1").errors).toEqual([]);
  });
});

describe("a stop", () => {
  it("holds what waits its turn: the next message does not start by itself right after", async () => {
    await open({ runs: [run(1, "running"), run(2, "queued")] });
    await stopChat("n1", "person");
    expect(commands()).toEqual([{ tag: "orchestration.dispatchCommand", type: "run.interrupt", runId: "run-1", holdQueue: true }]);
  });
});

describe("a secret the agent asks for", () => {
  const asked = { id: "s1", type: "secret_request", runId: "run-1", ordinal: 1_000_002, label: "Key", reason: "To deploy", delivery: "file", secretStatus: "pending", status: "running" };

  it("is listed with its state, and answered by a call of its own", async () => {
    await open({ runs: [run(1, "running")], turnItems: [asked, { ...asked, id: "s2", secretStatus: "saved", fields: [{ name: "user", label: "User", secret: false }, { label: "no name" }] }] });
    expect(secretsAsked(chatOf("n1"))).toEqual([
      { id: "s1", label: "Key", reason: "To deploy", delivery: "file", status: "pending" },
      { id: "s2", label: "Key", reason: "To deploy", delivery: "file", status: "saved", fields: [{ name: "user", label: "User", secret: false }] },
    ]);
    await sendSecret("n1", "s1", { type: "save", secret: "hunter2" });
    expect(call).toHaveBeenLastCalledWith("secrets.answerRequest", { threadId: "t1", turnItemId: "s1", answer: { type: "save", secret: "hunter2" } });
  });

  it("is never repeated in the chat when the engine refuses it", async () => {
    await open({ runs: [run(1, "running")], turnItems: [asked] });
    call.mockRejectedValueOnce(new EngineCallError("could not store hunter2"));
    await expect(sendSecret("n1", "s1", { type: "save", secret: "hunter2" })).rejects.toThrow();
    expect(JSON.stringify(chatOf("n1"))).not.toContain("hunter2");
  });
});

describe("going back to a message", () => {
  it("never restores files unless asked, waits for the engine to have done it, and gives the words back", async () => {
    await open(twoTurns);
    expect(rewindable(chatOf("n1"))["m-2"]).toMatchObject({ runId: "run-2", files: true, start: false });
    let ended: unknown;
    const going = rewindChat("n1", "m-2").then((result) => (ended = result));
    await vi.waitFor(() => expect(call).toHaveBeenCalled());
    expect(commands()).toEqual([{ tag: "orchestration.dispatchCommand", type: "checkpoint.rollback", scopeId: root, checkpointId: "cp-1", restoreFiles: false }]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(ended).toBeUndefined();
    news("run.updated", run(2, "rolled_back"));
    await going;
    expect(ended).toEqual({ done: true, aside: null, unrestored: [] });
    expect(chatStore.getState().drafts.n1).toBe("Question 2");
    expect(chatOf("n1").entries.map((entry) => entry.id)).toEqual(["m-1"]);
  });

  it("keeps the files where the chat works in the project's own folder, even when asked to restore them", async () => {
    await open({ ...twoTurns, thread: thread({ worktreePath: null }) });
    void rewindChat("n1", "m-2", { restoreFiles: true }).catch(() => undefined);
    await vi.waitFor(() => expect(call).toHaveBeenCalled());
    expect(commands()[0]).toMatchObject({ type: "checkpoint.rollback", restoreFiles: false });
  });

  it("restores the files when asked, and says which folders could not be", async () => {
    await open(twoTurns);
    chatStore.getState().setDraft("n1", "half a thought");
    const going = rewindChat("n1", "m-2", { restoreFiles: true });
    await vi.waitFor(() => expect(call).toHaveBeenCalled());
    expect(commands()[0]).toMatchObject({ restoreFiles: true });
    const { commandId } = call.mock.calls[0][1 as never] as { commandId: string };
    news("thread.metadata-updated", thread({ rollbackRequestId: commandId, rollbackUnrestored: { requestId: commandId, repositories: ["example-project"] } }));
    news("run.updated", run(2, "rolled_back"));
    // The field was not empty: what it holds stays, and the message's words are handed back.
    await expect(going).resolves.toEqual({ done: true, aside: "Question 2", unrestored: ["example-project"] });
    expect(chatStore.getState().drafts.n1).toBe("half a thought");
  });

  it("gives the field the words the chat showed, when it says them", async () => {
    await open(twoTurns);
    const going = rewindChat("n1", "m-2", { shown: "Go on" });
    await vi.waitFor(() => expect(call).toHaveBeenCalled());
    news("run.updated", run(2, "rolled_back"));
    await expect(going).resolves.toMatchObject({ done: true, aside: null });
    expect(chatStore.getState().drafts.n1).toBe("Go on");
  });

  /** A second turn whose message has two pictures and a report; the engine gives each file but those of `gone`. */
  async function withAttachments(gone: readonly string[] = []) {
    const files = [["a", "image", "one.png", "image/png"], ["b", "image", "two.png", "image/png"], ["c", "file", "report.pdf", "application/pdf"]].map(([id, type, name, mimeType]) => ({ id, type, name, mimeType, sizeBytes: 3 }));
    Object.assign(connection, { url: "http://engine" });
    vi.stubGlobal("fetch", vi.fn(async (url: string) => (gone.some((id) => url.endsWith(`/${id}`)) ? new Response("", { status: 404 }) : new Response(`of ${url.at(-1)}`))));
    await open({ ...twoTurns, messages: [message(1), { ...message(2), text: "Set [Image 2] beside [Image 1], as the report says", attachments: files }] });
    call.mockImplementation((async (tag: string, input: { resource?: { attachmentId: string }; name?: string }) => {
      if (tag === "assets.createUrl") return { relativeUrl: `/asset/${input.resource!.attachmentId}` };
      if (tag === "attachments.createUploadUrl") return { attachmentId: `new-${input.name}`, relativeUrl: `/up/${input.name}` };
      return {};
    }) as never);
    const going = rewindChat("n1", "m-2");
    await vi.waitFor(() => expect(commands().some((one) => one.type === "checkpoint.rollback")).toBe(true));
    // Each was read while its message was there.
    expect(fetch).toHaveBeenCalledTimes(3);
    news("run.updated", run(2, "rolled_back"));
    return going;
  }
  const attached = () => (chatStore.getState().files.n1 ?? []).map(({ name, image, state }) => [name, image === true, state.status === "failed" ? state.reason : state.status]);

  it("gives the attachments back with the words, as the Chat view does", async () => {
    up.mockClear();
    await expect(withAttachments()).resolves.toMatchObject({ done: true, aside: null });
    await vi.waitFor(() => expect(attached()).toEqual([["one.png", true, "ready"], ["two.png", true, "ready"], ["report.pdf", false, "ready"]]));
    expect(chatStore.getState().drafts.n1).toBe("Set [Image 2] beside [Image 1], as the report says");
    // Sent up anew: what the engine keeps of a message taken back is its own affair.
    expect(up.mock.calls.map(([url, file]) => [url, file.name, file.type])).toEqual([["http://engine/up/one.png", "one.png", "image/png"], ["http://engine/up/two.png", "two.png", "image/png"], ["http://engine/up/report.pdf", "report.pdf", "application/pdf"]]);
  });

  it("counts its pictures on from those the field has", async () => {
    chatStore.getState().setFiles("n1", [{ id: "x", name: "mine.png", image: true, state: { status: "ready", uploadedId: "x" } }]);
    chatStore.getState().setDraft("n1", "See [Image 1]");
    await expect(withAttachments()).resolves.toMatchObject({ done: true, aside: "Set [Image 3] beside [Image 2], as the report says" });
    expect(attached().map(([name]) => name)).toEqual(["mine.png", "one.png", "two.png", "report.pdf"]);
  });

  it("says so of one that cannot be read again, in its place among the others, and goes back all the same", async () => {
    await expect(withAttachments(["b"])).resolves.toMatchObject({ done: true });
    await vi.waitFor(() => expect(attached()).toEqual([["one.png", true, "ready"], ["two.png", true, "It could not be read again: attach it anew, or take it off"], ["report.pdf", false, "ready"]]));
    // Its number still means it, until it is taken off.
    expect(chatStore.getState().drafts.n1).toBe("Set [Image 2] beside [Image 1], as the report says");
  });

  it("says why when the engine could not", async () => {
    await open(twoTurns);
    const going = rewindChat("n1", "m-2");
    await vi.waitFor(() => expect(call).toHaveBeenCalled());
    const { commandId } = call.mock.calls[0][1 as never] as { commandId: string };
    news("thread.metadata-updated", thread({ rollbackRequestId: commandId, rollbackFailure: { requestId: commandId, message: "The files changed since" } }));
    await expect(going).resolves.toMatchObject({ done: false });
    expect(chatOf("n1").errors).toEqual(["The files changed since"]);
    expect(chatStore.getState().drafts.n1).toBeUndefined();
  });

  it("does nothing while the agent works, or for a message that cannot be gone back to", async () => {
    await open({ ...twoTurns, runs: [run(1), run(2), run(3, "running")] });
    await expect(rewindChat("n1", "m-2")).resolves.toMatchObject({ done: false });
    expect(chatOf("n1").errors).toEqual(["Stop the agent first"]);
    news("run.updated", run(3, "interrupted"));
    await expect(rewindChat("n1", "nope")).resolves.toMatchObject({ done: false });
    // Only the read of its session id, kept at a turn's end for its terminal view (`./threadSession.ts`): no command.
    expect((call.mock.calls as unknown[][]).filter(([tag]) => tag !== "orchestration.getThreadProjection")).toEqual([]);
  });

  it("ends when the chat is closed under it", async () => {
    await open(twoTurns);
    const going = rewindChat("n1", "m-2");
    await vi.waitFor(() => expect(call).toHaveBeenCalled());
    closeChat("n1");
    await expect(going).resolves.toMatchObject({ done: false });
  });
});
