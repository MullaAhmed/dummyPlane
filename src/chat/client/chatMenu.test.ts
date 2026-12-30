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
const { arranged } = await import("../../../t3/chatMenu");
const { menuFor } = await import("@/engine/manage/menu");
const { chat: engineChat } = await import("@/engine/ported/engineRow");
const { chatListMessages } = await import("../list/messages");
const { messages } = await import("@/i18n");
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

  // Flash's finding, 2026-12-30: a waiting chat's Settle was greyed on its card and offered in the view, where the engine refuses it.
  const run = { latestRunId: "r", latestRunRequestedAt: "2026-04-01T09:00:00.000Z" };
  const states = {
    ready: { ...run, status: "completed", latestRunCompletedAt: "2026-04-01T09:05:00.000Z" },
    working: { ...run, status: "running", activeRunId: "r" },
    waiting: { ...run, status: "running", activeRunId: "r", pendingRuntimeRequest: { id: "q", kind: "command", createdAt: "2026-04-01T09:01:00.000Z", blocking: true } },
  };
  it.each(Object.entries(states))("is one on the card, in the view and in a browser for a %s chat: the same rows greyed, for the same reason", (state, raw) => {
    const chat = engineChat("th-1", raw);
    listed.chats = { "th-1": chat };
    busy.run = state === "ready" ? undefined : {};
    const { greyed, menu } = messages(chatListMessages);
    // The card's rows of "In the chat list" (`ChatRows.tsx`), and its Stop, which it has while the chat works.
    const card = menuFor([chat], { now: new Date().toISOString(), groupsOn: false }).flatMap((item) => (["pin", "settle", "snooze", "markUnread"].includes(item.id) ? [[menu[item.id as "pin"], item.disabled && greyed[item.disabled]]] : []));
    expect(card.map(([name]) => name)).toEqual(["Pin", "Settle", "Snooze", "Mark unread"]);
    // What the page offers of itself: Settle always, Mark unread only where it can be.
    const page = ["pin", "settle", "snooze", ...(state === "ready" ? ["mark-unread"] : []), "archive", "dp-close"].map((id) => ({ id, label: id, ...(state !== "ready" && (id === "snooze" ? state === "waiting" : id === "archive") ? { disabled: true } : {}) }));
    const said = chatMenuOf("n-1", "th-1");
    const list = (rows: ReturnType<typeof arranged>) => rows.filter((row) => ["Pin", "Settle", "Snooze", "Mark unread"].includes(row.label)).map((row) => [row.label, row.disabled ? row.why : null]);
    const view = arranged(page, said, chatMenuWords());
    expect(list(view)).toEqual(card);
    expect(list(arranged(page.filter(({ id }) => id !== "dp-close"), { off: said.off }, chatMenuWords()))).toEqual(card);
    expect(view.slice(-2).map((row) => row.label)).toEqual([state === "ready" ? "Archive" : "Stop its work", "dp-close"]);
    expect(card[1]![1]).toBe({ ready: null, working: "It is still working", waiting: "It waits for your answer first" }[state]);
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
