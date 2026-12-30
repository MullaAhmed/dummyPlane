// The rows of a chat's menu in the view that the app runs: said as the card says them, run only when the card would.
import { beforeEach, describe, expect, it, vi } from "vitest";

// Excalidraw does not load under Vitest; the stores only reach it.
vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" } }));
const sendChat = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("@/engine/chatSession", async (original) => ({ ...(await original<typeof import("@/engine/chatSession")>()), sendChat }));
const busy = vi.hoisted(() => ({ run: undefined as object | undefined }));
vi.mock("@/engine/reducer", async (original) => ({ ...(await original<typeof import("@/engine/reducer")>()), activeRun: () => busy.run }));
vi.mock("@/engine/cardsAnywhere", () => ({ readCardsOf: async () => undefined }));
const listed = vi.hoisted(() => ({ chats: {} as Record<string, object> }));
vi.mock("@/engine/manage/live", () => ({ chatChanges: { view: () => listed.chats } }));

const { chatMenuOf, chatMenuWords, runChatRow } = await import("./chatMenu");
const { nodesStore } = await import("@/store/nodes");
const { uiStore } = await import("@/store/ui");

const engine = { threadId: "th-1", model: "claude-sonnet-5-6", launched: true as const };
const nodeOf = (threadId: string) => (threadId === "th-1" ? "n-1" : undefined);
const notes = vi.fn();
const press = (id: string, threadId = "th-1") => runChatRow({ threadId, id }, nodeOf, notes);

beforeEach(() => {
  sendChat.mockClear();
  notes.mockClear();
  busy.run = undefined;
  listed.chats = {};
  nodesStore.setState({ nodes: { "n-1": { id: "n-1", kind: "terminal", workspaceId: "w1", payload: { title: "Ada", name: "Ada", agent: "claude", cwd: "D:/p", shell: "default", command: "", engine } } } } as never);
});

describe("a chat's menu, as the app says it to the view", () => {
  it("names the rows as the card does", () => {
    const rows = chatMenuOf("n-1", "th-1").rows;
    expect(rows.map((row) => [row.id, row.label])).toEqual([
      ["terminal.review", "Review changes"],
      ["terminal.note", "Quick note"],
      ["terminal.duplicate", "Duplicate"],
      ["terminal.copyDummyPlaneLink", "Copy link for agents"],
      ["terminal.link", "Link to an agent"],
      ["chat.restart", "Restart the chat"],
      ["chat.compact", "Compact the conversation"],
      ["terminal.terminalView", "Terminal view"],
      ["terminal.terminalViewRemote", "Terminal view with Remote Control"],
    ]);
    expect(chatMenuWords()).toMatchObject({ find: "Find in this chat", unsettle: "Reopen", "copy-thread": "Copy link" });
  });

  it("greys a row with the card's reason, and does not run it", async () => {
    busy.run = {};
    expect(chatMenuOf("n-1", "th-1").rows.find((row) => row.id === "chat.compact")).toMatchObject({ off: "It is at work: stop it first" });
    await press("chat.compact");
    expect(sendChat).not.toHaveBeenCalled();
  });

  it("runs the card's command for the row the page asks", async () => {
    await press("chat.compact");
    expect(sendChat).toHaveBeenCalledWith("n-1", "/compact");
  });

  it("runs nothing but its own rows, for a chat it knows", async () => {
    const setLinking = vi.spyOn(uiStore.getState(), "setLinking");
    await press("terminal.close");
    await press("chat.compact", "th-2");
    await runChatRow({ id: "chat.compact" }, nodeOf, notes);
    expect(sendChat).not.toHaveBeenCalled();
    expect(setLinking).not.toHaveBeenCalled();
    expect(nodesStore.getState().isClosed("n-1")).toBe(false);
  });
});
