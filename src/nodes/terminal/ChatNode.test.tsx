// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { chatStore, type ChatLink } from "@/engine/chatStore";
import raw from "@/engine/fixtures/thread-stream.json";
import { activeRun, applyItem, emptyChat, pendingApprovals, withError, withSent, withStopAsked, withUnsent, type ChatState } from "@/engine/reducer";
import type { TerminalPayload } from "@/nodes/types";
import { setAnswerHold } from "@/lib/answerHold";
import { nodesStore } from "@/store/nodes";
import { liveControlAt } from "@/canvas/liveControls";
import { TerminalNode } from "./TerminalNode";
import { forgetWorktrees, keepWorkplace } from "./worktree";
import { hintOf } from "@/shell/hintOf.testing";

// What a press does, not when it counts: that is unreadAnswers.test.tsx's.
setAnswerHold(0);

const session = vi.hoisted(() => ({
  openChat: vi.fn(),
  retryChat: vi.fn(),
  /** What left the field: `sendDraft` stands for the session's, whose own rules are tested in `@/engine/sending.test.ts`. */
  sendChat: vi.fn((_nodeId: string, _text: string) => Promise.resolve(true)),
  sendDraft: (nodeId: string) => {
    const text = chatStore.getState().drafts[nodeId] ?? "";
    if (!text.trim()) return Promise.resolve(false);
    chatStore.getState().setDraft(nodeId, "");
    return session.sendChat(nodeId, text);
  },
  sendAgain: vi.fn((_nodeId: string, _messageId: string) => Promise.resolve(true)),
  discardUnsent: vi.fn(),
  stopChat: vi.fn((_nodeId: string, _by: string) => Promise.resolve()),
  answerChat: vi.fn((_nodeId: string, _requestId: string, _decision: string) => Promise.resolve(true)),
  closeChat: vi.fn(),
  // Asked only when an answer did not reach the engine: here it did, and was refused.
  ready: vi.fn(() => ({})),
}));
vi.mock("@/engine/chatSession", () => session);
const terminalHost = vi.hoisted(() => vi.fn());
vi.mock("./useTerminalHost", () => ({ useTerminalHost: terminalHost }));
vi.mock("@excalidraw/excalidraw", () => ({}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// A real 4-turn chat with the engine (src/engine/fixtures/thread-stream.json): seq 41-42 an approval to write hello.txt,
// 139 a run under way, the whole of it a finished chat.
type Item = { kind: string; sequence?: number; snapshotSequence?: number };
const STREAM = raw as unknown as Item[];
const seqOf = (item: Item) => item.sequence ?? item.snapshotSequence ?? 0;
const upTo = (sequence: number): ChatState => STREAM.filter((item) => seqOf(item) <= sequence).reduce(applyItem, emptyChat);
const whole = (): ChatState => STREAM.reduce(applyItem, emptyChat);

const MODEL = "claude-sonnet-5-6";
const payloadOf = (extra: Partial<TerminalPayload> = {}): TerminalPayload => ({
  title: "Claude · api",
  name: "Batman",
  agent: "claude",
  cwd: "C:/api",
  shell: "default",
  command: "",
  engine: { threadId: "thread-1", model: MODEL, effort: "medium" },
  ...extra,
});

let count = 0;
let root: Root | undefined;
let host: HTMLDivElement | undefined;

/** Puts a chat node on the canvas's record and draws it; `seed` sets its link and its words before it shows. */
async function mountChat(seed: { link?: ChatLink; chat?: ChatState; draft?: string } = {}, payload: TerminalPayload = payloadOf(), ipc: Parameters<typeof mockIPC>[0] = () => undefined) {
  const nodeId = `chat-${++count}`;
  mockIPC(ipc);
  await nodesStore.getState().create(nodeId, { workspaceId: "w1", kind: "terminal", payload });
  if (seed.link) chatStore.getState().setLink(nodeId, seed.link);
  if (seed.chat) chatStore.getState().update(nodeId, () => seed.chat!);
  if (seed.draft) chatStore.getState().setDraft(nodeId, seed.draft);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root!.render(<TerminalNode nodeId={nodeId} />));
  return { nodeId, host, payload };
}

/** What the chat is told while it is on screen: the engine's news, as the session would store it. */
const tell = (nodeId: string, change: (chat: ChatState) => ChatState) => act(async () => chatStore.getState().update(nodeId, change));

const field = () => host!.querySelector<HTMLTextAreaElement>("textarea")!;
const buttons = () => [...host!.querySelectorAll("button")];
const button = (text: string) => buttons().find((b) => b.textContent?.trim() === text);
/** The header's text: the agent's name, its model. */
const header = () => host!.querySelector("header")!.textContent ?? "";
/** Its foot's status line, as a terminal's: the word for where it stands (Working, Waiting…), for how long, its worktree. */
const standing = () => host!.querySelector("[data-agent-foot] [data-status-line]")!.textContent ?? "";

/** Opens every folded run of steps. */
const openWork = () => act(async () => host!.querySelectorAll<HTMLButtonElement>('[data-work="done"] > button').forEach((each) => each.click()));

/** Types into a React-controlled field. */
function type(target: HTMLTextAreaElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(target, value);
  target.dispatchEvent(new Event("input", { bubbles: true }));
}

/** A key pressed on `target` the way the webview sends it: a native keydown that bubbles and can be cancelled. */
function press(target: Element, key: string, init: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

beforeEach(() => {
  vi.clearAllMocks();
  session.sendChat.mockImplementation(() => Promise.resolve(true));
  session.answerChat.mockImplementation(() => Promise.resolve(true));
  chatStore.setState({ chats: {}, links: {}, drafts: {} });
});

afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = undefined;
  host = undefined;
  document.body.replaceChildren();
});

describe("a terminal node that is a chat", () => {
  it("draws the conversation and no xterm: nothing is mounted, so no process can start", async () => {
    const view = await mountChat({ link: { state: "ready" } });
    expect(view.host.querySelector("[data-chat]")).not.toBeNull();
    expect(view.host.querySelector(".xterm")).toBeNull();
    expect(terminalHost).not.toHaveBeenCalled();
  });

  it("opens its chat once, with its payload, and not again when it is drawn again", async () => {
    const view = await mountChat();
    expect(session.openChat).toHaveBeenCalledTimes(1);
    expect(session.openChat).toHaveBeenCalledWith(view.nodeId, expect.objectContaining({ name: "Batman", engine: { threadId: "thread-1", model: MODEL, effort: "medium" } }));
    // The chat's own news (its link, its words) draws it again without opening anything.
    await act(async () => void chatStore.getState().setLink(view.nodeId, { state: "ready" }));
    expect(session.openChat).toHaveBeenCalledTimes(1);
  });

  it("names the agent in its header, with a way to close it, and its model once, under its field", async () => {
    await mountChat({ link: { state: "ready" } });
    expect(header()).toContain("Batman");
    expect(header()).not.toContain("Sonnet 5.6");
    expect(host!.querySelector('button[aria-label="Model: Sonnet 5.6"]')).not.toBeNull();
    expect(host!.querySelector("header button")).not.toBeNull();
  });

  it("has a terminal's header and foot: Edit, More actions, Close, its router and Link, and nothing that acts on a process", async () => {
    await mountChat({ link: { state: "ready" } });
    const head = host!.querySelector("header")!;
    const labels = [...head.querySelectorAll("button")].map((b) => b.getAttribute("aria-label"));
    expect(labels).toEqual(expect.arrayContaining(["Open in the chat view", "Edit Batman", "More actions", "Close"]));
    // Remote Control and the switch to another CLI are a process's: a chat's agent mark is a still one.
    expect(head.querySelector("[data-remote]")).toBeNull();
    expect(labels).not.toContain("Agent");
    expect(head.querySelector("[data-chat-agent]")).not.toBeNull();
    const foot = host!.querySelector("[data-agent-foot]")!;
    expect(foot.querySelector("[data-link-toggle]")).not.toBeNull();
    expect(foot.textContent).toContain("Router");
  });

  it("has its permissions in its foot, once, and its model and effort under its field", async () => {
    await mountChat({ link: { state: "ready" } });
    const modes = [...host!.querySelectorAll("[data-chat-mode]")];
    expect(modes.map((mode) => mode.closest("[data-agent-foot]") !== null)).toEqual([true]);
    expect(host!.querySelector("[data-chat-effort]")!.closest("[data-chat-body]")).not.toBeNull();
  });

  it("takes a press on its header and foot whether or not it is the active node, as a terminal's (liveControls)", async () => {
    const view = await mountChat({ link: { state: "ready" } });
    // On the canvas: inside `.excalidraw`, under the node's own element (NodeHost).
    const canvas = document.createElement("div");
    canvas.className = "excalidraw";
    const node = document.createElement("div");
    node.setAttribute("data-node-id", view.nodeId);
    canvas.append(node);
    document.body.append(canvas);
    node.append(host!);
    const edit = host!.querySelector('header button[aria-label="Edit Batman"]')!;
    const more = host!.querySelector('header button[aria-label="More actions"]')!;
    const link = host!.querySelector("[data-agent-foot] [data-link-toggle]")!;
    for (const control of [edit, more, link]) expect(liveControlAt(control)).toEqual({ nodeId: view.nodeId, control });
  });
});

describe("before the chat can talk", () => {
  it("says the engine is starting while it connects, its field there already", async () => {
    await mountChat({ link: { state: "connecting" } });
    expect(host!.textContent).toContain("Starting the engine…");
    expect(standing()).toContain("Starting");
    expect(field()).not.toBeNull();
  });

  it("starts out connecting, a chat the store has no link for yet", async () => {
    await mountChat();
    expect(host!.textContent).toContain("Starting the engine…");
  });

  it("shows where the engine should be when it is missing, and Try again asks the chat to open again", async () => {
    const view = await mountChat({ link: { state: "missing", path: "C:/dummyPlane/engine/engine.exe" } });
    expect(host!.querySelector('[role="alert"]')!.textContent).toContain("The engine is not installed");
    expect(host!.querySelector('[role="alert"]')!.textContent).toContain("C:/dummyPlane/engine/engine.exe");
    expect(standing()).toContain("Failed");
    await act(async () => button("Try again")!.click());
    expect(session.retryChat).toHaveBeenCalledTimes(1);
    expect(session.retryChat).toHaveBeenCalledWith(view.nodeId, expect.objectContaining({ engine: { threadId: "thread-1", model: MODEL, effort: "medium" } }));
  });

  it("shows the engine's message when the link failed, with Try again", async () => {
    const view = await mountChat({ link: { state: "error", message: "connection refused on port 5173" } });
    const alert = host!.querySelector('[role="alert"]')!;
    expect(alert.textContent).toContain("The chat could not reach the engine");
    expect(alert.textContent).toContain("connection refused on port 5173");
    await act(async () => button("Try again")!.click());
    expect(session.retryChat).toHaveBeenCalledWith(view.nodeId, expect.anything());
  });

});

describe("the steps that have no words of their own", () => {
  it("names a sub-agent by its task, and a plan by how far it is", async () => {
    const item = (id: string, type: string, ordinal: number, more: object) => ({ kind: "event", sequence: 1000 + ordinal, event: { type: "turn-item.updated", payload: { id, type, runId: "r9", ordinal, status: "completed", title: null, ...more } } });
    const steps = [{ text: "Read", status: "completed" }, { text: "Write", status: "running" }];
    const chat = [item("s", "subagent", 1, { prompt: "Read the tests" }), item("p", "todo_list", 2, { steps })].reduce(applyItem, whole());
    await mountChat({ link: { state: "ready" }, chat });
    expect(host!.querySelector("[data-chat-agents]")!.textContent).toContain("Read the tests");
    expect(host!.querySelector("[data-chat-plan]")!.textContent).toContain("1 of 2");
  });
});

describe("a message sent while the agent works", () => {
  it("is shown above the field as waiting its turn, not in the conversation", async () => {
    const run = (ordinal: number, status: string) => ({ kind: "event", sequence: 1000 + ordinal, event: { type: "run.updated", payload: { id: `r${ordinal}`, ordinal, status } } });
    const sent = { kind: "event", sequence: 1010, event: { type: "message.updated", payload: { id: "m9", role: "user", text: "And the tests", runId: "r9" } } };
    const chat = [run(8, "running"), run(9, "queued"), sent].reduce(applyItem, whole());
    await mountChat({ link: { state: "ready" }, chat });
    const waiting = host!.querySelector('[aria-label="Waiting their turn"]')!;
    expect(waiting.textContent).toBe("NextAnd the testsSend now");
    expect(host!.textContent!.match(/And the tests/g)).toHaveLength(1);
    expect(standing()).toContain("Working");
    expect(button("Stop")).toBeDefined();
  });
});

describe("a chat that reconnects", () => {
  it("keeps the conversation and what is written, says so in its foot, and sends nothing meanwhile", async () => {
    await mountChat({ link: { state: "reconnecting" }, chat: whole(), draft: "half a thought" });
    expect(standing()).toContain("Reconnecting");
    expect(host!.textContent).toContain("hello.txt");
    expect(host!.querySelector('[role="alert"]')).toBeNull();
    expect(field()!.value).toBe("half a thought");
    await act(async () => void field()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(session.sendChat).not.toHaveBeenCalled();
    expect(field()!.value).toBe("half a thought");
  });
});

describe("a chat that can talk", () => {
  it("invites the first message when it is empty", async () => {
    await mountChat({ link: { state: "ready" } });
    expect(host!.textContent).toContain("Ask for anything");
    expect(host!.querySelector("[data-chat-user]")).toBeNull();
    expect(field()).not.toBeNull();
    expect(standing()).toContain("Ready");
  });

  it("shows the whole of a finished chat: what was asked, what was answered, what the agent did, and no approval", async () => {
    await mountChat({ link: { state: "ready" }, chat: whole() });
    // A finished run's steps are folded into one line each, and open on it.
    expect(host!.querySelectorAll("[data-chat-tool]")).toHaveLength(0);
    await openWork();
    const asked = [...host!.querySelectorAll("[data-chat-user]")].map((e) => e.textContent);
    expect(asked).toHaveLength(4);
    expect(asked[0]).toMatch(/^Create hello\.txt/);
    expect(asked[3]).toMatch(/^Which file did you creat/);
    // The agent's words, drawn as text.
    expect(host!.textContent).toContain("Done: hello.txt created");
    expect(host!.textContent).toContain("REFUSED.");
    expect(host!.querySelector('[role="log"]')!.getAttribute("aria-label")).toBe("Conversation with Batman");
    // What it did between its words: one line per tool, a file by its name, a tool by its title.
    expect(host!.querySelectorAll('[data-chat-tool]:not([data-chat-tool="assistant_message"])')).toHaveLength(4);
    expect(host!.querySelectorAll('[data-chat-tool="file_change"]')).toHaveLength(2);
    expect(host!.querySelectorAll('[data-chat-tool="dynamic_tool"]')).toHaveLength(2);
    const tools = [...host!.querySelectorAll("[data-chat-tool]")].map((e) => e.textContent);
    expect(tools).toEqual(expect.arrayContaining([expect.stringContaining("hello.txt"), expect.stringContaining("Move Board Card")]));
    // The engine's own line.
    expect(host!.textContent).toContain("Interrupted");
    expect(host!.querySelector("[data-approval]")).toBeNull();
    expect(host!.textContent).not.toContain("Ask for anything");
    expect(standing()).toContain("Ready");
  });

  it("marks a tool that failed", async () => {
    await mountChat({ link: { state: "ready" }, chat: whole() });
    // Said on the folded line already: a failure is never found only by opening it.
    expect([...host!.querySelectorAll("[data-work]")].filter((e) => e.textContent?.includes("1 failed"))).toHaveLength(1);
    await openWork();
    const failed = [...host!.querySelectorAll("[data-chat-tool]")].filter((e) => e.textContent?.includes("Failed"));
    expect(failed).toHaveLength(1);
    expect(failed[0].getAttribute("data-chat-tool")).toBe("file_change");
  });

  it("draws a message sent from here at once, last and quieter, until the engine echoes it", async () => {
    await mountChat({ link: { state: "ready" }, chat: withSent(whole(), "sent-1", "And one more thing") });
    const asked = [...host!.querySelectorAll("[data-chat-user]")];
    expect(asked).toHaveLength(5);
    expect(asked[4].textContent).toBe("And one more thing");
    // The words themselves are the quieter ones: the bubble, in its row.
    const quiet = (row: Element) => [...row.children].some((one) => one.classList.contains("rounded-2xl") && one.classList.contains("text-dp-text-2"));
    expect(quiet(asked[4])).toBe(true);
    expect(quiet(asked[3])).toBe(false);
  });
});

describe("an approval", () => {
  const asking = () => {
    const state = upTo(42);
    const [approval] = pendingApprovals(state);
    return { state, requestId: approval.id };
  };

  it("shows what the agent asks leave for, named, with Allow and Deny, and the foot says Waiting", async () => {
    const { state } = asking();
    await mountChat({ link: { state: "ready" }, chat: state });
    const card = host!.querySelector('[data-approval="file-change"]')!;
    expect(card).not.toBeNull();
    expect(card.textContent).toContain("Wants to change a file");
    expect(card.textContent).toContain("hello.txt");
    expect(standing()).toContain("Waiting");
    expect(button("Allow")!.disabled).toBe(false);
    expect(button("Deny")!.disabled).toBe(false);
  });

  it("shows a request before its words came, with no words", async () => {
    await mountChat({ link: { state: "ready" }, chat: upTo(41) });
    const card = host!.querySelector('[data-approval="file-change"]')!;
    expect(card).not.toBeNull();
    expect(card.querySelector("code")).toBeNull();
    expect(standing()).toContain("Waiting");
  });

  it("answers Allow with accept, naming the node and the request", async () => {
    const { state, requestId } = asking();
    const view = await mountChat({ link: { state: "ready" }, chat: state });
    await act(async () => button("Allow")!.click());
    expect(session.answerChat).toHaveBeenCalledTimes(1);
    expect(session.answerChat).toHaveBeenCalledWith(view.nodeId, requestId, "accept");
  });

  it("answers Deny with decline", async () => {
    const { state, requestId } = asking();
    const view = await mountChat({ link: { state: "ready" }, chat: state });
    await act(async () => button("Deny")!.click());
    expect(session.answerChat).toHaveBeenCalledWith(view.nodeId, requestId, "decline");
  });

  it("disables both buttons while the answer is on its way, and offers them again if it did not reach the engine", async () => {
    let settle: (reached: boolean) => void = () => undefined;
    session.answerChat.mockImplementation(() => new Promise<boolean>((resolve) => (settle = resolve)));
    const { state } = asking();
    await mountChat({ link: { state: "ready" }, chat: state });
    await act(async () => button("Allow")!.click());
    expect(button("Allow")!.disabled).toBe(true);
    expect(button("Deny")!.disabled).toBe(true);
    expect(host!.textContent).toContain("Sending…");
    // A second click while it is sent answers nothing twice.
    await act(async () => button("Allow")!.click());
    expect(session.answerChat).toHaveBeenCalledTimes(1);
    await act(async () => settle(false));
    expect(button("Allow")!.disabled).toBe(false);
    expect(button("Deny")!.disabled).toBe(false);
    expect(host!.textContent).not.toContain("Sending…");
  });

  it("keeps them disabled once the engine took the answer, until it settles the request", async () => {
    const { state, requestId } = asking();
    const view = await mountChat({ link: { state: "ready" }, chat: state });
    await act(async () => button("Allow")!.click());
    expect(button("Allow")!.disabled).toBe(true);
    // The engine settles it: the card goes.
    await tell(view.nodeId, (chat) => applyItem(chat, { kind: "event", sequence: 42.5, event: { type: "runtime-request.updated", payload: { ...chat.records.requests[requestId], status: "resolved", decision: "accept" } } }));
    expect(host!.querySelector("[data-approval]")).toBeNull();
    expect(standing()).not.toContain("Waiting");
  });

  it("names a command by what it would run", async () => {
    await mountChat({ link: { state: "ready" }, chat: upTo(58) });
    const card = host!.querySelector('[data-approval="command"]')!;
    expect(card.textContent).toContain("Wants to run a command");
    expect(card.textContent).toMatch(/move_board_card/);
  });
});

describe("where the chat stands, in its foot", () => {
  it("reads Working while a run runs", async () => {
    const running = upTo(139);
    expect(activeRun(running)).toBeDefined();
    expect(pendingApprovals(running)).toEqual([]);
    await mountChat({ link: { state: "ready" }, chat: running });
    expect(standing()).toContain("Working");
    expect(standing()).not.toContain("Waiting");
  });

  it("reads Waiting rather than Working while an approval is pending in a run", async () => {
    const state = upTo(42);
    expect(activeRun(state)).toBeDefined();
    await mountChat({ link: { state: "ready" }, chat: state });
    expect(standing()).toContain("Waiting");
    expect(standing()).not.toContain("Working");
  });

  it("goes from Working to Ready as the run settles, with the chat on screen", async () => {
    const view = await mountChat({ link: { state: "ready" }, chat: upTo(139) });
    expect(standing()).toContain("Working");
    await tell(view.nodeId, () => whole());
    expect(standing()).toContain("Ready");
  });

  it("reads Stopping from the click of Stop", async () => {
    const running = upTo(139);
    await mountChat({ link: { state: "ready" }, chat: withStopAsked(running, activeRun(running)!.id) });
    expect(standing()).toContain("Stopping");
  });

  it("reads Failed when the engine could not be reached", async () => {
    await mountChat({ link: { state: "error", message: "nope" } });
    expect(standing()).toContain("Failed");
  });

  it("shows no resume or restart card, as a stopped process would", async () => {
    await mountChat({ link: { state: "ready" } });
    expect(host!.textContent).not.toMatch(/Resume|Restart|Relaunch/i);
  });
});

describe("writing to the chat", () => {
  it("sends the text on Enter, with the node, and clears the field", async () => {
    const view = await mountChat({ link: { state: "ready" } });
    await act(async () => type(field(), "Write hello.txt"));
    expect(field().value).toBe("Write hello.txt");
    const enter = await act(async () => press(field(), "Enter"));
    expect(enter.defaultPrevented).toBe(true);
    expect(session.sendChat).toHaveBeenCalledTimes(1);
    expect(session.sendChat).toHaveBeenCalledWith(view.nodeId, "Write hello.txt");
    expect(field().value).toBe("");
  });

  it("sends from the Send button too", async () => {
    const view = await mountChat({ link: { state: "ready" } });
    expect(host!.querySelector<HTMLButtonElement>('button[aria-label="Send (Enter)"]')!.disabled).toBe(true);
    await act(async () => type(field(), "hi"));
    const send = host!.querySelector<HTMLButtonElement>('button[aria-label="Send (Enter)"]')!;
    expect(send.disabled).toBe(false);
    await act(async () => send.click());
    expect(session.sendChat).toHaveBeenCalledWith(view.nodeId, "hi");
    expect(field().value).toBe("");
  });

  it("writes a new line on Shift+Enter and sends nothing", async () => {
    await mountChat({ link: { state: "ready" } });
    await act(async () => type(field(), "line one"));
    const event = await act(async () => press(field(), "Enter", { shiftKey: true }));
    expect(event.defaultPrevented).toBe(false);
    expect(session.sendChat).not.toHaveBeenCalled();
    expect(field().value).toBe("line one");
  });

  it("sends nothing for an empty or blank field", async () => {
    await mountChat({ link: { state: "ready" } });
    await act(async () => press(field(), "Enter"));
    await act(async () => type(field(), "   "));
    await act(async () => press(field(), "Enter"));
    expect(session.sendChat).not.toHaveBeenCalled();
  });

  it("sends nothing while the engine cannot be reached: the words stay in the field", async () => {
    await mountChat({ link: { state: "error", message: "The engine did not answer in time" }, draft: "kept" });
    expect(field().value).toBe("kept");
    expect(host!.querySelector<HTMLButtonElement>('button[aria-label="Send (Enter)"]')!.disabled).toBe(true);
    expect(session.sendChat).not.toHaveBeenCalled();
  });

  it("offers to send again, or remove, a message that did not arrive", async () => {
    const view = await mountChat({ link: { state: "ready" }, chat: withUnsent(withSent(whole(), "m9", "Fix the login"), "m9"), draft: "something else" });
    expect(host!.textContent).toContain("Not sent");
    await act(async () => button("Send again")!.click());
    expect(session.sendAgain).toHaveBeenCalledWith(view.nodeId, "m9");
    await act(async () => button("Remove")!.click());
    expect(session.discardUnsent).toHaveBeenCalledWith(view.nodeId, "m9");
    expect(field().value).toBe("something else");
  });

  it("keeps a draft the node had before it was drawn again (a workspace switch)", async () => {
    await mountChat({ link: { state: "ready" }, draft: "half-written" });
    expect(field().value).toBe("half-written");
  });

  it("keeps its plain keys off the canvas: none in the field reaches a listener above the node", async () => {
    const view = await mountChat({ link: { state: "ready" } });
    const canvasKeys = vi.fn();
    view.host.addEventListener("keydown", canvasKeys);
    field().focus();
    await act(async () => press(field(), "a"));
    await act(async () => press(field(), "Backspace"));
    await act(async () => press(field(), "Delete"));
    await act(async () => press(field(), "ArrowLeft"));
    await act(async () => type(field(), "x"));
    await act(async () => press(field(), "Enter", { shiftKey: true }));
    await act(async () => press(field(), "Enter"));
    await act(async () => press(field(), "Escape"));
    expect(canvasKeys).not.toHaveBeenCalled();
  });

  it("keeps Ctrl and Meta chords off the canvas too, as a board's fields do: Ctrl+Z or Ctrl+D would act on the canvas", async () => {
    const view = await mountChat({ link: { state: "ready" } });
    const canvasKeys = vi.fn();
    view.host.addEventListener("keydown", canvasKeys);
    field().focus();
    await act(async () => press(field(), "z", { ctrlKey: true }));
    await act(async () => press(field(), "d", { ctrlKey: true }));
    await act(async () => press(field(), "k", { metaKey: true }));
    expect(canvasKeys).not.toHaveBeenCalled();
    // Not a send: with Ctrl or Meta, Enter hands the words to the work under way, and nothing works here.
    await act(async () => type(field(), "keep me"));
    await act(async () => press(field(), "Enter", { ctrlKey: true }));
    await act(async () => press(field(), "Enter", { metaKey: true }));
    expect(session.sendChat).not.toHaveBeenCalled();
    expect(field().value).toBe("keep me");
  });

  it("keeps the keys of the conversation off the canvas too", async () => {
    const view = await mountChat({ link: { state: "ready" }, chat: whole() });
    const canvasKeys = vi.fn();
    view.host.addEventListener("keydown", canvasKeys);
    await act(async () => press(view.host.querySelector('[role="log"]')!, "Delete"));
    expect(canvasKeys).not.toHaveBeenCalled();
  });

  it("lets go of the field on Escape", async () => {
    await mountChat({ link: { state: "ready" } });
    field().focus();
    expect(document.activeElement).toBe(field());
    await act(async () => press(field(), "Escape"));
    expect(document.activeElement).not.toBe(field());
  });

  it("does not send while an IME composition is under way", async () => {
    await mountChat({ link: { state: "ready" } });
    await act(async () => type(field(), "にほん"));
    await act(async () => press(field(), "Enter", { isComposing: true }));
    expect(session.sendChat).not.toHaveBeenCalled();
  });
});

describe("stopping a run", () => {
  it("offers Stop while a run runs, and Stop asks the chat to stop", async () => {
    const view = await mountChat({ link: { state: "ready" }, chat: upTo(139) });
    const stop = button("Stop")!;
    expect(stop).toBeDefined();
    expect(stop.disabled).toBe(false);
    await act(async () => stop.click());
    expect(session.stopChat).toHaveBeenCalledTimes(1);
    expect(session.stopChat).toHaveBeenCalledWith(view.nodeId, "person");
  });

  it("offers no Stop when nothing runs", async () => {
    await mountChat({ link: { state: "ready" }, chat: whole() });
    expect(button("Stop")).toBeUndefined();
    expect(button("Stopping…")).toBeUndefined();
  });

  it("reads Stopping… and is disabled while the stop awaits the run's end", async () => {
    const running = upTo(139);
    await mountChat({ link: { state: "ready" }, chat: withStopAsked(running, activeRun(running)!.id) });
    expect(button("Stop")).toBeUndefined();
    const stopping = button("Stopping…")!;
    expect(stopping).toBeDefined();
    expect(stopping.disabled).toBe(true);
    await act(async () => stopping.click());
    expect(session.stopChat).not.toHaveBeenCalled();
  });

  it("goes back to no Stop once the run settles", async () => {
    const running = upTo(139);
    const view = await mountChat({ link: { state: "ready" }, chat: withStopAsked(running, activeRun(running)!.id) });
    await tell(view.nodeId, () => whole());
    expect(button("Stopping…")).toBeUndefined();
    expect(button("Stop")).toBeUndefined();
  });

  it("still takes a message while a run runs: it is queued behind it", async () => {
    const view = await mountChat({ link: { state: "ready" }, chat: upTo(139) });
    await act(async () => type(field(), "and then?"));
    await act(async () => press(field(), "Enter"));
    expect(session.sendChat).toHaveBeenCalledWith(view.nodeId, "and then?");
  });
});

describe("the conversation's scroll", () => {
  it("keeps the bottom in sight as words arrive, and leaves one reading higher up alone", async () => {
    const view = await mountChat({ link: { state: "ready" }, chat: upTo(42) });
    const log = view.host.querySelector<HTMLElement>('[role="log"]')!;
    let top = 0;
    Object.defineProperties(log, {
      scrollHeight: { configurable: true, get: () => 1000 },
      clientHeight: { configurable: true, get: () => 100 },
      scrollTop: { configurable: true, get: () => top, set: (value: number) => void (top = value) },
    });
    // Still at the bottom as far as the node knows: the next words scroll to it.
    await tell(view.nodeId, () => upTo(58));
    expect(top).toBe(1000);
    // The reader goes up: the next words leave it where it is.
    top = 100;
    await act(async () => void log.dispatchEvent(new Event("scroll")));
    await tell(view.nodeId, () => upTo(139));
    expect(top).toBe(100);
  });
});

describe("the worktree a chat works in", () => {
  const WORKTREES: Record<string, unknown> = {
    "C:/api": { root: "C:/api", branch: "main", linked: false },
    "C:/api.worktrees/auth": { root: "C:/api.worktrees/auth", branch: "fix/auth", linked: true },
  };
  const shown = () => host!.querySelector<HTMLElement>("[data-agent-foot] [data-worktree]");
  const mounted = async (extra: Partial<TerminalPayload> = {}) => {
    forgetWorktrees();
    const view = await mountChat({ link: { state: "ready" } }, payloadOf(extra), (command, args) => (command === "git_worktree" ? (WORKTREES[(args as { path: string }).path] ?? null) : undefined));
    await act(async () => undefined);
    return view;
  };

  it("stands in its foot once its calls say it works in one; the project's own folder, as a terminal's foot says it", async () => {
    const { nodeId } = await mounted();
    const own = shown()!.textContent;
    expect(own).toContain("main");
    expect(own).not.toContain("fix/auth");
    await act(async () => keepWorkplace({ nodeId, folder: "C:/api.worktrees/auth", sessionId: null }));
    expect(shown()!.textContent).toBe("Worktree auth (fix/auth)");
    await act(async () => keepWorkplace({ nodeId, folder: "C:/api", sessionId: null }));
    expect(shown()!.textContent).toBe(own);
  });

  it("stands there from the start for a chat opened in one", async () => {
    await mounted({ cwd: "C:/api.worktrees/auth" });
    expect(await hintOf(shown()!)).toBe("Worktree C:/api.worktrees/auth · branch fix/auth");
  });
});

describe("an approval pinned out of the list (the lead's render: rows arriving above moved Allow under the pointer)", () => {
  it("draws the card just above the field, outside the scrolling conversation, which keeps its own record of the request", async () => {
    await mountChat({ link: { state: "ready" }, chat: upTo(42) });
    const log = host!.querySelector('[role="log"]')!;
    const card = host!.querySelector('[data-approval="file-change"]')!;
    expect(log.contains(card)).toBe(false);
    expect(card.closest("[data-pinned-approval]")).not.toBeNull();
    // The pinned card comes right before the field's row.
    expect(card.closest("[data-pinned-approval]")!.nextElementSibling?.querySelector("textarea")).not.toBeNull();
    const line = log.querySelector('[data-chat-request="waiting"]')!;
    expect(line.textContent).toContain("Asked to change a file");
    expect(line.textContent).toContain("hello.txt");
    expect(line.textContent).toContain("Waiting for you");
  });

  it("keeps the card where it is while the run's rows keep arriving above it", async () => {
    const view = await mountChat({ link: { state: "ready" }, chat: upTo(42) });
    const before = host!.querySelector("[data-pinned-approval]");
    await tell(view.nodeId, (chat) =>
      applyItem(chat, { kind: "event", sequence: 42.5, event: { type: "message.updated", payload: { id: "late", role: "assistant", text: "More words", runId: "run:thread:77f29052-2d53-46a9-9b76-4e4bdab75e85:ordinal:1" } } }),
    );
    expect(host!.querySelector("[data-pinned-approval]")).toBe(before);
    expect(host!.querySelector('[role="log"]')!.textContent).toContain("More words");
  });

  it("records how each request ended in the transcript, and pins nothing once none waits", async () => {
    await mountChat({ link: { state: "ready" }, chat: whole() });
    const outcomes = [...host!.querySelectorAll("[data-chat-request]")].map((line) => line.getAttribute("data-chat-request"));
    expect(outcomes).toEqual(["allowed", "allowed", "denied"]);
    expect(host!.querySelector("[data-pinned-approval]")).toBeNull();
  });

  it("pins the oldest of several, and says how many more wait their turn", async () => {
    const second = { kind: "event", sequence: 42.5, event: { type: "runtime-request.updated", runId: "run:thread:77f29052-2d53-46a9-9b76-4e4bdab75e85:ordinal:1", payload: { id: "r-second", kind: "command", status: "pending", responseCapability: { type: "live" } } } };
    const state = applyItem(upTo(42), second);
    expect(pendingApprovals(state)).toHaveLength(2);
    await mountChat({ link: { state: "ready" }, chat: state });
    expect(host!.querySelectorAll("[data-approval]")).toHaveLength(1);
    expect(host!.querySelector("[data-approval]")!.getAttribute("data-approval")).toBe("file-change");
    expect(host!.querySelector("[data-pinned-approval]")!.textContent).toContain("1 more request waits");
  });
});

describe("a chat whose turn was cut off", () => {
  const cutOff = (): ChatState => {
    const state = whole();
    return { ...state, runs: Object.fromEntries(Object.entries(state.runs).map(([id, run]) => [id, { ...run, status: "interrupted" }])) };
  };
  const goOn = () => host!.querySelector<HTMLButtonElement>("[data-agent-foot] [data-chat-continue]");

  it("offers Continue beside its word, a control of the card's, and one press sends one message", async () => {
    session.sendChat.mockClear();
    const { nodeId } = await mountChat({ link: { state: "ready" }, chat: cutOff() });
    const button = goOn()!;
    expect(button.textContent).toBe("Continue");
    expect(button.closest("[data-node-chrome]")).not.toBeNull();
    await act(async () => {
      button.click();
      button.click();
    });
    expect(session.sendChat.mock.calls).toEqual([[nodeId, "Continue what you were doing"]]);
    expect(goOn()).toBeNull();
  });

  it("offers it again when the message did not arrive", async () => {
    session.sendChat.mockResolvedValueOnce(false);
    await mountChat({ link: { state: "ready" }, chat: cutOff() });
    await act(async () => goOn()!.click());
    expect(goOn()).not.toBeNull();
  });

  it.each<[string, Parameters<typeof mountChat>[0]]>([
    ["over words the person typed", { link: { state: "ready" }, chat: cutOff(), draft: "no, do this" }],
    ["while a message of theirs is on its way", { link: { state: "ready" }, chat: withSent(cutOff(), "sent-1", "go on") }],
    ["on a finished chat", { link: { state: "ready" }, chat: whole() }],
    ["on a working chat", { link: { state: "ready" }, chat: upTo(139) }],
    ["on a waiting chat", { link: { state: "ready" }, chat: upTo(42) }],
    ["where the chat cannot be reached", { link: { state: "reconnecting" }, chat: cutOff() }],
  ])("does not offer it %s", async (_, seed) => {
    await mountChat(seed);
    expect(goOn()).toBeNull();
  });
});

describe("a failed chat's heading", () => {
  const failedWith = (error: string): ChatState => {
    const state = whole();
    return withError({ ...state, runs: Object.fromEntries(Object.entries(state.runs).map(([id, run]) => [id, { ...run, status: "failed" }])) }, error);
  };

  it.each([
    ["only says it stopped over an error the app knows", "Not logged in · Please run /login", "The agent stopped on an error"],
    ["says a message goes on over one it does not know", "boom", "The agent stopped on an error. Send a message to go on"],
  ])("%s", async (_, error, heading) => {
    await mountChat({ link: { state: "ready" }, chat: failedWith(error) });
    expect(host!.querySelector("[data-chat-failure] > div > p")!.textContent).toBe(heading);
  });
});

describe("a chat minimized to its card", () => {
  const reported = () => payloadOf({ minimized: true, lastReport: { status: "done", summary: "All 42 tests pass." } });

  it("is a terminal's small card: no conversation, field or foot is squeezed into it", async () => {
    const { nodeId } = await mountChat({ link: { state: "ready" }, chat: whole() }, reported());
    expect(host!.querySelector(`[data-minimized="${nodeId}"]`)!.textContent).toContain("All 42 tests pass.");
    expect(host!.querySelector("[role=log], textarea, [data-agent-foot]")).toBeNull();
    expect(session.openChat).toHaveBeenCalledWith(nodeId, expect.anything());
  });

  it("is the whole chat again once expanded, and its card once more when minimized", async () => {
    const { nodeId } = await mountChat({ link: { state: "ready" }, chat: whole() }, reported());
    await act(async () => host!.querySelector<HTMLElement>('[data-minimized] button[aria-label]')!.click());
    expect(host!.querySelector("[data-minimized]")).toBeNull();
    expect(field()).not.toBeNull();
    await act(async () => nodesStore.getState().update(nodeId, { minimized: true }));
    expect(host!.querySelector("textarea")).toBeNull();
  });
});

describe("a chat card short of room", () => {
  it("cuts what does not fit inside its body, and lets the field give way before its foot", async () => {
    await mountChat({ link: { state: "ready" }, chat: whole() });
    // happy-dom lays nothing out: these are the rules the measured rig stands on.
    const body = host!.querySelector("[data-chat-height]")!;
    expect(body.className).toContain("overflow-clip");
    expect(host!.querySelector("[role=log]")!.parentElement!.className).toContain("overflow-clip");
    expect(host!.querySelector("[data-takes-files]")!.parentElement!.className).toContain("[@container(max-height:5rem)]:hidden");
    expect(field().className).toContain("cqh");
    expect(host!.querySelector("[data-agent-foot]")!.closest("[data-chat-height]")).toBeNull();
  });
});
