// @vitest-environment happy-dom
// First: it counts what React draws, and must be there before React is.
import { redraws } from "./testRedraws";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { chatStore } from "@/engine/chatStore";
import { applyItem, emptyChat, type ChatState } from "@/engine/reducer";
import { nodesStore } from "@/store/nodes";
import { TerminalNode } from "@/nodes/terminal/TerminalNode";
import { chatViewStore } from "./chatViewStore";
import { takeAsked } from "./client/files";

vi.mock("@/engine/chatSession", () => ({ openChat: vi.fn(), retryChat: vi.fn(), sendAgain: vi.fn(), sendDraft: vi.fn(), discardUnsent: vi.fn(), stopChat: vi.fn(), answerChat: vi.fn(), closeChat: vi.fn() }));
vi.mock("@excalidraw/excalidraw", () => ({}));
const toast = vi.hoisted(() => vi.fn());
vi.mock("sonner", async (original) => ({ ...(await original<object>()), toast }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let sequence = 0;
const event = (type: string, payload: Record<string, unknown>) => ({ kind: "event", sequence: ++sequence, event: { type, runId: payload.runId, payload } });
const run = (n: number, status: string) => event("run.updated", { id: `run-${n}`, ordinal: n, status });
const item = (n: number, at: number, type: string, more: Record<string, unknown> = {}) => event("turn-item.updated", { id: `item-${n}-${at}`, type, runId: `run-${n}`, ordinal: n * 1000 + at, status: "completed", ...more });
const said = (n: number, at: number, role: "user" | "assistant", text: string, streaming = false) => [
  item(n, at, `${role}_message`, { messageId: `message-${n}-${at}` }),
  event("message.updated", { id: `message-${n}-${at}`, runId: `run-${n}`, role, text, streaming }),
];

/** A turn that changed a file, then one at work that has begun to write. */
function conversation(): ChatState {
  const chat = [run(1, "completed"), ...said(1, 1, "user", "A question"), ...said(1, 2, "assistant", "An answer"), run(2, "running"), ...said(2, 1, "user", "Another"), ...said(2, 2, "assistant", "It begins", true)].reduce<ChatState>(applyItem, emptyChat);
  const checkpoint = { id: "cp-1", appRunOrdinal: 1, runId: "run-1", status: "ready", files: [{ path: "a.ts", kind: "modified", additions: 1, deletions: 0 }] };
  return { ...chat, records: { ...chat.records, checkpoints: { "cp-1": checkpoint } } };
}

it("draws the reply alone for a piece of text, the line under an earlier turn left as it was", async () => {
  mockIPC(() => undefined);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  await nodesStore.getState().create("lined", { workspaceId: "w1", kind: "terminal", payload: { title: "Quill", name: "Quill", agent: "claude", cwd: "C:/example-project", shell: "default", command: "", engine: { threadId: "lined", model: "claude-haiku-4-5" } } });
  chatStore.getState().setLink("lined", { state: "ready" });
  chatStore.getState().update("lined", conversation);
  await act(async () => root.render(<TerminalNode nodeId="lined" />));
  expect(host.querySelector("[data-turn-line]")?.textContent).toBe("1 file changed");
  const drawn = await redraws(() => act(async () => chatStore.getState().update("lined", (chat) => applyItem(chat, { kind: "text-delta", sequence: ++sequence, target: "message", id: "message-2-2", offset: 9, chunk: " to write" }))));
  expect(drawn).toEqual({ ReplyRow: 1, Markdown: 1 });
  expect(host.textContent).toContain("It begins to write");
  await act(async () => host.querySelector<HTMLButtonElement>("[data-turn-line]")!.click());
  // The Chat view opens on this chat, and its page is asked for that very turn.
  expect(chatViewStore.getState().nodeId).toBe("lined");
  expect(takeAsked()).toEqual({ threadId: "lined", runId: "run-1" });
  expect(toast).not.toHaveBeenCalled();
  // The engine could not keep them: said, and nothing opens on another turn's.
  chatViewStore.setState({ nodeId: null });
  await act(async () => chatStore.getState().update("lined", (chat) => ({ ...chat, records: { ...chat.records, checkpoints: { "cp-1": { ...chat.records.checkpoints["cp-1"], status: "missing" } } } })));
  await act(async () => host.querySelector<HTMLButtonElement>("[data-turn-line]")!.click());
  expect(toast).toHaveBeenCalledExactlyOnceWith("The changes of that turn are gone", expect.anything());
  expect(takeAsked()).toBeNull();
  expect(chatViewStore.getState().nodeId).toBeNull();
  await act(async () => root.unmount());
});
