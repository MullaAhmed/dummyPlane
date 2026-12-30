// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import { markHanded, markSentFiles } from "@/engine/together/handed";
import { joiningStore } from "../groupStarts";
import { agentsMessage, connectClient, handedMessage, maySend, nodeOnPage, pageThreadStore, wordsMessage } from "./bridge";
import { showFile, showTurn } from "./files";
import { canvasAgentsStore } from "@/agents/canvasAgents";
import { shownChat } from "../chatViewStore";
import { keptSidebarHidden } from "./layout";
import { agentActivityStore } from "@/store/agentActivity";
import { chatStore } from "@/engine/chatStore";
import { emptyChat } from "@/engine/reducer";
import { waitingLine } from "@/engine/agentState";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" } }));
const engine = vi.hoisted(() => ({ openThread: vi.fn(), chats: {} as Record<string, { inside: boolean; archivedAt?: string }> }));
vi.mock("@/engine/openThread", () => ({ openThread: engine.openThread }));
vi.mock("@/engine/manage/live", async (original) => {
  const live = await original<typeof import("@/engine/manage/live")>();
  return { ...live, chatChanges: { ...live.chatChanges, view: () => engine.chats } };
});

const asked = vi.hoisted(() => ({ openLibrary: vi.fn(), openSettings: vi.fn(() => Promise.resolve()), openUsage: vi.fn(), showOnCanvas: vi.fn(), requestCloseChats: vi.fn(() => Promise.resolve()), judge: vi.fn(), toast: vi.fn() }));
vi.mock("sonner", async (original) => ({ ...(await original<object>()), toast: asked.toast }));
vi.mock("../closeCards", () => ({ requestCloseChats: asked.requestCloseChats }));
vi.mock("@/engine/clientGate", () => ({ judge: asked.judge }));
vi.mock("@/libraryPage/libraryPageStore", async (original) => ({ ...(await original<object>()), openLibrary: asked.openLibrary }));
vi.mock("@/settings/settingsStore", async (original) => ({ ...(await original<object>()), openSettings: asked.openSettings }));
vi.mock("@/usagePage/usagePageStore", () => ({ openUsage: asked.openUsage }));
vi.mock("../chatViewStore", async (original) => ({ ...(await original<object>()), showOnCanvas: asked.showOnCanvas }));

const PAGE = "http://dp-0123456789abcdef.localhost:5555/env/thread";
const ORIGIN = new URL(PAGE).origin;

/** A frame whose window records what the app posts to it. */
function frame() {
  const posted: { message: unknown; origin: string }[] = [];
  const contentWindow = { postMessage: (message: unknown, origin: string) => posted.push({ message, origin }) };
  return { iframe: { contentWindow } as unknown as HTMLIFrameElement, posted };
}

const from = (source: unknown, origin: string, data: unknown) => window.dispatchEvent(new MessageEvent("message", { source: source as Window, origin, data }));

describe("the app's side of the handshake (N5)", () => {
  let off = () => {};
  afterEach(() => off());

  it("answers the page's hello to the proxy's origin alone, and nothing else", () => {
    const { iframe, posted } = frame();
    off = connectClient(iframe, PAGE, "env");
    from(iframe.contentWindow, ORIGIN, { dpClient: true, hello: true });
    expect(posted).toEqual([{ message: { dp: "hello" }, origin: ORIGIN }]);
  });

  it("opens a file pressed on a card once the page is there, once, and at once from then on", () => {
    showFile({ threadId: "t1", path: "src/a.ts", line: 7 });
    const { iframe, posted } = frame();
    off = connectClient(iframe, PAGE, "env");
    const files = () => posted.map(({ message }) => message).filter((message) => (message as { dp: string }).dp === "file");
    expect(files()).toEqual([]);
    from(iframe.contentWindow, ORIGIN, { dpClient: true, ready: true });
    from(iframe.contentWindow, ORIGIN, { dpClient: true, ready: true });
    expect(files()).toEqual([{ dp: "file", environmentId: "env", threadId: "t1", path: "src/a.ts", line: 7 }]);
    showFile({ threadId: "t2", path: "b.md" });
    expect(files()).toHaveLength(2);
  });

  it("opens the changes of a turn pressed on a card once the page is there: the last thing asked for alone", () => {
    showFile({ threadId: "t1", path: "src/a.ts" });
    showTurn({ threadId: "t1", runId: "run-3" });
    const { iframe, posted } = frame();
    off = connectClient(iframe, PAGE, "env");
    const asks = () => posted.map(({ message }) => message).filter((message) => ["file", "changes"].includes((message as { dp: string }).dp));
    expect(asks()).toEqual([]);
    from(iframe.contentWindow, ORIGIN, { dpClient: true, ready: true });
    from(iframe.contentWindow, ORIGIN, { dpClient: true, ready: true });
    expect(asks()).toEqual([{ dp: "changes", environmentId: "env", threadId: "t1", runId: "run-3" }]);
    showTurn({ threadId: "t2", runId: "run-1" });
    expect(asks()).toHaveLength(2);
  });

  it("says that a turn's changes are gone when the page does not hold them", () => {
    const { iframe } = frame();
    off = connectClient(iframe, PAGE, "env");
    from(iframe.contentWindow, "http://evil.localhost", { dpClient: true, changesGone: true });
    expect(asked.toast).not.toHaveBeenCalled();
    from(iframe.contentWindow, ORIGIN, { dpClient: true, changesGone: true });
    expect(asked.toast).toHaveBeenCalledExactlyOnceWith("The changes of that turn are gone", expect.anything());
  });

  it("hears the group a new chat is started in, and answers for the launch that waits on it", () => {
    const { iframe, posted } = frame();
    off = connectClient(iframe, PAGE, "env");
    from(iframe.contentWindow, ORIGIN, { dpClient: true, ready: true });
    const heard = () => posted.map(({ message }) => message).filter((message) => (message as { dp: string }).dp === "startsIn");
    from(iframe.contentWindow, "http://evil.localhost", { dpClient: true, startsIn: { threadId: "t1", group: "dp-g" } });
    from(iframe.contentWindow, ORIGIN, { dpClient: true, startsIn: { threadId: "t1", group: "no such id" } });
    expect(heard()).toEqual([]);
    from(iframe.contentWindow, ORIGIN, { dpClient: true, startsIn: { threadId: "t1", group: "dp-g" } });
    expect(heard()).toEqual([{ dp: "startsIn", threadId: "t1" }]);
  });

  it("answers no hello from another origin or another window", () => {
    const { iframe, posted } = frame();
    off = connectClient(iframe, PAGE, "env");
    from(iframe.contentWindow, "http://evil.localhost", { dpClient: true, hello: true });
    from({ postMessage: vi.fn() }, ORIGIN, { dpClient: true, hello: true });
    expect(posted).toEqual([]);
  });
});

describe("what the client lists", () => {
  it("is the canvas's chats: a closed card's thread is not listed", async () => {
    const chat = (threadId: string, workspaceId = "w") => ({ workspaceId, kind: "terminal", payload: { title: "", name: threadId, agent: "claude", cwd: "C:/api", shell: "default", command: "", engine: { threadId, model: "m", launched: true } } }) as NodeRecord;
    workspacesStore.setState({ projectId: "p", activeId: "w", workspaces: [{ id: "w", kind: "canvas", name: "w" } as unknown as Workspace] });
    nodesStore.setState({ nodes: { a: chat("boss"), b: chat("quill"), c: chat("other-project", "elsewhere") } });
    expect(agentsMessage().listed.sort()).toEqual(["boss", "quill"]);
    // On its way into its group: its row waits, or it would show outside it first.
    joiningStore.setState({ threads: new Set(["quill"]) });
    expect(agentsMessage().listed).toEqual(["boss"]);
    joiningStore.setState({ threads: new Set() });
    expect(agentsMessage().listed.sort()).toEqual(["boss", "quill"]);
    nodesStore.getState().close("b");
    expect(agentsMessage().listed).toEqual(["boss"]);
  });

  it("is every project's: one left, and one of whose canvases only the agents' rows were read", () => {
    const chat = (threadId: string, workspaceId: string) => ({ workspaceId, kind: "terminal", payload: { title: "", name: threadId, agent: "claude", cwd: "C:/web", shell: "default", command: "", engine: { threadId, model: "m", launched: true } } }) as NodeRecord;
    const canvas = (id: string, projectId: string) => ({ id, projectId, kind: "canvas", name: id }) as unknown as Workspace;
    workspacesStore.setState({ projectId: "p", activeId: "w", workspaces: [canvas("w", "p")], held: { q: { workspaces: [canvas("left", "q"), canvas("unread", "q")], closed: [], lastCanvasId: null } } });
    nodesStore.setState({ nodes: { a: chat("boss", "w"), other: chat("quill", "left") } });
    canvasAgentsStore.setState({ byProject: { q: { c: chat("raven", "unread") } } });
    expect(agentsMessage().listed.sort()).toEqual(["boss", "quill", "raven"]);
    canvasAgentsStore.setState({ byProject: {} });
    workspacesStore.setState({ held: {} });
  });

  it("follows the page to a chat of another project, until the window shows another one", () => {
    const record = { workspaceId: "left", kind: "terminal", payload: { engine: { threadId: "quill", model: "m" } } } as unknown as NodeRecord;
    const known = { nodes: { b: record }, isClosed: () => false, workspaces: [{ id: "w" }], activeId: "w" };
    expect(shownChat("b", { ...known, askedHere: true })).toBe("b");
    expect(shownChat("b", { ...known, askedHere: false })).toBeNull();
  });
});

describe("what the page asks about a message of a saved session", () => {
  const ID = "05bb332d-89c6-4352-9caf-9b650fd89e8d-cac15924-82cc-45cf-8102-25703cb51b96";
  const line = (name: string, folder = "C:\\Users\\me\\engine\\home\\userdata\\attachments\\") => `[Attached image "${name}" is saved at: ${folder}${ID}.png]`;
  const ask = (text: string, saved: unknown = true) => handedMessage([{ id: "m", text, saved }]);

  it("is answered with its files by id, and never a path, when this app sent them", () => {
    markSentFiles("Look here", ["a.png"]);
    const answer = ask(`Look here\n\n${line("a.png")}`);
    expect(answer.files).toEqual({ m: { text: "Look here", files: [{ type: "image", id: ID, name: "a.png" }] } });
    expect(JSON.stringify(answer)).not.toContain("userdata");
  });

  it("is answered with their names and lines when nothing says who wrote them", () => {
    expect(ask(`Typed\n\n${line("mine.png")}`).files).toEqual({ m: { text: "Typed", named: [{ name: "mine.png", line: line("mine.png") }] } });
  });

  it("holds no file for another folder, nor for a message of a live chat", () => {
    markSentFiles("Look here", ["a.png"]);
    expect(ask(`Look here\n\n${line("a.png", "C:\\Users\\me\\Pictures\\")}`).files).toEqual({});
    for (const saved of [false, undefined, "true"]) expect(ask(`Look here\n\n${line("a.png")}`, saved === undefined ? null : saved).files).toEqual({});
  });

  it("still knows dummyPlane's own line that went with a file", () => {
    const words = "[dummyPlane] Message from Boss (a linked agent): look";
    markHanded(words);
    markSentFiles(words, ["a.png"]);
    expect(ask(`${words}\n\n${line("a.png")}`).marks).toEqual({ m: "line" });
  });

  it("has the words its names are read out with", () => {
    expect(wordsMessage().sender).toMatchObject({ files: "Attached files", line: "{name}: show its line" });
  });
});

describe("the thread on the page's screen", () => {
  it("is what the panel around it goes by: a card's chat, or none on a page of no thread", () => {
    const { iframe } = frame();
    nodesStore.setState({ nodes: { a: { workspaceId: "w", kind: "terminal", payload: { title: "", name: "Boss", agent: "claude", cwd: "C:/api", shell: "default", command: "", engine: { threadId: "boss", model: "m", launched: true } } } as NodeRecord } });
    const off = connectClient(iframe, PAGE, "env");
    expect(pageThreadStore.getState().threadId).toBeUndefined();
    from(iframe.contentWindow, ORIGIN, { dpClient: true, route: "/env/boss" });
    expect(nodeOnPage(pageThreadStore.getState().threadId)).toBe("a");
    from(iframe.contentWindow, ORIGIN, { dpClient: true, route: "/env" });
    expect(nodeOnPage(pageThreadStore.getState().threadId)).toBeNull();
    // Another window's word changes nothing.
    from({ postMessage: vi.fn() }, ORIGIN, { dpClient: true, route: "/env/boss" });
    expect(pageThreadStore.getState().threadId).toBeNull();
    off();
    expect(pageThreadStore.getState().threadId).toBeUndefined();
  });

  it("keeps its sidebar hidden for the next start, on a plain yes or no alone", () => {
    const { iframe } = frame();
    const off = connectClient(iframe, PAGE, "env");
    from(iframe.contentWindow, ORIGIN, { dpClient: true, sidebar: false });
    expect(keptSidebarHidden()).toBe(true);
    from(iframe.contentWindow, ORIGIN, { dpClient: true, sidebar: { open: true } });
    expect(keptSidebarHidden()).toBe(true);
    from(iframe.contentWindow, ORIGIN, { dpClient: true, sidebar: true });
    expect(keptSidebarHidden()).toBe(false);
    off();
  });
});

describe("a closed chat opened from the client's search", () => {
  let off = () => {};
  afterEach(() => off());

  it("comes back to the canvas, and nothing is placed for the page's own sub-agents or a chat with a card", async () => {
    workspacesStore.setState({ projectId: "p", activeId: "w", workspaces: [{ id: "w", kind: "canvas", name: "w" } as unknown as Workspace] });
    nodesStore.setState({ nodes: { a: { workspaceId: "w", kind: "terminal", payload: { title: "", name: "boss", agent: "claude", cwd: "C:/api", shell: "default", command: "", engine: { threadId: "boss", model: "m" } } } as NodeRecord } });
    engine.chats = { closed: { inside: false }, inner: { inside: true }, boss: { inside: false }, away: { inside: false, archivedAt: "2026-12-28T10:00:00.000Z" } };
    engine.openThread.mockResolvedValue({ nodeId: "back", workspaceId: "w" });
    const { iframe } = frame();
    off = connectClient(iframe, PAGE, "env");
    // An archived chat is read where it is: its card comes back once it is taken out of the archive.
    for (const thread of ["inner", "boss", "away", "closed"]) from(iframe.contentWindow, ORIGIN, { dpClient: true, route: `/env/${thread}` });
    await vi.waitFor(() => expect(engine.openThread).toHaveBeenCalledTimes(1));
    expect(engine.openThread).toHaveBeenCalledWith("w", "closed", expect.anything());
  });
});

it("tells the page the words of an archived chat", () => {
  expect(wordsMessage()).toMatchObject({ archived: { word: "Archived", takeOut: "Restore from the archive" } });
});

describe("the built-in browser's slot, as the page wishes it", () => {
  let off = () => {};
  afterEach(() => off());

  it("is taken from the frame alone, for the thread it shows, clipped to the frame; a hostile page gets nothing more", async () => {
    const { framedBrowserStore } = await import("./framedBrowserStore");
    const { iframe } = frame();
    Object.assign(iframe, { getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }) });
    off = connectClient(iframe, PAGE, "env");
    const wish = (threadId: string, rect: object) => ({ dpClient: true, browser: { threadId, rect, visible: true, covered: false } });
    from(iframe.contentWindow, ORIGIN, { dpClient: true, route: "/env/quill" });
    // Another window, another origin, a thread that is not on screen: nothing.
    from({ postMessage: vi.fn() }, ORIGIN, wish("quill", { x: 0, y: 0, width: 100, height: 100 }));
    from(iframe.contentWindow, "http://evil.localhost", wish("quill", { x: 0, y: 0, width: 100, height: 100 }));
    from(iframe.contentWindow, ORIGIN, wish("boss", { x: 0, y: 0, width: 100, height: 100 }));
    expect(framedBrowserStore.getState().wish).toBeNull();
    // A rectangle past the frame's edges is cut to the frame; one wholly outside shows nothing.
    from(iframe.contentWindow, ORIGIN, wish("quill", { x: 500, y: -50, width: 900, height: 2000 }));
    expect(framedBrowserStore.getState().wish).toEqual({ threadId: "quill", rect: { x: 500, y: 0, width: 300, height: 600 }, visible: true, covered: false });
    from(iframe.contentWindow, ORIGIN, wish("quill", { x: -5000, y: 0, width: 100, height: 100 }));
    expect(framedBrowserStore.getState().wish?.visible).toBe(false);
    // Another thread on screen: the slot is gone until the page says where it is for that one.
    from(iframe.contentWindow, ORIGIN, wish("quill", { x: 500, y: 0, width: 300, height: 600 }));
    from(iframe.contentWindow, ORIGIN, { dpClient: true, route: "/env/boss" });
    expect(framedBrowserStore.getState().wish).toBeNull();
    // A flood: the browser stays at a place it was let have, inside the frame, and moves no more.
    let moved = 0;
    const stop = framedBrowserStore.subscribe(() => (moved += 1));
    for (let i = 0; i < 5_000; i += 1) from(iframe.contentWindow, ORIGIN, wish("boss", { x: i % 7, y: -50, width: 3000, height: 6000 }));
    stop();
    expect(moved).toBeLessThanOrEqual(120);
    expect(framedBrowserStore.getState().wish?.rect).toMatchObject({ y: 0, height: 600 });
    // Its route gone from under it: at once nothing, flood or not.
    from(iframe.contentWindow, ORIGIN, { dpClient: true, route: "/env/quill" });
    expect(framedBrowserStore.getState().wish).toBeNull();
  });
});

describe("the room for the guard's card, as the page wishes it", () => {
  it("is a place and nothing else: no answer, no words, no request, and none for a thread that is not on screen", async () => {
    const { framedGuardStore } = await import("./framedBrowserStore");
    const { iframe } = frame();
    Object.assign(iframe, { getBoundingClientRect: () => ({ left: 0, top: 0, width: 800, height: 600 }) });
    const off = connectClient(iframe, PAGE, "env");
    const rect = { x: 100, y: -50, width: 900, height: 500 };
    const wish = (threadId: string) => ({ dpClient: true, guard: { threadId, rect, visible: true, covered: false, decision: "accept", requestId: "r1", reason: "Harmless", pressed: true } });
    from(iframe.contentWindow, ORIGIN, { dpClient: true, route: "/env/quill" });
    from({ postMessage: vi.fn() }, ORIGIN, wish("quill"));
    from(iframe.contentWindow, ORIGIN, wish("boss"));
    expect(framedGuardStore.getState().wish).toBeNull();
    from(iframe.contentWindow, ORIGIN, wish("quill"));
    expect(framedGuardStore.getState().wish).toEqual({ threadId: "quill", rect: { x: 100, y: 0, width: 700, height: 450 }, visible: true, covered: false });
    from(iframe.contentWindow, ORIGIN, { dpClient: true, route: "/env/boss" });
    expect(framedGuardStore.getState().wish).toBeNull();
    from(iframe.contentWindow, ORIGIN, wish("boss"));
    off();
    expect(framedGuardStore.getState().wish).toBeNull();
  });
});

describe("what the page's settings and sign-ins ask of the app", () => {
  let off = () => {};
  afterEach(() => {
    off();
    vi.clearAllMocks();
  });
  const chat = (threadId: string) => ({ workspaceId: "w", kind: "terminal", payload: { title: "", name: threadId, agent: "claude", cwd: "C:/api", shell: "default", command: "", engine: { threadId, model: "m", launched: true } } }) as NodeRecord;

  it("opens the sections of Settings the page leads to, and no other", () => {
    const { iframe } = frame();
    off = connectClient(iframe, PAGE, "env");
    from(iframe.contentWindow, ORIGIN, { dpClient: true, settings: "worktrees" });
    for (const settings of ["library", "general", "../x", 1, { toString: () => "agents" }]) from(iframe.contentWindow, ORIGIN, { dpClient: true, settings });
    from(iframe.contentWindow, "http://evil.localhost", { dpClient: true, settings: "agents" });
    expect(asked.openSettings.mock.calls).toEqual([["worktrees"]]);
    // The plugins are the Library's.
    expect(asked.openLibrary).not.toHaveBeenCalled();
    from(iframe.contentWindow, ORIGIN, { dpClient: true, settings: "plugins" });
    expect(asked.openLibrary.mock.calls).toEqual([["plugins"]]);
  });

  it("opens the one Usage page when the page leads to it, for the window's page alone, and no page it does not know", () => {
    const { iframe } = frame();
    off = connectClient(iframe, PAGE, "env");
    from({ postMessage: vi.fn() }, ORIGIN, { dpClient: true, open: "usage" });
    for (const open of ["settings", "../usage", true, null]) from(iframe.contentWindow, ORIGIN, { dpClient: true, open });
    expect(asked.openUsage).not.toHaveBeenCalled();
    from(iframe.contentWindow, ORIGIN, { dpClient: true, open: "usage" });
    expect(asked.openUsage).toHaveBeenCalledOnce();
  });

  it("shows the card of a chat whose server needs a sign-in", () => {
    nodesStore.setState({ nodes: { a: chat("boss") } });
    const { iframe } = frame();
    off = connectClient(iframe, PAGE, "env");
    from(iframe.contentWindow, ORIGIN, { dpClient: true, signIn: "nobody" });
    expect(asked.showOnCanvas).not.toHaveBeenCalled();
    from(iframe.contentWindow, ORIGIN, { dpClient: true, signIn: "boss" });
    expect(asked.showOnCanvas).toHaveBeenCalledExactlyOnceWith("a");
  });
});

describe("what the page asks before it ends or stops anything", () => {
  let off = () => {};
  afterEach(() => {
    off();
    vi.clearAllMocks();
  });

  it("closes chats by the app's own closing, from its frame alone", () => {
    const { iframe } = frame();
    off = connectClient(iframe, PAGE, "env");
    from({ postMessage: vi.fn() }, ORIGIN, { dpClient: true, close: ["boss"] });
    expect(asked.requestCloseChats).not.toHaveBeenCalled();
    from(iframe.contentWindow, ORIGIN, { dpClient: true, close: ["boss", "quill"] });
    expect(asked.requestCloseChats).toHaveBeenCalledExactlyOnceWith(["boss", "quill"]);
  });

  it("says whether a message may go as the gate will, and that it may not when the gate cannot tell", async () => {
    asked.judge.mockResolvedValueOnce({ kind: "pass" }).mockResolvedValueOnce({ kind: "refuse", words: "Held" }).mockRejectedValueOnce(new Error("locked"));
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    expect(await maySend({ threadId: "boss", ask: 1 })).toEqual({ dp: "maySend", ask: 1, why: null });
    expect(asked.judge).toHaveBeenCalledWith(expect.objectContaining({ about: "send", threadId: "boss" }));
    expect(await maySend({ threadId: "boss", ask: 2 })).toEqual({ dp: "maySend", ask: 2, why: "Held" });
    expect(await maySend({ threadId: "boss", ask: 3 })).toMatchObject({ ask: 3, why: expect.any(String) });
    expect(await maySend({ threadId: 4, ask: 4 })).toBeNull();
  });
});

describe("what a chat waits on, said once", () => {
  const card = { workspaceId: "w", kind: "terminal", payload: { title: "", name: "boss", agent: "claude", cwd: "C:/api", shell: "default", command: "", engine: { threadId: "boss", model: "m", launched: true } } } as NodeRecord;
  const asks = { ...emptyChat, records: { ...emptyChat.records, requests: { r1: { id: "r1", kind: "command", status: "pending", responseCapability: { type: "live" } } } } } as unknown as typeof emptyChat;
  const waitingSaid = (message: string) => {
    agentActivityStore.setState({ activities: { a: { activity: "waiting", message } } } as never);
    return (agentsMessage().agents[0] as { waiting?: string }).waiting;
  };

  it("leaves an approval to the page's own card, and says what dummyPlane alone asks", () => {
    nodesStore.setState({ nodes: { a: card } });
    chatStore.setState({ chats: { a: asks } } as never);
    const line = waitingLine(asks);
    expect(line).not.toBeNull();
    expect(waitingSaid(line!)).toBeUndefined();
    expect(waitingSaid("Use the plugin?")).toBe("Use the plugin?");
    chatStore.setState({ chats: { a: emptyChat } } as never);
    expect(waitingSaid("Use the plugin?")).toBe("Use the plugin?");
  });
});

describe("one draft for a chat's card and its page (./drafts.ts)", () => {
  it("gives the page the card's words once it is there, and takes the page's, from the page alone", () => {
    nodesStore.setState({ nodes: { "n-draft": { workspaceId: "w", kind: "terminal", payload: { engine: { threadId: "th-draft", model: "m" } } } as unknown as NodeRecord } });
    chatStore.getState().setDraft("n-draft", "from the card");
    const { iframe, posted } = frame();
    const off = connectClient(iframe, PAGE, "env");
    from(iframe.contentWindow, ORIGIN, { dpClient: true, ready: true });
    const told = posted.map((one) => one.message as { dp: string; rev?: number }).filter((message) => message.dp === "draft");
    expect(told).toEqual([expect.objectContaining({ threadId: "th-draft", environmentId: "env", text: "from the card", files: [] })]);
    const draft = { threadId: "th-draft", seq: 1, rev: told[0]!.rev, text: "from the page", files: [], elsewhere: [] };
    from(iframe.contentWindow, "http://evil.localhost", { dpClient: true, draft });
    expect(chatStore.getState().drafts["n-draft"]).toBe("from the card");
    from(iframe.contentWindow, ORIGIN, { dpClient: true, draft });
    expect(chatStore.getState().drafts["n-draft"]).toBe("from the page");
    off();
    chatStore.getState().drop("n-draft");
  });
});

describe("an agent that is no chat, in what the page is told", () => {
  it("is told by the app, with its name, mark and state", () => {
    workspacesStore.setState({ projectId: "p", activeId: "w", workspaces: [{ id: "w", kind: "canvas", name: "w" } as unknown as Workspace] });
    nodesStore.setState({ nodes: { r: { workspaceId: "w", kind: "terminal", payload: { title: "", name: "Rogue", agent: "codex", cwd: "C:/api", shell: "default", command: "" } } as unknown as NodeRecord } });
    const said = agentsMessage();
    expect(said.others.map((one) => one.name)).toEqual(["Rogue"]);
    expect(said.otherWords.title).toBe("On the canvas");
    nodesStore.setState({ nodes: {} });
  });
});
