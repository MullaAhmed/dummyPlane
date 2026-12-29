// @vitest-environment happy-dom
/** Open a conversation: listed without the imports nobody gated and the engine's own sessions; opened once, never twice on one session. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import type { ClaudeSession } from "@/ipc/claudeSessions";
import type { TerminalPayload } from "@/nodes/types";

const SESSION = "11111111-2222-4333-8444-555555555555";
const CHATS_OWN = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const OTHER = "cccccccc-bbbb-4ccc-8ddd-eeeeeeeeeeee";
const ROOT = "C:/code/example-project";

const engine = vi.hoisted(() => ({ threads: [] as Record<string, unknown>[], archived: [] as Record<string, unknown>[], native: {} as Record<string, string>, commands: [] as Record<string, unknown>[] }));
const connection = {
  call: vi.fn(async (tag: string, payload: Record<string, unknown>) => {
    if (tag === "orchestration.getArchivedShellSnapshot") return { threads: engine.archived };
    if (tag === "orchestration.getThreadProjection") {
      const nativeId = engine.native[payload.threadId as string];
      return { providerThreads: nativeId ? [{ driver: "claudeAgent", nativeThreadRef: { nativeId } }] : [] };
    }
    if (tag === "orchestration.dispatchCommand") engine.commands.push(payload);
    return {};
  }),
  stream: vi.fn(),
};
vi.mock("@excalidraw/excalidraw", () => ({ newElementWith: (e: { version: number }, fields: object) => ({ ...e, ...fields, version: e.version + 1 }) }));
vi.mock("./engine", () => ({
  firstShell: vi.fn(async () => ({ kind: "snapshot", snapshot: { snapshotSequence: 1, threads: engine.threads, projects: [{ id: "p1", title: "example-project", workspaceRoot: ROOT }] } })),
  sameFolder: (a: string, b: string) => a.toLowerCase() === b.toLowerCase(),
}));
vi.mock("./sessions", async () => ({
  ...(await vi.importActual<typeof import("./sessions")>("./sessions")),
  connected: vi.fn(async () => connection),
  importSession: vi.fn(async () => ({ threadId: `import:claudeAgent:${SESSION}`, archived: false, projectId: "p1", others: [`import:claudeAgent:${OTHER}`] })),
  gateThread: vi.fn(async () => "dp-kit"),
  holdBack: vi.fn(async () => undefined),
  forget: vi.fn(async () => undefined),
  unarchive: vi.fn(async () => undefined),
}));
vi.mock("./link", () => ({ engineLink: { want: vi.fn(), connection: null, onChange: vi.fn(() => () => undefined) } }));
vi.mock("./openThread", () => ({ cardOfThread: vi.fn(async () => null), closedCardOf: vi.fn(() => null), reopenOn: vi.fn(async (workspaceId: string, nodeId: string) => ({ workspaceId, nodeId })) }));
vi.mock("./placeChat", () => ({ placeChatOf: vi.fn() }));
vi.mock("./launchChat", () => ({ launchModel: vi.fn(async () => "claude-sonnet-5-6") }));
vi.mock("@/ipc/claudeSessions", () => ({ claudeSessionInfo: vi.fn(), claudeSessionLive: vi.fn(async () => false), claudeSessionsList: vi.fn(async () => []), claudeSessionTouch: vi.fn() }));

import { claudeSessionInfo, claudeSessionLive, claudeSessionsList } from "@/ipc/claudeSessions";
import { nodesStore, terminalOf } from "@/store/nodes";
import { conversations, openConversation } from "./conversations";
import { engineMessages } from "./messages";
import { cardOfThread, closedCardOf, reopenOn } from "./openThread";
import { placeChatOf } from "./placeChat";
import { forget, gateThread, holdBack, importSession } from "./sessions";

const why = engineMessages.carry.why;
const on = (instanceId: string) => ({ instanceId, model: "m" });
const thread = (id: string, more: Record<string, unknown> = {}) => ({ id, projectId: "p1", title: id, updatedAt: "2026-12-20T10:00:00.000Z", modelSelection: on("claudeAgent"), runtimeMode: "approval-required", interactionMode: "default", ...more });
const session = (id: string, more: Partial<ClaudeSession> = {}): ClaudeSession => ({ id, cwd: ROOT, first: `about ${id.slice(0, 4)}`, modifiedMs: 1, size: 10, ...more });
const AT = { workspaceId: "w1", center: { x: 0, y: 0 } };
const terminal = (extra: Partial<TerminalPayload>): TerminalPayload => ({ title: "Bruce", name: "Bruce", agent: "claude", cwd: ROOT, shell: "pwsh", command: "", ...extra });

beforeEach(async () => {
  mockIPC(() => undefined);
  vi.clearAllMocks();
  Object.assign(engine, { threads: [], archived: [], native: {}, commands: [] });
  nodesStore.getState().forgetWorkspace("w1");
  nodesStore.setState({ nodes: {} });
  vi.mocked(placeChatOf).mockImplementation(async (_workspaceId, _center, given) => {
    await nodesStore.getState().create("new", { workspaceId: "w1", kind: "terminal", payload: terminal({ name: "Robin", engine: { threadId: given!.threadId!, model: given!.model ?? "m", launched: true } }) });
    return "new";
  });
});

describe("the conversations to open", () => {
  it("lists the chats but the imports nobody gated, then the saved sessions but the engine's own and those that are chats", async () => {
    engine.threads = [
      thread("t-native", { title: "Fix the login" }),
      // Brought by an import, full access on the engine's instance: a chat's own session, maybe.
      thread(`import:claudeAgent:${CHATS_OWN}`),
      // A terminal carried over: its import stands on its kit.
      thread(`import:claudeAgent:${OTHER}`, { modelSelection: on("dp-kit"), title: "Carried" }),
    ];
    engine.archived = [thread("t-old", { title: "Login page, old", archivedAt: "2026-12-01T00:00:00.000Z" })];
    await nodesStore.getState().create("bruce", { workspaceId: "w1", kind: "terminal", payload: terminal({ sessionId: SESSION }) });
    vi.mocked(claudeSessionsList).mockResolvedValue([session(SESSION), session(CHATS_OWN, { engine: true }), session(OTHER)]);
    const found = await conversations();
    expect(found.map(({ kind, id }) => `${kind} ${id}`)).toEqual(["chat t-native", `chat import:claudeAgent:${OTHER}`, "chat t-old", `session ${SESSION}`]);
    expect(found.find(({ id }) => id === "t-old")).toMatchObject({ archived: true, folder: ROOT });
    expect(found.find(({ id }) => id === SESSION)).toMatchObject({ card: { nodeId: "bruce", name: "Bruce", terminal: true } });
    expect((await conversations({ words: "LOGIN" })).filter(({ kind }) => kind === "chat").map(({ id }) => id)).toEqual(["t-native", "t-old"]);
  });
});

describe("chats that bear one name", () => {
  it("each say how they began, when asked to (/resume in a chat)", async () => {
    engine.threads = [thread("t-one", { title: "Robin" }), thread(`import:claudeAgent:${OTHER}`, { modelSelection: on("dp-kit"), title: "Robin" }), thread("t-new", { title: "Robin" })];
    engine.native = { "t-one": SESSION };
    vi.mocked(claudeSessionInfo).mockImplementation(async (id) => session(id));
    const found = (await conversations({ began: true })).filter(({ kind }) => kind === "chat");
    expect(Object.fromEntries(found.map(({ id, line }) => [id, line]))).toEqual({ "t-one": "about 1111", [`import:claudeAgent:${OTHER}`]: "about cccc", "t-new": undefined });
    expect((await conversations()).every(({ line }) => line === undefined)).toBe(true);
  });
});

describe("words said in a chat", () => {
  const listed = (more?: (tag: string) => unknown) => {
    engine.threads = [thread("t-title", { title: "Login page" }), thread("t-said", { title: "Slow start" })];
    const call = connection.call.getMockImplementation()!;
    connection.call.mockImplementation(async (tag, payload) => (tag === "orchestration.searchThreads" && more ? (more(tag) as never) : call(tag, payload)));
    return () => connection.call.mockImplementation(call);
  };
  const ids = (list: { id: string; kind: string }[]) => list.filter(({ kind }) => kind === "chat").map(({ id }) => id);

  it("find it too, after the title matches, with the line that has them", async () => {
    const back = listed(() => ({ matches: [{ threadId: "t-said", snippet: "the login\n page is slow", source: "user" }] }));
    const later = vi.fn();
    expect(ids(await conversations({ words: "login" }, later))).toEqual(["t-title"]);
    await vi.waitFor(() => expect(later).toHaveBeenCalledOnce());
    expect(ids(later.mock.calls[0][0])).toEqual(["t-title", "t-said"]);
    expect(later.mock.calls[0][0].find(({ id }: { id: string }) => id === "t-said").line).toBe("the login page is slow");
    back();
  });

  it("leave the title matches as they are when the search fails", async () => {
    const back = listed(() => Promise.reject(new Error("search failed")));
    const later = vi.fn();
    expect(ids(await conversations({ words: "login" }, later))).toEqual(["t-title"]);
    await vi.waitFor(() => expect(later).toHaveBeenCalledOnce());
    expect(ids(later.mock.calls[0][0])).toEqual(["t-title"]);
    back();
  });
});

describe("opening one", () => {
  it("shows the card a chat has, and places none", async () => {
    vi.mocked(cardOfThread).mockResolvedValueOnce({ nodeId: "n1", workspaceId: "w2" });
    expect(await openConversation({ thread: "t-native" }, AT)).toEqual({ ok: true, nodeId: "n1", workspaceId: "w2", already: true });
    expect(placeChatOf).not.toHaveBeenCalled();
  });

  it("opens a chat without a card where asked, out of the archive, but never one looser than the agent that asks", async () => {
    engine.archived = [thread("t-old", { runtimeMode: "auto" })];
    expect(await openConversation({ thread: "t-old" }, { ...AT, by: "bruce", ceiling: "asks" })).toEqual({ ok: false, why: why.looser });
    expect(placeChatOf).not.toHaveBeenCalled();
    expect(await openConversation({ thread: "t-old" }, AT)).toEqual({ ok: true, nodeId: "new", workspaceId: "w1" });
    expect(placeChatOf).toHaveBeenCalledWith("w1", AT.center, { threadId: "t-old", cwd: ROOT, title: "t-old", model: "m" });
  });

  it("never opens a copy of a chat's own session: its chat, or nothing", async () => {
    const copy = `import:claudeAgent:${CHATS_OWN}`;
    engine.threads = [thread("t-native"), thread(copy)];
    vi.mocked(claudeSessionInfo).mockResolvedValue(session(CHATS_OWN, { engine: true }));
    // The chat whose session it is, read from the engine: that chat is shown.
    engine.native = { "t-native": CHATS_OWN };
    vi.mocked(cardOfThread).mockImplementation(async (id) => (id === "t-native" ? { nodeId: "ada", workspaceId: "w1" } : null));
    expect(await openConversation({ thread: copy }, AT)).toEqual({ ok: true, nodeId: "ada", workspaceId: "w1", already: true });
    expect(await openConversation({ session: CHATS_OWN }, AT)).toMatchObject({ ok: true, nodeId: "ada" });
    // No chat of the engine has it (removed since): refused, nothing imported nor gated.
    engine.native = {};
    expect(await openConversation({ thread: copy }, AT)).toEqual({ ok: false, why: why.chatsOwn });
    expect(importSession).not.toHaveBeenCalled();
    expect(gateThread).not.toHaveBeenCalled();
    expect(placeChatOf).not.toHaveBeenCalled();
  });

  it("refuses a session a terminal or a running claude holds, naming the terminal", async () => {
    vi.mocked(claudeSessionInfo).mockResolvedValue(session(SESSION));
    await nodesStore.getState().create("bruce", { workspaceId: "w1", kind: "terminal", payload: terminal({ sessionId: SESSION }) });
    expect(await openConversation({ session: SESSION }, AT)).toEqual({ ok: false, why: why.inTerminal("Bruce"), card: "bruce" });
    nodesStore.getState().forgetWorkspace("w1");
    nodesStore.setState({ nodes: {} });
    vi.mocked(claudeSessionLive).mockResolvedValueOnce(true);
    expect(await openConversation({ session: SESSION }, AT)).toEqual({ ok: false, why: why.live });
    expect(importSession).not.toHaveBeenCalled();
  });

  it("imports a session, gates it never above the opener, places its card, names its thread as its agent, holds back the rest", async () => {
    vi.mocked(claudeSessionInfo).mockResolvedValue(session(SESSION));
    expect(await openConversation({ session: SESSION }, { ...AT, by: "bruce", ceiling: "edits" })).toEqual({ ok: true, nodeId: "new", workspaceId: "w1" });
    const threadId = `import:claudeAgent:${SESSION}`;
    expect(gateThread).toHaveBeenCalledWith(connection, threadId, { kitNode: "bruce", cwd: ROOT, mode: "edits", model: "claude-sonnet-5-6" });
    expect(vi.mocked(gateThread).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(placeChatOf).mock.invocationCallOrder[0]);
    expect(terminalOf(nodesStore.getState().nodes.new)?.engine).toMatchObject({ threadId, mode: "edits", instance: "dp-kit" });
    expect(engine.commands).toContainEqual(expect.objectContaining({ type: "thread.metadata.update", threadId, title: "Robin" }));
    expect(holdBack).toHaveBeenCalledWith(connection, [`import:claudeAgent:${OTHER}`]);
  });

  it("holds the thread back with the rest when its gate fails, and places nothing", async () => {
    vi.mocked(claudeSessionInfo).mockResolvedValue(session(SESSION));
    vi.mocked(gateThread).mockRejectedValueOnce(new Error("No kit"));
    expect(await openConversation({ session: SESSION }, AT)).toEqual({ ok: false, why: "No kit" });
    expect(placeChatOf).not.toHaveBeenCalled();
    expect(holdBack).toHaveBeenCalledWith(connection, [`import:claudeAgent:${OTHER}`, `import:claudeAgent:${SESSION}`]);
  });

  it("deletes the thread it set up when a claude takes the session before its card is placed", async () => {
    vi.mocked(claudeSessionInfo).mockResolvedValue(session(SESSION));
    vi.mocked(claudeSessionLive).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    expect(await openConversation({ session: SESSION }, AT)).toEqual({ ok: false, why: why.live });
    expect(placeChatOf).not.toHaveBeenCalled();
    expect(forget).toHaveBeenCalledWith(connection, [`import:claudeAgent:${SESSION}`]);
    expect(holdBack).toHaveBeenCalledWith(connection, [`import:claudeAgent:${OTHER}`]);
  });

  it("opens a session carried into a chat already as that chat, its card closed since: never gated again", async () => {
    const carried = `import:claudeAgent:${SESSION}`;
    engine.archived = [thread(carried, { modelSelection: on("dp-kit"), runtimeMode: "auto-accept-edits", archivedAt: "2026-12-01T00:00:00.000Z" })];
    vi.mocked(claudeSessionInfo).mockResolvedValue(session(SESSION));
    expect(await openConversation({ session: SESSION }, AT)).toEqual({ ok: true, nodeId: "new", workspaceId: "w1" });
    expect(importSession).not.toHaveBeenCalled();
    expect(gateThread).not.toHaveBeenCalled();
    expect(placeChatOf).toHaveBeenCalledWith("w1", AT.center, expect.objectContaining({ threadId: carried }));
    // Nor is it listed again as a saved conversation.
    vi.mocked(claudeSessionsList).mockResolvedValue([session(SESSION)]);
    expect((await conversations({ words: "nothing-matches-this" })).filter(({ kind }) => kind === "session")).toEqual([]);
  });

  it("opens a conversation once however often it is asked at once", async () => {
    vi.mocked(claudeSessionInfo).mockResolvedValue(session(SESSION));
    const both = await Promise.all([openConversation({ session: SESSION }, AT), openConversation({ session: SESSION }, AT)]);
    expect(both[0]).toEqual(both[1]);
    expect(importSession).toHaveBeenCalledTimes(1);
    expect(placeChatOf).toHaveBeenCalledTimes(1);
  });
});

describe("one on a closed canvas", () => {
  const canvas = { id: "w9", name: "Sign-in", closedAt: 1, agents: [{ id: "n9", name: "Robin", sessionId: "s9" }], consoles: 0, boards: [], notes: 0, nodes: { n9: "Robin" } };
  const at = { workspaceId: "w1", center: { x: 0, y: 0 } };

  it("opens its canvas again for the person, and tells an agent where it is; no second card either way", async () => {
    vi.mocked(placeChatOf).mockClear();
    vi.mocked(cardOfThread).mockResolvedValue(null);
    vi.mocked(closedCardOf).mockReturnValue({ canvas, agent: canvas.agents[0] });
    await expect(openConversation({ thread: "t9" }, at)).resolves.toEqual({ ok: true, workspaceId: "w9", nodeId: "n9", already: true });
    vi.mocked(reopenOn).mockClear();
    await expect(openConversation({ thread: "t9" }, { ...at, by: "ada" })).resolves.toEqual({ ok: false, why: why.onClosedCanvas("Robin", "Sign-in") });
    expect(reopenOn).not.toHaveBeenCalled();
    expect(placeChatOf).not.toHaveBeenCalled();
    vi.mocked(closedCardOf).mockReturnValue(null);
  });
});
