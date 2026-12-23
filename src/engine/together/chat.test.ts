// @vitest-environment happy-dom
/** A chat for dummyPlane's tools: what it and its sub-agents ask, the dialog a pick answers, its text, its lines. */
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { GUARD_MARKER } from "@/agents/dialogScreen";
import { nodesStore } from "@/store/nodes";
import { sendChatLine } from "../chatSession";
import { chatStore } from "../chatStore";
import { emptyChat, type ChatState, type Raw } from "../reducer";
import { threadCommand } from "../threadCommand";
import { engineLink } from "../link";
import { asksOf, chatNow, readThread } from "./asks";
import { chatDialog } from "./dialog";
import { chatLine, lineIds } from "./lines";
import { chatText } from "./screen";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("../chatSession", async (importOriginal) => ({ ...(await importOriginal<typeof import("../chatSession")>()), sendChatLine: vi.fn(() => Promise.resolve()) }));
vi.mock("../threadCommand", () => ({ threadCommand: vi.fn(() => Promise.resolve()) }));
/** The chats dummyPlane stopped itself, owed a word of it. */
const owed = vi.hoisted(() => new Set<string>());
vi.mock("../unheardCalls", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../unheardCalls")>()),
  withOwedNote: (nodeId: string, text: string) => (owed.has(nodeId) ? `NOTE\n\n${text}` : text),
  noteTold: (nodeId: string) => void owed.delete(nodeId),
}));
vi.mock("../link", () => ({ engineLink: { connection: null as unknown } }));

const chat = (items: Record<string, Raw> = {}, requests: Record<string, Raw> = {}, more: Partial<ChatState> = {}): ChatState => ({
  ...emptyChat,
  records: { ...emptyChat.records, items, requests },
  ...more,
});

const request = (id: string, kind = "command") => ({ id, kind, status: "pending", responseCapability: { type: "live" }, nativeRequestRef: { nativeId: `call-${id}` } });
const approval = (id: string, prompt = "rm build", extra: Raw = {}) => ({
  requests: { [id]: request(id) },
  items: { [`i-${id}`]: { type: "approval_request", requestId: id, prompt, ...extra } },
});
const waitsFor = (id: string, prompt?: string, extra?: Raw) => {
  const one = approval(id, prompt, extra);
  return chat(one.items, one.requests);
};
const commands = () => vi.mocked(threadCommand).mock.calls.map(([thread, what]) => [thread, what]);

beforeAll(() => {
  mockIPC(() => undefined);
});

beforeEach(() => {
  vi.mocked(threadCommand).mockReset().mockResolvedValue(undefined as never);
  vi.mocked(sendChatLine).mockReset().mockResolvedValue(undefined);
});

describe("what a chat and its sub-agents ask", () => {
  it("names a sub-agent of the CLI's own when the call it asks about is no step of the chat's", () => {
    const one = approval("r1");
    const parent = chat(one.items, one.requests);
    parent.records.subagents = { s: { id: "s", title: "Tester", status: "running", runId: "run" } };
    const child = chat({ c: { type: "command_execution", nativeItemRef: { nativeId: "call-r1" } } });
    expect(asksOf("t", parent, [{ threadId: "t-child", name: "Tester", chat: child }]).approvals).toEqual([expect.objectContaining({ threadId: "t", from: "Tester" })]);
  });

  it("lists a delegated child's under its name, to be answered on its own thread", () => {
    const asked = asksOf("t", chat(), [{ threadId: "t-child", name: "Delegate", chat: waitsFor("r2") }]);
    expect(asked.approvals).toEqual([expect.objectContaining({ threadId: "t-child", requestId: "r2", from: "Delegate" })]);
  });
});

describe("a chat that is not open", () => {
  /** The engine's answer to a follow of the thread: a snapshot, an end with nothing, or a refusal. */
  const answers = (value: unknown, done: Promise<unknown> = new Promise(() => {})) => {
    Object.assign(engineLink, {
      connection: {
        stream: (_tag: string, _payload: unknown, onValue: (item: unknown) => void) => {
          if (value) onValue(value);
          return { done, cancel: () => {} };
        },
      },
    });
  };

  it("is read once, and one the engine does not answer for is not taken for empty", async () => {
    answers({ kind: "snapshot", snapshotSequence: 3, projection: { thread: { id: "t" } } });
    expect((await readThread("t")).launched).toBe(true);
    answers(null, Promise.resolve());
    await expect(readThread("t")).rejects.toThrow("sent nothing");
  });

  it("is empty before it was launched", async () => {
    await nodesStore.getState().create("new", { workspaceId: "w1", kind: "terminal", payload: { title: "New", name: "New", agent: "claude", cwd: "C:/code", shell: "default", command: "", engine: { threadId: "t-new", model: "m" } } });
    const missing = Object.assign(new Error("No orchestration projection exists for thread"), { name: "EngineCallError", cause: [] });
    answers(null, Promise.reject(missing));
    expect((await chatNow("new")).chat.entries).toEqual([]);
  });
});

describe("the dialog a parent or a Decider picks in", () => {
  it("answers an approval this once, or no", async () => {
    const dialog = chatDialog(asksOf("t", waitsFor("r1")))!;
    expect(dialog.read).toMatchObject({ id: "r1", guard: false, dialog: { kind: "permission", detail: "rm build", options: ["1. Yes", "2. No"] } });
    expect(dialog.users).toBeUndefined();
    await dialog.pick(0);
    await dialog.pick(1);
    expect(commands()).toEqual([
      ["t", { type: "runtime-request.respond", requestId: "r1", decision: "accept" }],
      ["t", { type: "runtime-request.respond", requestId: "r1", decision: "decline" }],
    ]);
  });

  it("marks the delete guard's prompt, and keeps words it cannot read whole for the user", () => {
    const guarded = chatDialog(asksOf("t", waitsFor("r1", "rm -rf C:/x", { reason: `${GUARD_MARKER.slice(0, -1)}:call-r1] outside the folder` })))!;
    expect(guarded.read.guard).toBe(true);
    expect(guarded.read.lines).toContain("outside the folder");
    expect(chatDialog(asksOf("t", waitsFor("r2", "")))!.users).toBe("unread");
    expect(chatDialog(asksOf("t", waitsFor("r3", "echo a‮b")))!.users).toBe("unread");
  });

  it("asks a request's questions one by one, then answers them all", async () => {
    const question = (id: string, multiSelect = false) => ({ id, header: id, question: `${id}?`, options: [{ label: "A", value: "a" }, { label: "B" }], multiSelect });
    const asking = chat({ i: { type: "user_input_request", requestId: "q", questions: [question("one"), question("two")] } }, { q: request("q", "user_input") });
    const first = chatDialog(asksOf("t", asking))!;
    expect(first.read).toMatchObject({ id: "q:one", dialog: { kind: "question", options: ["1. A", "2. B"] } });
    expect(await first.pick(0)).toBe("more");
    expect(commands()).toEqual([]);
    const second = chatDialog(asksOf("t", asking))!;
    expect(second.read.id).toBe("q:two");
    expect(await second.pick(1)).toBe("done");
    expect(commands()).toEqual([["t", { type: "runtime-request.respond", requestId: "q", answers: { one: "a", two: "B" } }]]);
    const ticks = chat({ i: { type: "user_input_request", requestId: "m", questions: [question("pick", true)] } }, { m: request("m", "user_input") });
    expect(chatDialog(asksOf("t", ticks))!.users).toBe("several");
  });

  it("leaves a secret to the user", () => {
    const secret = chat({ s: { type: "secret_request", label: "Token", reason: "To deploy", secretStatus: "pending" } });
    expect(chatDialog(asksOf("t", secret))!).toMatchObject({ users: "secret", read: { dialog: { kind: "login" } } });
    expect(chatDialog(asksOf("t", chat()))).toBeNull();
  });
});

describe("a chat's text", () => {
  it("gives messages, a line per step and what it waits for, the last lines of it", () => {
    const state = waitsFor("r1");
    state.entries = [
      { kind: "message", id: "u", role: "user", text: "Clean up\nplease" },
      { kind: "tool", id: "c", type: "command_execution", title: "Bash", input: "ls\n-a", status: "failed" },
      { kind: "message", id: "a", role: "assistant", text: "May I?" },
    ] as ChatState["entries"];
    const text = chatText(state, 20, asksOf("t", state));
    expect(text.split("\n")).toEqual(["> Clean up", "> please", "· Bash: ls -a (failed)", "May I?", "Waiting for permission, command: rm build"]);
    expect(chatText(state, 2, asksOf("t", state))).toBe("May I?\nWaiting for permission, command: rm build");
    expect(chatText(chat(), 20, asksOf("t", chat()))).toBe("");
  });
});

describe("a chat's lines", () => {
  beforeAll(async () => {
    await nodesStore.getState().create("ada", { workspaceId: "w1", kind: "terminal", payload: { title: "Ada", name: "Ada", agent: "claude", cwd: "C:/code", shell: "default", command: "", engine: { threadId: "t-ada", model: "m" } } });
  });
  const ready = (state: ChatState) => chatStore.setState({ links: { ada: { state: "ready" } } as never, chats: { ada: { ...state, launched: true } } });

  it("queues behind the work under way and never answers nor declines what the chat waits on", async () => {
    ready(waitsFor("r1"));
    const ids = lineIds();
    await chatLine("ada", "from Hulk", ids);
    expect(vi.mocked(threadCommand).mock.calls).toEqual([["t-ada", expect.objectContaining({ type: "message.dispatch", createdBy: "agent", text: "from Hulk", messageId: ids.messageId, dispatchMode: { type: "queue_after_active" } }), ids.commandId]]);
    expect(sendChatLine).not.toHaveBeenCalled();
  });

  it("says first that dummyPlane stopped the last turn, until a line has arrived with it", async () => {
    ready(chat());
    owed.add("ada");
    vi.mocked(threadCommand).mockRejectedValueOnce(new Error("gone"));
    const ids = lineIds();
    await expect(chatLine("ada", "go on", ids)).rejects.toThrow("gone");
    await chatLine("ada", "go on", ids);
    await chatLine("ada", "and this", lineIds());
    expect(vi.mocked(threadCommand).mock.calls.map(([, what]) => what.text)).toEqual(["NOTE\n\ngo on", "NOTE\n\ngo on", "and this"]);
  });

  it("goes in order, and one that fails holds back those behind it", async () => {
    ready(chat());
    vi.mocked(threadCommand).mockRejectedValueOnce(new Error("gone"));
    const first = chatLine("ada", "1", lineIds());
    const second = chatLine("ada", "2", lineIds());
    await expect(first).rejects.toThrow("gone");
    await expect(second).rejects.toThrow("gone");
    expect(vi.mocked(threadCommand).mock.calls).toHaveLength(1);
    await chatLine("ada", "1", lineIds());
  });

  it("asks again as a new command after a refusal, and as the same one after a lost connection", async () => {
    ready(chat());
    const ids = lineIds();
    const { messageId, commandId } = ids;
    for (const closed of [true, false]) {
      Object.assign(engineLink, { connection: { closed } });
      vi.mocked(threadCommand).mockRejectedValueOnce(new Error("no"));
      await expect(chatLine("ada", "1", ids)).rejects.toThrow("no");
      expect([ids.messageId === messageId, ids.commandId === commandId]).toEqual([true, closed]);
    }
    Object.assign(engineLink, { connection: null });
  });

  it("opens or launches a chat that cannot take it yet", async () => {
    chatStore.setState({ links: {}, chats: {} });
    const ids = lineIds();
    await chatLine("ada", "hello", ids);
    expect(sendChatLine).toHaveBeenCalledWith("ada", "hello", { by: "agent", ids });
    expect(threadCommand).not.toHaveBeenCalled();
  });
});
