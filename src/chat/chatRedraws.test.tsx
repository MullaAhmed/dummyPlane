// @vitest-environment happy-dom
// First: it counts what React draws, and must be there before React is.
import { redraws } from "./testRedraws";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { chatStore } from "@/engine/chatStore";
import { applyItem, emptyChat, type ChatState } from "@/engine/reducer";
import { nodesStore } from "@/store/nodes";
import { TerminalNode } from "@/nodes/terminal/TerminalNode";

vi.mock("@/engine/chatSession", () => ({ openChat: vi.fn(), retryChat: vi.fn(), sendAgain: vi.fn(), sendDraft: vi.fn(), discardUnsent: vi.fn(), stopChat: vi.fn(), answerChat: vi.fn(), closeChat: vi.fn() }));
vi.mock("@excalidraw/excalidraw", () => ({}));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let sequence = 0;
const event = (type: string, payload: Record<string, unknown>) => ({ kind: "event", sequence: ++sequence, event: { type, runId: payload.runId, payload } });
const run = (n: number, status: string) => event("run.updated", { id: `run-${n}`, ordinal: n, status });
const item = (n: number, at: number, type: string, more: Record<string, unknown> = {}) => event("turn-item.updated", { id: `item-${n}-${at}`, type, runId: `run-${n}`, ordinal: n * 1000 + at, status: "completed", ...more });
const said = (n: number, at: number, role: "user" | "assistant", text: string, streaming = false) => [
  item(n, at, `${role}_message`, { messageId: `message-${n}-${at}` }),
  event("message.updated", { id: `message-${n}-${at}`, runId: `run-${n}`, role, text, streaming }),
];
const step = (n: number, at: number, more: Record<string, unknown> = {}) => item(n, at, "command_execution", { input: `echo ${at}`, output: "done", ...more });
const asks = (n: number, at: number) => [event("runtime-request.updated", { id: `request-${n}`, kind: "command", status: "resolved", decision: "accept", runId: `run-${n}` }), item(n, at, "approval_request", { requestId: `request-${n}`, requestKind: "command", prompt: "git commit" })];
/** Ten turns that ended, each with steps, a request and an answer, then one at work that has begun to write. */
const conversation = (): ChatState =>
  [
    ...Array.from({ length: 10 }, (_, i) => i + 1).flatMap((n) => [run(n, "completed"), ...said(n, 1, "user", `Question ${n}`), step(n, 2), step(n, 3), ...asks(n, 4), step(n, 5), ...said(n, 6, "assistant", `Answer ${n}`)]),
    run(11, "running"),
    ...said(11, 1, "user", "The last question"),
    step(11, 2, { status: "running", output: null }),
    ...said(11, 3, "assistant", "It begins", true),
  ].reduce<ChatState>(applyItem, emptyChat);

let root: Root;
let host: HTMLDivElement;
let count = 0;

/** Two chats side by side, as on a canvas; their node ids. */
async function canvas(): Promise<[string, string]> {
  const ids: [string, string] = [`speed-${++count}`, `speed-${++count}`];
  for (const id of ids) {
    await nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload: { title: id, name: id, agent: "claude", cwd: "C:/api", shell: "default", command: "", engine: { threadId: id, model: "claude-haiku-4-5" } } });
    chatStore.getState().setLink(id, { state: "ready" });
    chatStore.getState().update(id, conversation);
  }
  await act(async () => root.render(ids.map((id) => <TerminalNode key={id} nodeId={id} />)));
  // Their earlier turns come a moment after the last ones (`useUndrawn`).
  while (host.querySelectorAll("[data-chat-user]").length < 22) await act(async () => new Promise((resolve) => setTimeout(resolve, 10)));
  return ids;
}

const tell = (id: string, ...items: unknown[]) => redraws(() => act(async () => chatStore.getState().update(id, (chat) => items.reduce<ChatState>(applyItem, chat))));
const words = (text: string, offset: number) => ({ kind: "text-delta", sequence: ++sequence, target: "message", id: "message-11-3", offset, chunk: text });
const type = (id: string, text: string) => redraws(() => act(async () => chatStore.getState().setDraft(id, text)));
const ROWS = ["WorkRow", "StepRow", "RequestRow", "StillRow", "MessageRow", "ReplyRow", "Markdown"];
const rowsOf = (drawn: Record<string, number>) => Object.fromEntries(Object.entries(drawn).filter(([name]) => ROWS.includes(name)));

beforeEach(() => {
  mockIPC(() => undefined);
  chatStore.setState({ chats: {}, links: {}, drafts: {} });
  host = document.body.appendChild(document.createElement("div"));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
});

describe("what a chat draws again", () => {
  it("is the last row alone for a piece of text, in the chat it came to", async () => {
    const [id, other] = await canvas();
    expect(await tell(id, words(" to write", 9))).toEqual({ ReplyRow: 1, Markdown: 1 });
    const shown = (nodeId: string) => host.querySelector(`[data-terminal="${nodeId}"]`)!.textContent;
    expect(shown(id)).toContain("It begins to write");
    expect(shown(other)).not.toContain("to write");
  });

  it("is that one row too once the reply ends, with the words it ended on", async () => {
    const [id] = await canvas();
    await tell(id, words(" to write", 9));
    const drawn = await tell(id, event("message.updated", { id: "message-11-3", runId: "run-11", role: "assistant", text: "It begins to write, then ends.", streaming: false }));
    expect(rowsOf(drawn)).toEqual({ StillRow: 1, ReplyRow: 1, Markdown: 1 });
    expect(host.textContent).toContain("It begins to write, then ends.");
  });

  it("is the steps' own row for a step that ends, the failed one counted", async () => {
    const [id] = await canvas();
    const drawn = await tell(id, step(11, 2, { output: "", exitCode: 1 }));
    expect(rowsOf(drawn)).toEqual({ WorkRow: 1 });
    // Over, it folds with the others: the line says one failed.
    expect([...host.querySelectorAll("[data-work]")].map((row) => row.textContent).join("\n")).toContain("1 failed");
  });

  it("is none of the conversation for a letter typed in the field", async () => {
    const [id] = await canvas();
    await type(id, "a");
    const drawn = await type(id, "ab");
    expect(rowsOf(drawn)).toEqual({});
    expect(drawn.ChatComposer).toBe(1);
    expect(drawn.ChatHeader).toBeUndefined();
    expect(drawn.TerminalHeader).toBeUndefined();
    expect(drawn.AgentFoot).toBeUndefined();
    expect(drawn.ModelChoice).toBeUndefined();
    expect(drawn.ModeChoice).toBeUndefined();
  });
});
