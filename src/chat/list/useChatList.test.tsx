// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import type { ChangeResult } from "@/engine/manage/changes";
import { shellStore } from "@/engine/roster";
import { emptyShell } from "@/engine/shell";
import type { Project } from "@/ipc/db";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import { chatViewStore } from "../chatViewStore";
import type { ChatListActions, ChatListShown } from "./shown";
import { minutesAgo } from "./testChats";
import { useChatList } from "./useChatList";

const calls = vi.hoisted(() => ({
  change: vi.fn(),
  openThread: vi.fn(),
  removeNodes: vi.fn(),
  removeStored: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  search: vi.fn(),
  putAway: vi.fn(() => Promise.resolve()),
  bringBack: vi.fn(() => Promise.resolve()),
}));
vi.mock("@/engine/archivedCards", async (original) => ({ ...(await original<object>()), putCardsAway: calls.putAway, bringCardsBack: calls.bringBack }));
vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("sonner", () => ({ toast: { success: calls.success } }));
vi.mock("@/lib/errorToast", async (original) => ({ ...(await original<object>()), toastError: calls.error }));
vi.mock("@/engine/openThread", () => ({ openThread: calls.openThread }));
vi.mock("@/agents/terminals", () => ({ removeNodes: calls.removeNodes, removeFromStoredScene: calls.removeStored }));
vi.mock("@/engine/manage/live", async (original) => {
  const live = await original<typeof import("@/engine/manage/live")>();
  return { ...live, chatChanges: { ...live.chatChanges, change: calls.change }, searchEngineMessages: calls.search };
});
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const raw = (id: string, projectId = "engine-p", more: object = {}) => ({ id, projectId, title: `Title of ${id}`, status: "completed", createdAt: minutesAgo(90), updatedAt: minutesAgo(30), latestRunCompletedAt: minutesAgo(30), lastVisitedAt: minutesAgo(1), ...more });
const payload = (threadId: string): TerminalPayload => ({ title: "", name: "Quill", agent: "claude", cwd: "C:/api", shell: "default", command: "", engine: { threadId, model: "m" } });
const canvas = (id: string) => ({ id, kind: "canvas", name: id }) as unknown as Workspace;
const done = (ids: string[], more: Partial<ChangeResult> = {}): ChangeResult => ({ done: ids, refused: [], undo: null, ...more });

let root: Root;
let now: { shown: ChatListShown; actions: ChatListActions };
function Probe() {
  now = useChatList(null);
  return null;
}

beforeEach(async () => {
  vi.clearAllMocks();
  mockIPC((cmd) => (cmd === "load_workspace" ? { elementsJson: null, appStateJson: null, files: [], nodes: [] } : undefined));
  projectsStore.setState({ activeId: "p", projects: [{ id: "p", path: "C:/api" } as Project] });
  workspacesStore.setState({ projectId: "p", activeId: "w1", workspaces: [canvas("w1"), canvas("w2")] });
  nodesStore.setState({ nodes: {} });
  await nodesStore.getState().create("n1", { workspaceId: "w1", kind: "terminal", payload: payload("carded") });
  await nodesStore.getState().create("n2", { workspaceId: "w2", kind: "terminal", payload: payload("second") });
  chatViewStore.setState({ open: true, nodeId: null, asked: 0, list: true });
  const projects = { "engine-p": { id: "engine-p", title: "api", workspaceRoot: "C:\\api" }, other: { id: "other", title: "web", workspaceRoot: "C:/web" } };
  const records = Object.fromEntries([raw("carded"), raw("second"), raw("cardless"), raw("elsewhere", "other")].map((one) => [one.id, one]));
  shellStore.setState({ shell: { ...emptyShell, sequence: 1, records, projects } });
  root = createRoot(document.createElement("div"));
  await act(async () => root.render(<Probe />));
});

afterEach(async () => {
  await act(async () => root.unmount());
  shellStore.setState({ shell: emptyShell });
  vi.useRealTimers();
});

it("lists the canvas's chats alone, each with its card's agent: a chat with no card, or a closed one, is not listed", async () => {
  expect([...now.shown.list.order].sort()).toEqual(["carded", "second"]);
  const rows = now.shown.list.sections.flatMap(({ blocks }) => blocks.flatMap((block) => block.rows));
  expect(rows.find(({ chat }) => chat.id === "carded")?.card).toEqual({ nodeId: "n1", name: "Quill" });
  expect(now.shown.cardsOf(["carded", "cardless"])).toBe(1);
  // Closed on the canvas, it leaves the list at once; its conversation stays in the engine.
  await act(async () => nodesStore.getState().close("n2"));
  expect(now.shown.list.order).toEqual(["carded"]);
  // Undo brings the card back, and the chat with it.
  await act(async () => nodesStore.getState().persist("n2"));
  expect([...now.shown.list.order].sort()).toEqual(["carded", "second"]);
});

it("lists a chat with a card here whatever its folder, and none without one", async () => {
  await act(async () => workspacesStore.setState({ workspaces: [canvas("w1"), { ...canvas("w2"), folder: "C:/web" }] }));
  expect(now.shown.list.order).not.toContain("elsewhere");
  await act(async () => void nodesStore.getState().create("n3", { workspaceId: "w1", kind: "terminal", payload: payload("elsewhere") }));
  expect(now.shown.list.order).toContain("elsewhere");
});

it("opens a chat on the card it has, and places one only for a chat that has none", async () => {
  await act(async () => now.actions.open("second"));
  expect([chatViewStore.getState().nodeId, calls.openThread.mock.calls.length]).toEqual(["n2", 0]);
  calls.openThread.mockResolvedValue({ nodeId: "new", workspaceId: "w1" });
  await act(async () => now.actions.open("cardless"));
  expect(calls.openThread).toHaveBeenCalledExactlyOnceWith("w1", "cardless", expect.anything());
  expect(chatViewStore.getState().nodeId).toBe("new");
});

it("says when a chat cannot be opened, its folder unknown or a canvas unread, and leaves the view as it was", async () => {
  calls.openThread.mockResolvedValueOnce(null).mockRejectedValueOnce(new Error("no canvas"));
  await act(async () => now.actions.open("cardless"));
  await act(async () => now.actions.open("cardless"));
  expect(calls.error.mock.calls.map(([title]) => title)).toEqual(["Could not open the chat", "Could not open the chat"]);
  expect(chatViewStore.getState().nodeId).toBeNull();
});

it("says what a change did, with Undo when there is one, and what was refused in the engine's words", async () => {
  const undo = vi.fn(() => Promise.resolve(done(["carded"])));
  calls.change.mockResolvedValue(done(["carded", "second"], { undo, refused: [{ id: "cardless", words: "It is running" }] }));
  await act(async () => now.actions.change(["carded", "second", "cardless"], { type: "settle" }));
  const [title, { action, description }] = calls.success.mock.calls[0];
  expect([title, description, action.label]).toEqual(["Settled 2 chats", "They stopped. A new message brings one back", "Undo"]);
  await act(async () => action.onClick());
  expect(undo).toHaveBeenCalledOnce();
  expect(calls.error).toHaveBeenCalledExactlyOnceWith("Could not change 1 chat", { error: new Error("It is running") });
  // Settled, a chat keeps its card.
  expect(calls.removeNodes).not.toHaveBeenCalled();
});

it("puts the cards of the chats it archived away, and brings them back with its Undo and when they leave the archive", async () => {
  const undo = vi.fn(() => Promise.resolve(done(["carded"])));
  calls.change.mockResolvedValue(done(["carded", "cardless"], { undo, refused: [{ id: "second", words: "no" }] }));
  await act(async () => now.actions.change(["carded", "cardless", "second"], { type: "archive" }));
  expect(calls.putAway).toHaveBeenCalledExactlyOnceWith(["carded", "cardless"]);
  await act(async () => calls.success.mock.calls[0][1].action.onClick());
  expect(calls.bringBack).toHaveBeenCalledExactlyOnceWith(["carded"]);
  // Taken out of the archive, then put back in it by the Undo of that.
  calls.change.mockResolvedValue(done(["second"], { undo: () => Promise.resolve(done(["second"])) }));
  await act(async () => now.actions.change(["second"], { type: "unarchive" }));
  expect(calls.bringBack).toHaveBeenLastCalledWith(["second"]);
  await act(async () => calls.success.mock.calls[1][1].action.onClick());
  expect(calls.putAway).toHaveBeenLastCalledWith(["second"]);
});

it("closes the card of a chat it could delete, on whatever canvas, and of no other", async () => {
  const type = "delete" as const;
  calls.change.mockResolvedValue(done(["carded", "cardless"], { refused: [] }));
  await act(async () => now.actions.change(["carded", "cardless"], { type }));
  await vi.waitFor(() => expect(calls.removeNodes).toHaveBeenCalled());
  expect([calls.removeNodes.mock.calls, calls.removeStored.mock.calls]).toEqual([[[["n1"]]], []]);
  calls.change.mockResolvedValue(done(["second"], { refused: [{ id: "carded", words: "no" }] }));
  await act(async () => now.actions.change(["second", "carded"], { type }));
  await vi.waitFor(() => expect(calls.removeStored).toHaveBeenCalled());
  expect([calls.removeNodes.mock.calls.length, calls.removeStored.mock.calls]).toEqual([1, [["w2", new Set(["n2"])]]]);
});

it("searches the messages once the typing pauses, and drops the answer to words since changed", async () => {
  vi.useFakeTimers();
  const answers: ((hits: unknown[]) => void)[] = [];
  calls.search.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
  const type = async (query: string) => {
    await act(async () => now.actions.setQuery(query));
    await act(async () => void vi.advanceTimersByTime(300));
  };
  await type("roundTo");
  expect(now.shown.found).toMatchObject({ chats: [], messages: [], state: "searching" });
  await type("roundTotal");
  await act(async () => answers[0]([{ threadId: "carded", source: "user", snippet: "the old roundTo", quality: 1 }]));
  expect(now.shown.found?.state).toBe("searching");
  await act(async () => answers[1]([{ threadId: "second", source: "user", snippet: "use roundTotal once", quality: 1 }, { threadId: "elsewhere", source: "user", snippet: "roundTotal", quality: 1 }]));
  expect(now.shown.found?.state).toBe("done");
  expect(now.shown.found?.messages.map(({ row, snippet }) => [row.chat.id, snippet])).toEqual([["second", "use roundTotal once"]]);
});

it("says each chat's pull request from the engine's list, and again when the list changes", async () => {
  expect(now.shown.pulls).toEqual({});
  const link = { host: "github.com", repository: "example/example-project", number: 42, url: "https://github.com/example/example-project/pull/42", source: "agent", linkedAt: "2026-12-20", stack: null, snapshot: { state: "open", title: "t", headBranch: "h", baseBranch: "main", isDraft: true } };
  const { shell } = shellStore.getState();
  await act(async () => shellStore.setState({ shell: { ...shell, records: { ...shell.records, carded: { ...shell.records.carded, pullRequests: [link] } } } }));
  expect(now.shown.pulls).toEqual({ carded: { number: 42, state: "draft", others: 0 } });
});

it("names a chat with a card by its card's name, in the row, the search and Rename", () => {
  const rows = now.shown.list.sections.flatMap(({ blocks }) => blocks.flatMap((block) => block.rows));
  expect(rows.find(({ chat }) => chat.id === "carded")?.chat.title).toBe("Quill");
  expect(now.shown.chatOf("carded")?.title).toBe("Quill");
});

it("lists a new chat as soon as it has a card, before its first message, and deletes or renames it as its card", async () => {
  await act(async () => void nodesStore.getState().create("n4", { workspaceId: "w1", kind: "terminal", payload: { ...payload("newone"), name: "Superman" } }));
  const active = now.shown.list.sections.find(({ id }) => id === "active")!;
  expect(active.blocks[0].rows[0]).toMatchObject({ chat: { id: "newone", title: "Superman" }, card: { nodeId: "n4", name: "Superman" }, status: "ready" });
  expect(now.shown.menuOf(["newone"]).map(({ id, ids }) => [id, ids])).toEqual([
    ["rename", ["newone"]],
    ["delete", ["newone"]],
  ]);
  // Picked with a launched one, it goes with it where both can.
  expect(now.shown.menuOf(["newone", "carded"]).find(({ id }) => id === "delete")?.ids).toEqual(["carded", "newone"]);
  await act(async () => now.actions.change(["newone"], { type: "rename", title: "Batgirl" }));
  expect(now.shown.chatOf("newone")?.title).toBe("Batgirl");
  await act(async () => now.actions.change(["newone"], { type: "delete" }));
  expect(calls.removeNodes).toHaveBeenCalledExactlyOnceWith(["n4"]);
  expect(calls.change).not.toHaveBeenCalled();
  expect(calls.success).toHaveBeenCalledExactlyOnceWith("Deleted 1 chat");
});

it("leaves a launched chat the engine's list does not tell of to that list, once it was read", async () => {
  await act(async () => void nodesStore.getState().create("n5", { workspaceId: "w1", kind: "terminal", payload: { ...payload("gone"), engine: { threadId: "gone", model: "m", launched: true } } }));
  expect(now.shown.list.order).not.toContain("gone");
  await act(async () => shellStore.setState(({ shell }) => ({ shell: { ...shell, sequence: -1 } })));
  expect(now.shown.list.order).toContain("gone");
  // Not known to be new: no change of its own is offered.
  expect(now.shown.menuOf(["gone"])).toEqual([]);
});

it("lists the agents that run in a terminal too, under their name; opened, they show in the view, and only their name changes from here", async () => {
  const terminal = (name: string, agent: TerminalPayload["agent"], more: Partial<TerminalPayload> = {}): TerminalPayload => ({ title: "", name, agent, cwd: "C:/api", shell: "default", command: "", ...more });
  await act(async () => {
    await nodesStore.getState().create("t1", { workspaceId: "w1", kind: "terminal", payload: terminal("Robin", "codex") });
    await nodesStore.getState().create("t2", { workspaceId: "w2", kind: "terminal", payload: terminal("Bruce", "claude", { sessionId: "s1" }) });
    // No row: the plain terminal, an install.
    await nodesStore.getState().create("t3", { workspaceId: "w1", kind: "terminal", payload: terminal("Shell", "shell") });
    await nodesStore.getState().create("t4", { workspaceId: "w1", kind: "terminal", payload: terminal("Install", "claude", { oneShot: true }) });
  });
  expect(now.shown.list.order).toEqual(expect.arrayContaining(["terminal:t1", "terminal:t2"]));
  expect(now.shown.list.order).not.toContain("terminal:t3");
  expect(now.shown.list.order).not.toContain("terminal:t4");
  const rows = now.shown.list.sections.flatMap(({ blocks }) => blocks.flatMap((block) => block.rows));
  expect(rows.find(({ chat }) => chat.id === "terminal:t1")).toMatchObject({ chat: { title: "Robin" }, card: { nodeId: "t1", agent: "codex" } });
  expect(now.shown.menuOf(["terminal:t1"]).map(({ id }) => id)).toEqual(["rename"]);
  await act(async () => now.actions.open("terminal:t2"));
  expect(chatViewStore.getState().nodeId).toBe("t2");
  // Nothing of the engine's reaches it; a rename is its card's.
  await act(async () => now.actions.change(["terminal:t1"], { type: "settle" }));
  expect(calls.change).not.toHaveBeenCalled();
  await act(async () => now.actions.change(["terminal:t1"], { type: "rename", title: "Nightwing" }));
  expect(calls.change).not.toHaveBeenCalled();
  expect((nodesStore.getState().nodes.t1 as { payload: TerminalPayload }).payload.name).toBe("Nightwing");
});
