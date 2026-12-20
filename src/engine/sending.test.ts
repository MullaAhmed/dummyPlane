// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { closeChat, discardUnsent, openChat, sendAgain, sendChatLine, sendDraft } from "./chatSession";
import { chatOf, chatStore } from "./chatStore";
import { EngineCallError } from "./connection";
import { FakeConnection } from "./ported/fakeConnection";
import { superviseEngine, type EngineSupervisor } from "./supervisor";

vi.mock("@excalidraw/excalidraw", () => ({}));
const mocks = vi.hoisted(() => ({ link: null as unknown }));
vi.mock("./link", () => ({
  get engineLink() {
    return mocks.link;
  },
}));
vi.mock("./engine", () => ({ ensureKit: () => Promise.resolve(), ensureProject: () => Promise.resolve("project-1"), chatKit: () => Promise.resolve("claudeAgent"), modelSelection: (model: string) => ({ instanceId: "claudeAgent", model }) }));
vi.mock("@/ipc/engine", () => ({ engineBindChat: () => Promise.resolve(), engineUnbindChat: () => Promise.resolve(), engineStart: vi.fn() }));

const PAYLOAD = { agent: "claude", cwd: "C:/Work/example-project", engine: { threadId: "t1", model: "claude-sonnet-5-5" } } as unknown as TerminalPayload;
const MISSING = [{ _tag: "Fail", error: { message: "No orchestration projection exists for thread t1." } }];

type Payload = { commandId: string; messageId?: string; initialMessage?: { messageId: string }; text?: string };
/** A connection whose calls the test answers. A lost one fails the calls under way, as the real one does. */
class Line extends FakeConnection {
  readonly calls: { tag: string; payload: Payload; answer: () => void; refuse: (words: string) => void }[] = [];
  call<T = unknown>(tag?: string, payload?: unknown): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.calls.push({ tag: tag!, payload: payload as Payload, answer: () => resolve(undefined as T), refuse: (words) => reject(new EngineCallError(words)) });
      this.onClose((reason) => reject(new EngineCallError(`The engine's connection closed: ${reason}`)));
    });
  }
}

let lines: Line[];
const line = () => lines[lines.length - 1];
const link = () => mocks.link as EngineSupervisor;
const draft = () => chatStore.getState().drafts.n1 ?? "";
const write = (text: string) => chatStore.getState().setDraft("n1", text);
const shown = () => chatOf("n1").entries.map((entry) => (entry.kind === "message" ? `${entry.text}${entry.unsent ? " (not sent)" : entry.pending ? " (sending)" : ""}` : entry.kind));
const snapshot = (...messages: { id: string; text: string }[]) => ({
  kind: "snapshot",
  snapshotSequence: 1,
  projection: { thread: { id: "t1" }, messages: messages.map((message) => ({ role: "user", ...message })) },
});
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

async function open(first: unknown = snapshot()) {
  openChat("n1", PAYLOAD);
  await vi.waitFor(() => expect(line()?.streams).toHaveLength(1));
  line().streams[0].give(first);
  expect(chatStore.getState().links.n1).toEqual({ state: "ready" });
}

/** The connection is lost under what is being sent, and comes back: `first` is what the engine then says it holds. */
async function lostAndBack(first: unknown) {
  const before = lines.length;
  line().lose("socket closed");
  await settle();
  link().retryNow();
  await vi.waitFor(() => expect(lines.length).toBe(before + 1));
  await vi.waitFor(() => expect(line().streams).toHaveLength(1));
  if (first === null) line().streams[0].end(MISSING);
  else line().streams[0].give(first);
  await settle();
}

beforeEach(() => {
  lines = [];
  mocks.link = superviseEngine({
    connect: () => {
      lines.push(new Line());
      return Promise.resolve(line());
    },
    probe: () => Promise.resolve(),
    isBlocked: () => false,
  });
  nodesStore.setState({ nodes: { n1: { workspaceId: "w1", kind: "terminal", payload: PAYLOAD } } });
});

afterEach(() => {
  closeChat("n1");
  link().release();
  nodesStore.setState({ nodes: {} });
});

describe("a message the person sends", () => {
  it("leaves the field at once, and is the engine's once it says so", async () => {
    await open();
    write("Fix the login");
    const sent = sendDraft("n1");
    expect(draft()).toBe("");
    expect(shown()).toEqual(["Fix the login (sending)"]);
    await settle();
    line().calls[0].answer();
    await expect(sent).resolves.toBe(true);
    line().streams[0].give({ kind: "event", sequence: 2, event: { type: "message.updated", payload: { id: line().calls[0].payload.messageId, role: "user", text: "Fix the login" } } });
    expect(shown()).toEqual(["Fix the login"]);
  });

  it("sends nothing for a blank field, or while the engine is out of reach: the text stays", async () => {
    await open();
    write("  ");
    await expect(sendDraft("n1")).resolves.toBe(false);
    write("Fix the login");
    line().lose("socket closed");
    await expect(sendDraft("n1")).resolves.toBe(false);
    expect(draft()).toBe("Fix the login");
    expect(shown()).toEqual([]);
  });

  it("comes back to the field when the engine refused it, with why, and goes again under the same ids", async () => {
    await open();
    write("Fix the login");
    const sent = sendDraft("n1");
    await settle();
    line().calls[0].refuse("The folder is gone");
    await expect(sent).resolves.toBe(false);
    expect(draft()).toBe("Fix the login");
    expect(shown()).toEqual([]);
    expect(chatOf("n1").errors).toEqual(["The folder is gone"]);
    void sendDraft("n1");
    await settle();
    const [first, second] = line().calls.map(({ payload }) => [payload.messageId, payload.commandId]);
    expect(second).toEqual(first);
  });

  it("is a new message once its words were changed", async () => {
    await open();
    write("Fix the login");
    const sent = sendDraft("n1");
    await settle();
    line().calls[0].refuse("no");
    await sent;
    write("Fix the logout");
    void sendDraft("n1");
    await settle();
    expect(line().calls[1].payload.messageId).not.toBe(line().calls[0].payload.messageId);
    expect(line().calls[1].payload.commandId).not.toBe(line().calls[0].payload.commandId);
  });

  it("stays in the chat as not sent when something else is being written, to send again or to drop", async () => {
    await open();
    write("Fix the login");
    const sent = sendDraft("n1");
    await settle();
    write("And the tests");
    line().calls[0].refuse("no");
    await sent;
    expect(draft()).toBe("And the tests");
    expect(shown()).toEqual(["Fix the login (not sent)"]);
    const { messageId, commandId } = line().calls[0].payload;

    const again = sendAgain("n1", messageId!);
    expect(shown()).toEqual(["Fix the login (sending)"]);
    await settle();
    expect(line().calls[1].payload).toMatchObject({ messageId, commandId, text: "Fix the login" });
    line().calls[1].refuse("no");
    await expect(again).resolves.toBe(false);
    expect(shown()).toEqual(["Fix the login (not sent)"]);
    discardUnsent("n1", messageId!);
    expect(shown()).toEqual([]);
    expect(draft()).toBe("And the tests");
  });
});

describe("a message cut by a lost connection", () => {
  async function cut(text = "Fix the login") {
    await open();
    write(text);
    const sent = sendDraft("n1");
    await settle();
    return { sent, id: line().calls[0].payload.messageId! };
  }

  it("is neither taken back nor sent twice when the engine had it", async () => {
    const { sent, id } = await cut();
    await lostAndBack(snapshot({ id, text: "Fix the login" }));
    await expect(sent).resolves.toBe(true);
    expect(draft()).toBe("");
    expect(shown()).toEqual(["Fix the login"]);
    expect(chatOf("n1").errors).toEqual([]);
    expect(line().calls).toEqual([]);
  });

  it("stays in view, as being sent, until the engine can say", async () => {
    const { sent } = await cut();
    line().lose("socket closed");
    await settle();
    expect(shown()).toEqual(["Fix the login (sending)"]);
    expect(draft()).toBe("");
    void sent;
  });

  it("comes back to the field when the engine does not have it", async () => {
    const { sent } = await cut();
    await lostAndBack(snapshot());
    await expect(sent).resolves.toBe(false);
    expect(draft()).toBe("Fix the login");
    expect(shown()).toEqual([]);
  });

  it("comes back too when it was to launch the chat, and the chat was never launched", async () => {
    openChat("n1", PAYLOAD);
    await vi.waitFor(() => expect(line()?.streams).toHaveLength(1));
    line().streams[0].end(MISSING);
    await vi.waitFor(() => expect(chatStore.getState().links.n1).toEqual({ state: "ready" }));
    write("Hello");
    const sent = sendDraft("n1");
    await settle();
    expect(line().calls[0].tag).toBe("orchestration.launchThread");
    const ids = [line().calls[0].payload.commandId, line().calls[0].payload.initialMessage?.messageId];
    await lostAndBack(null);
    await expect(sent).resolves.toBe(false);
    expect(draft()).toBe("Hello");
    void sendDraft("n1");
    await settle();
    expect([line().calls[0].payload.commandId, line().calls[0].payload.initialMessage?.messageId]).toEqual(ids);
  });

  it("leaves the field again if the engine says later that it had it after all", async () => {
    const { sent, id } = await cut();
    await lostAndBack(snapshot());
    await sent;
    expect(draft()).toBe("Fix the login");
    line().streams[0].give({ kind: "event", sequence: 2, event: { type: "message.updated", payload: { id, role: "user", text: "Fix the login" } } });
    expect(draft()).toBe("");
    expect(shown()).toEqual(["Fix the login"]);
  });
});

describe("a line dummyPlane hands a chat", () => {
  it("never lands in the person's field, whatever becomes of it", async () => {
    await open();
    write("half a thought");
    const refused = sendChatLine("n1", "[dummyPlane] Batman reported");
    await settle();
    line().calls[0].refuse("no");
    await expect(refused).rejects.toThrow();
    expect(draft()).toBe("half a thought");
    write("");
    const lost = sendChatLine("n1", "[dummyPlane] Batman reported");
    const heard = expect(lost).rejects.toThrow();
    await settle();
    await lostAndBack(snapshot());
    await heard;
    expect(draft()).toBe("");
    expect(shown()).toEqual([]);
  });

  it("is not handed twice: cut by a lost connection, it counts as taken once the engine shows it", async () => {
    await open();
    const sent = sendChatLine("n1", "[dummyPlane] Batman reported");
    await settle();
    const id = line().calls[0].payload.messageId!;
    await lostAndBack(snapshot({ id, text: "[dummyPlane] Batman reported" }));
    await expect(sent).resolves.toBeUndefined();
  });

  it("is given back to its sender when the chat is closed under it", async () => {
    await open();
    const sent = sendChatLine("n1", "[dummyPlane] Batman reported");
    const heard = expect(sent).rejects.toThrow();
    await settle();
    line().lose("socket closed");
    await settle();
    closeChat("n1");
    await heard;
  });
});
