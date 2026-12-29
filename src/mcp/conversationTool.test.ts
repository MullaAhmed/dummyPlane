// @vitest-environment happy-dom
import { mockIPC } from "@tauri-apps/api/mocks";
import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import { canvasStore } from "@/canvas/canvasStore";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { answer } from "./router";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/engine/conversations", () => ({
  conversations: vi.fn(async () => [
    { kind: "chat", id: "t1", title: "Fix the login", folder: "C:/code", at: Date.parse("2026-12-20T10:00:00Z"), card: { nodeId: "ada", name: "Ada" } },
    { kind: "session", id: "11111111-2222-4333-8444-555555555555", title: "Exports page", at: 0, card: { nodeId: "bruce", name: "Bruce", terminal: true } },
  ]),
  openConversation: vi.fn(async () => ({ ok: true, nodeId: "ada", workspaceId: "w1" })),
}));

vi.mock("@/engine/sessions", () => ({ connected: vi.fn(async () => ({})) }));
vi.mock("@/links/resolve", () => ({ ownerOf: vi.fn(async () => "engine") }));

import { conversations, openConversation } from "@/engine/conversations";
import { ownerOf } from "@/links/resolve";

const call = async (nodeId: string, args: Record<string, unknown>) => {
  const result = (await answer({ callId: 1, nodeId, method: "tools/call", params: { name: "open_conversation", arguments: args } })) as { content: { text: string }[]; isError?: boolean };
  return { text: result.content[0].text, refused: result.isError === true };
};

beforeAll(async () => {
  mockIPC(() => undefined);
  workspacesStore.setState({ activeId: "w1" });
  canvasStore.setState({ api: { getSceneElements: () => [], getSceneElementsIncludingDeleted: () => [] } as never });
  await nodesStore.getState().create("batman", { workspaceId: "w1", kind: "terminal", payload: { title: "", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "", permission: "edits" } });
  await nodesStore.getState().create("ada", { workspaceId: "w1", kind: "terminal", payload: { title: "", name: "Ada", agent: "claude", cwd: "C:/code", shell: "default", command: "", engine: { threadId: "t1", model: "m" } } });
});

beforeEach(() => vi.clearAllMocks());

it("lists the conversations, chats then sessions, with where each stands", async () => {
  const { text, refused } = await call("batman", { words: "login" });
  expect(refused).toBe(false);
  // Its own folder's by default.
  expect(conversations).toHaveBeenCalledWith({ words: "login", folder: "C:/code", limit: 15 });
  expect(text).toBe("- chat t1: Fix the login (C:/code, 2026-12-20, on the canvas as Ada)\n- session 11111111-2222-4333-8444-555555555555: Exports page (held by Bruce's terminal)");
});

it("opens one beside the agent, never above the agent's own mode, and says which card has it", async () => {
  const { text } = await call("batman", { session: "11111111-2222-4333-8444-555555555555" });
  expect(openConversation).toHaveBeenCalledWith({ session: "11111111-2222-4333-8444-555555555555" }, expect.objectContaining({ workspaceId: "w1", by: "batman", ceiling: "edits" }));
  expect(text).toContain("Ada opened beside you");
  vi.mocked(openConversation).mockResolvedValueOnce({ ok: false, why: "Its terminal holds it" });
  expect(await call("batman", { thread: "t1" })).toEqual({ text: "Not opened: Its terminal holds it.", refused: true });
  expect((await call("batman", { thread: "t1", session: "x" })).refused).toBe(true);
});

it("holds a conversation opened by another tool's agent that names no permission to asking", async () => {
  await nodesStore.getState().create("cody", { workspaceId: "w1", kind: "terminal", payload: { title: "", name: "Cody", agent: "codex", cwd: "C:/code", shell: "default", command: "" } });
  await call("cody", { thread: "t1" });
  expect(openConversation).toHaveBeenCalledWith({ thread: "t1" }, expect.objectContaining({ by: "cody", ceiling: "asks" }));
});

const ENV = "42918a75-1b2c-4d3e-8f90-0123456789ab";
const THREAD = "a146d979-0b1c-4d2e-9f30-abcdefabcdef";

it("opens an upstream link of this engine as its thread, by the same gate, and refuses the rest plainly", async () => {
  await call("batman", { link: `https://app.t3.codes/threads/${ENV}/${THREAD}` });
  expect(openConversation).toHaveBeenCalledWith({ thread: THREAD }, expect.objectContaining({ by: "batman", ceiling: "edits" }));
  vi.mocked(ownerOf).mockResolvedValueOnce("t3-home");
  expect((await call("batman", { link: `https://app.t3.codes/threads/${ENV}/${THREAD}` })).text).toContain("person's own T3 Code");
  vi.mocked(ownerOf).mockResolvedValueOnce("unknown");
  expect((await call("batman", { link: `https://app.t3.codes/threads/${ENV}/${THREAD}` })).refused).toBe(true);
  for (const hostile of ["https://evil.com/threads/x/y", `https://app.t3.codes/threads/${ENV}/..%2F..`, "dummyplane://terminal/batman", "C:/Windows"]) {
    expect((await call("batman", { link: hostile })).refused).toBe(true);
  }
  expect((await call("batman", { link: `https://app.t3.codes/threads/${ENV}/${THREAD}`, thread: "t1" })).refused).toBe(true);
  expect(openConversation).toHaveBeenCalledTimes(1);
});
