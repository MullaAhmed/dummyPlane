// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { chatStore } from "@/engine/chatStore";
import { emptyChat, type ChatState } from "@/engine/reducer";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore, terminalOf } from "@/store/nodes";
import { installChatWork } from "./chatWork";
import { onAgentReported } from "./minimize";

vi.mock("@/canvas/sceneCache", () => ({ cachedElements: vi.fn(), editStoredScene: vi.fn() }));

const chat: TerminalPayload = { title: "", name: "Quill", agent: "claude", cwd: "C:/p", shell: "default", command: "", engine: { threadId: "t1", model: "claude-sonnet-5-5", launched: true } };
/** The chat's runs, by ordinal: whether each still works. */
const runs = (...working: boolean[]) => {
  const all = Object.fromEntries(working.map((works, i) => [`r${i + 1}`, { id: `r${i + 1}`, ordinal: i + 1, begun: true, status: works ? "running" : "completed" }]));
  chatStore.setState({ chats: { quill: { ...emptyChat, runs: all } as ChatState } });
};
const card = () => terminalOf(nodesStore.getState().nodes.quill)!;

let off: () => void;
beforeEach(() => {
  chatStore.setState({ chats: {} });
  nodesStore.setState({ nodes: { quill: { kind: "terminal", workspaceId: "w1", payload: chat } } } as never);
  off = installChatWork();
});
afterEach(() => off());

it("opens a chat's card when it works again after its report, and takes the report off it", () => {
  runs(true);
  onAgentReported("quill", "termine", "All done");
  expect(card().minimized).toBe(true);
  // The run it reported from ends a moment later: it is still finished.
  runs(false);
  expect(card().minimized).toBe(true);
  runs(false, true);
  expect(card().minimized).toBeUndefined();
  expect(card().lastReport).toBeUndefined();
});

it("leaves a card the person folded alone while its chat goes on", () => {
  runs(false);
  nodesStore.getState().update("quill", { minimized: true });
  runs(false, true);
  expect(card().minimized).toBe(true);
});

it("opens one that reported before the app started, at its next run", () => {
  nodesStore.getState().update("quill", { minimized: true, lastReport: { status: "done", summary: "All done" } });
  runs(false);
  expect(card().minimized).toBe(true);
  runs(false, true);
  expect(card().minimized).toBeUndefined();
});
