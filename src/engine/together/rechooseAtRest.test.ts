// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { nodesStore } from "@/store/nodes";
import { chatStore } from "../chatStore";
import { applyItem, emptyChat, type ChatState } from "../reducer";
import { setRefusal } from "./choices";
import { applyChoicesAtRest } from "./rechoose";

vi.mock("@excalidraw/excalidraw", () => ({}));

const NODE = "chat-at-rest";
let sequence = 0;
/** The chat's one run, begun, in `status`. */
const run = (status: string) => (chat: ChatState) =>
  applyItem(chat, { kind: "event", sequence: ++sequence, event: { type: "run.updated", runId: "run-1", payload: { id: "run-1", ordinal: 1, status, begun: true } } });
/** Some news of the chat's that changes nothing of its runs. */
const news = () => chatStore.getState().update(NODE, (chat) => ({ ...chat, seen: chat.seen + 1 }));
const settle = () => vi.advanceTimersByTimeAsync(0);

beforeEach(async () => {
  vi.useFakeTimers();
  mockIPC(() => undefined);
  await nodesStore.getState().create(NODE, { workspaceId: "w1", kind: "terminal", payload: { title: "Flash", name: "Flash", agent: "claude", cwd: "C:/code", shell: "default", command: "", engine: { threadId: "t-flash", model: "claude-opus-5-6", launched: true } } });
  chatStore.getState().update(NODE, () => emptyChat);
  setRefusal(NODE, null);
});

afterEach(async () => {
  // Ends any wait a test left.
  applyChoicesAtRest(NODE, () => Promise.resolve(true));
  await vi.advanceTimersByTimeAsync(1000);
  vi.useRealTimers();
  nodesStore.setState({ nodes: {} });
  clearMocks();
});

describe("a chat's changed choices, taken once it rests", () => {
  it("waits for the quiet after the last change, then applies them once", async () => {
    const apply = vi.fn(() => Promise.resolve(true));
    applyChoicesAtRest(NODE, apply);
    await vi.advanceTimersByTimeAsync(500);
    applyChoicesAtRest(NODE, apply);
    await vi.advanceTimersByTimeAsync(500);
    expect(apply).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(400);
    expect(apply).toHaveBeenCalledTimes(1);
    news();
    await settle();
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it("waits for a chat at work to rest", async () => {
    chatStore.getState().update(NODE, run("running"));
    const apply = vi.fn(() => Promise.resolve(true));
    applyChoicesAtRest(NODE, apply);
    await vi.advanceTimersByTimeAsync(1000);
    news();
    await settle();
    expect(apply).not.toHaveBeenCalled();
    chatStore.getState().update(NODE, run("completed"));
    await settle();
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it("tries again at the chat's next news when they were not taken, and stops once the chat says why it cannot", async () => {
    const apply = vi.fn(() => Promise.resolve(false));
    applyChoicesAtRest(NODE, apply);
    await vi.advanceTimersByTimeAsync(1000);
    expect(apply).toHaveBeenCalledTimes(1);
    news();
    await settle();
    expect(apply).toHaveBeenCalledTimes(2);
    setRefusal(NODE, { missing: [{ kind: "skill", name: "review" }], why: null, text: "This chat was given the skill \"review\", which is not installed here." });
    news();
    await settle();
    expect(apply).toHaveBeenCalledTimes(3);
    news();
    await settle();
    expect(apply).toHaveBeenCalledTimes(3);
  });

  it("goes at once at the user's own press, and is tried again though the chat has no news", async () => {
    const apply = vi.fn().mockResolvedValueOnce(false).mockResolvedValue(true);
    applyChoicesAtRest(NODE, apply, 0);
    await settle();
    expect(apply).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect(apply).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(3000);
    expect(apply).toHaveBeenCalledTimes(2);
  });

  it("ends with the chat: a card closed meanwhile takes nothing", async () => {
    const apply = vi.fn(() => Promise.resolve(true));
    applyChoicesAtRest(NODE, apply);
    nodesStore.setState({ nodes: {} });
    await vi.advanceTimersByTimeAsync(1000);
    expect(apply).not.toHaveBeenCalled();
  });
});
