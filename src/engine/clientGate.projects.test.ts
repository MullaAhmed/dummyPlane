// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { agentPresetsStore } from "@/agentPresets/store";
import { canvasAgentsStore } from "@/agents/canvasAgents";
import { cachedElements, forgetScene } from "@/canvas/sceneCache";
import type { ChatMode } from "@/nodes/types";
import { nodesStore, terminalOf } from "@/store/nodes";
import { projectsStore, type Project } from "@/store/projects";
import { workspacesStore } from "@/store/workspaces";
import { forgetReadProjects } from "./cardsAnywhere";
import { chatStore } from "./chatStore";
import { emptyChat } from "./reducer";
import { asLaunchedChat, type Picked } from "./launchChat";
import { emptyShell } from "./shell";
import { shellStore } from "./roster";
import { owedNote, watchUnheard } from "./unheardCalls";

/*
 * The gate, asked about a chat of a project the window does not show ("b", while "a" is open): each ask is judged by that
 * project's own folder, question and card, and never by what is on screen.
 */

const world = vi.hoisted(() => ({ turnReady: true, placed: [] as unknown[][], opened: [] as unknown[][], ready: new Set<string>() }));
vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("./sessions", () => ({ connected: async () => ({ call: async () => ({}) }) }));
vi.mock("./placeChat", () => ({
  placeChatOf: async (workspaceId: string, _: unknown, given: { cwd: string; starts: Picked }) => {
    world.placed.push([workspaceId, given.cwd]);
    const payload = await asLaunchedChat({ title: "", name: "Robin", agent: "claude", cwd: given.cwd, shell: "default", command: "" }, given.starts);
    await nodesStore.getState().create("new", { workspaceId, kind: "terminal", payload });
    return "new";
  },
}));
const followed = vi.hoisted(() => vi.fn(() => Promise.resolve()));
vi.mock("./archivedCards", () => ({ followArchive: followed }));
vi.mock("./conversations", () => ({
  openConversation: async (target: unknown, at: { workspaceId: string }) => {
    world.opened.push([target, at.workspaceId]);
    return { ok: false, why: "not here" };
  },
}));
vi.mock("./chatSession", async (original) => ({
  ...(await original<typeof import("./chatSession")>()),
  openChat: (id: string) => void world.ready.add(id),
  ready: (id: string) => (world.ready.has(id) ? {} : null),
  turnReady: async () => world.turnReady,
  instanceOf: (id: string) => `kit-of-${id}`,
}));
vi.mock("./engine", async (original) => ({ ...(await original<typeof import("./engine")>()), chatKit: async (_: unknown, id: string) => `kit-of-${id}` }));

const { judge } = await import("./clientGate");
const { isKnownFolder } = await import("./clientRoots");

const chat = (threadId: string, mode: ChatMode, more: object = {}) => JSON.stringify({ title: "", name: threadId, agent: "claude", cwd: "C:/web", shell: "default", command: "", engine: { threadId, model: "m", mode }, ...more });
const ask = (about: string, threadId: string | null, payload: object = {}, more: object = {}) => judge({ id: 1, tag: "t", command: null, threadId, about, payload, ...more } as never);
const project = (id: string, path: string) => ({ id, name: id, path, lastOpenedAt: 0, missing: false }) as Project;

let unreadable: string;
let rows: Record<string, { id: string; kind: string; payloadJson: string }[]>;

beforeEach(async () => {
  Object.assign(world, { turnReady: true, placed: [], opened: [], ready: new Set() });
  unreadable = "";
  rows = {
    a1: [{ id: "ada", kind: "terminal", payloadJson: chat("t-ada", "auto", { cwd: "C:/api" }) }],
    b1: [{ id: "bea", kind: "terminal", payloadJson: chat("t-bea", "edits") }],
    b2: [
      { id: "bob", kind: "terminal", payloadJson: chat("t-bob", "auto", { engine: undefined, chatAside: { threadId: "t-bob", model: "m", mode: "auto" }, sessionId: "s-bob" }) },
      { id: "cli", kind: "terminal", payloadJson: chat("", "auto", { engine: undefined, sessionId: "s-cli" }) },
    ],
  };
  const canvases = { a: ["a1"], b: ["b1", "b2"] } as Record<string, string[]>;
  mockIPC((cmd, raw) => {
    const args = (raw ?? {}) as { projectId: string; id: string; key: string };
    if (args.projectId && args.projectId === unreadable) throw new Error("locked");
    if (cmd === "list_workspaces") return canvases[args.projectId].map((id, position) => ({ id, projectId: args.projectId, name: id, position, pantheon: null, kind: "canvas", folder: null }));
    if (cmd === "agent_nodes") return canvases[args.projectId].flatMap((workspaceId) => rows[workspaceId].map((row) => ({ ...row, workspaceId })));
    if (cmd === "list_closed_workspaces") return [];
    if (cmd === "engine_missed_calls") return { since: 0, calls: ["call-1"] };
    if (cmd === "load_workspace") return { elementsJson: "[]", appStateJson: null, files: [], nodes: rows[args.id] };
    if (cmd === "get_setting") return args.key === "ui.activeWorkspaceId.b" ? "b2" : null;
    return undefined;
  });
  for (const id of ["a1", "b1", "b2"]) forgetScene(id);
  nodesStore.setState({ nodes: {} });
  canvasAgentsStore.setState({ byProject: {} });
  const none = { defaultId: null, presets: [] };
  agentPresetsStore.setState({ byProject: { a: none, b: none }, status: { a: "ready", b: "ready" }, load: async () => none } as never);
  forgetReadProjects();
  projectsStore.setState({ projects: [project("a", "C:/api"), project("b", "C:/web")], activeId: "a", view: "project" });
  workspacesStore.setState({ projectId: null, workspaces: [], held: {}, closed: [], activeId: null, lastCanvasId: null });
  await workspacesStore.getState().load("a");
  shellStore.setState({
    shell: {
      ...emptyShell,
      projects: { "e-a": { id: "e-a", title: "a", workspaceRoot: "C:\\api" }, "e-b": { id: "e-b", title: "b", workspaceRoot: "C:\\web" }, "e-x": { id: "e-x", title: "x", workspaceRoot: "C:/elsewhere" } },
      records: { "import:claude:s-old": { id: "import:claude:s-old", projectId: "e-b" }, "import:claude:s-far": { id: "import:claude:s-far", projectId: "e-x" } },
    },
  });
});
afterEach(clearMocks);

describe("a chat launched from a page, in a project the window does not show", () => {
  it("gets its card on that project's own canvas, the last one used, and the window stays where it is", async () => {
    const answer = await ask("launch", null, { threadId: "t-new", projectId: "e-b", runtimeMode: "full-access" }, { paired: false });
    expect(world.placed).toEqual([["b2", "C:\\web"]]);
    expect(answer).toMatchObject({ kind: "payload", payload: { threadId: "t-new", title: "Robin", runtimeMode: "auto" } });
    expect(workspacesStore.getState()).toMatchObject({ projectId: "a", activeId: "a1" });
  });

  it("keeps the level picked in the page, on its card and in the engine, and names one when the page does not", async () => {
    const answer = await ask("launch", null, { threadId: "t-new", projectId: "e-b", modelSelection: { model: "claude-opus-5-6", instanceId: "x", options: [{ id: "effort", value: "max" }, { id: "fastMode", value: true }] } });
    expect(answer).toMatchObject({ payload: { modelSelection: { options: [{ id: "effort", value: "max" }, { id: "fastMode", value: true }] } } });
    expect(terminalOf(nodesStore.getState().nodes.new)?.engine).toMatchObject({ effort: "max", fast: true });
    nodesStore.setState({ nodes: {} });
    const plain = await ask("launch", null, { threadId: "t-two", projectId: "e-b", modelSelection: { model: "claude-opus-5-6", instanceId: "x" } });
    expect(plain).toMatchObject({ payload: { modelSelection: { options: [{ id: "effort", value: "medium" }] } } });
  });

  it("runs in what was picked in the window's page, on its card too", async () => {
    for (const [picked, mode] of [["auto", "auto"], ["auto-accept-edits", "edits"], ["approval-required", "asks"]] as const) {
      nodesStore.setState({ nodes: {} });
      expect(await ask("launch", null, { projectId: "e-b", runtimeMode: picked }, { paired: false })).toMatchObject({ payload: { runtimeMode: picked } });
      expect(terminalOf(nodesStore.getState().nodes.new)?.engine?.mode).toBe(mode);
    }
    nodesStore.setState({ nodes: {} });
    expect(await ask("launch", null, { projectId: "e-b", runtimeMode: "auto", interactionMode: "plan" }, { paired: false })).toMatchObject({ payload: { runtimeMode: "approval-required", interactionMode: "plan" } });
  });

  it("is held to its project's Default preset, and asks where the presets cannot be read", async () => {
    const start = async (permission: string | null, status = "ready") => {
      nodesStore.setState({ nodes: {} });
      const b = { defaultId: "d", presets: [{ id: "d", agent: "claude", permission }] };
      agentPresetsStore.setState({ byProject: { b }, status: { b: status }, load: async () => b } as never);
      const answer = (await ask("launch", null, { projectId: "e-b", runtimeMode: "auto" }, { paired: false })) as unknown as { payload: { runtimeMode: string } };
      return answer.payload.runtimeMode;
    };
    expect(await start("ask")).toBe("approval-required");
    expect(await start("edits")).toBe("auto-accept-edits");
    expect(await start("work")).toBe("auto");
    expect(await start(null)).toBe("auto");
    expect(await start(null, "error")).toBe("approval-required");
  });

  it("asks first when a paired browser started it, or when nothing says who did", async () => {
    for (const who of [{ paired: true }, {}]) {
      nodesStore.setState({ nodes: {} });
      expect(await ask("launch", null, { projectId: "e-b", runtimeMode: "auto" }, who)).toMatchObject({ payload: { runtimeMode: "approval-required" } });
    }
  });

  it("goes on the canvas on screen when the folder is that project's", async () => {
    await ask("launch", null, { projectId: "e-a" });
    expect(world.placed).toEqual([["a1", "C:\\api"]]);
  });

  it("is refused in a folder of no project, and where a project cannot be read", async () => {
    expect((await ask("launch", null, { projectId: "e-x" })).kind).toBe("refuse");
    expect((await ask("launch", null, { workspaceStrategy: { worktreePath: "C:/web/../secrets" } })).kind).toBe("refuse");
    unreadable = "b";
    forgetReadProjects();
    workspacesStore.setState({ held: {} });
    await expect(ask("launch", null, { projectId: "e-a" })).rejects.toThrow();
    expect(world.placed).toEqual([]);
  });

  it("never goes on from a thread whose card stands in a project not read yet", async () => {
    expect((await ask("launch", null, { threadId: "t-bea", projectId: "e-a" })).kind).toBe("refuse");
    expect((await ask("launch", null, { threadId: "t-bob", projectId: "e-a" })).kind).toBe("refuse");
    expect(world.placed).toEqual([]);
  });
});

describe("a chat of another project, asked about from a page", () => {
  it("has its mode capped at its own card's, not at a chat's on screen", async () => {
    // Bea starts in Edits: Auto is above her, though Ada, on screen, runs in it.
    expect(await ask("mode", "t-bea", { runtimeMode: "auto" })).toMatchObject({ kind: "payload", payload: { runtimeMode: "auto-accept-edits" } });
    expect(await ask("mode", "t-bea", { runtimeMode: "full-access" })).toMatchObject({ kind: "payload", payload: { runtimeMode: "auto-accept-edits" } });
    expect(await ask("model", "t-bea", { modelSelection: { model: "claude-x", instanceId: "claudeAgent" } })).toMatchObject({ kind: "payload", payload: { modelSelection: { instanceId: "kit-of-bea" } } });
  });

  it("is not taken out of Plan only by a message's own settings", async () => {
    const card = terminalOf(nodesStore.getState().nodes.bea) ?? (await ask("mode", "t-bea", { runtimeMode: "auto" }), terminalOf(nodesStore.getState().nodes.bea))!;
    nodesStore.getState().update("bea", { engine: { ...card.engine!, next: "plan" } });
    const set = (interactionMode: string) => judge({ id: 1, tag: "orchestration.dispatchCommand", command: "thread.interaction-mode.set", threadId: "t-bea", about: "aside", payload: { interactionMode } });
    expect((await set("default")).kind).toBe("refuse");
    expect((await set("plan")).kind).toBe("pass");
  });

  it("is sent to on its own card, which reads that canvas alone, and is held by what holds its own kit", async () => {
    expect((await ask("send", "t-bea")).kind).toBe("pass");
    expect(terminalOf(nodesStore.getState().nodes.bea)?.name).toBe("t-bea");
    expect(cachedElements("b2")).toBeUndefined();
    world.turnReady = false;
    expect((await ask("send", "t-bea")).kind).toBe("refuse");
  });

  it("is never deleted from a page while it has a card, wherever that stands", async () => {
    expect((await ask("delete", "t-bea")).kind).toBe("refuse");
    expect((await ask("delete", "t-no-card")).kind).toBe("pass");
  });

  it("is refused all it writes while it is in terminal view there", async () => {
    for (const about of ["send", "mode", "model", "rename", "unarchive", "rewind", "delete", "aside"]) expect((await ask(about, "t-bob")).kind, about).toBe("refuse");
  });

  it("does not send to a session a terminal there writes", async () => {
    expect((await ask("send", "import:claude:s-cli")).kind).toBe("refuse");
    expect((await ask("mode", "import:claude:s-cli", { runtimeMode: "auto" })).kind).toBe("refuse");
    expect(nodesStore.getState().nodes.cli).toBeDefined();
  });

  it("is judged by nothing when its project cannot be read: the ask fails, which refuses it", async () => {
    unreadable = "b";
    forgetReadProjects();
    workspacesStore.setState({ held: {} });
    for (const about of ["send", "delete", "imported", "rewind"]) await expect(ask(about, "t-bea"), about).rejects.toThrow();
  });

  it("is brought in from a session on its own project's canvas, and from no folder of no project", async () => {
    await ask("open-import", "import:claude:s-old");
    expect(world.opened).toEqual([[{ session: "s-old" }, "b2"]]);
    expect((await ask("open-import", "import:claude:s-far")).kind).toBe("refuse");
    expect(world.opened).toHaveLength(1);
  });

  it("opens no folder outside every project", async () => {
    expect((await ask("root", null, {}, { path: "C:/elsewhere" })).kind).toBe("refuse");
    expect(isKnownFolder("C:/web/src")).toBe(true);
  });
});

it("follows an archive and its undoing in the page, so that the chat's card goes and comes back as from the app's own list", async () => {
  followed.mockClear();
  expect(await ask("aside", "t-ada", {}, { command: "thread.archive" })).toEqual({ kind: "pass" });
  expect(await ask("unarchive", "t-ada", {}, { command: "thread.unarchive" })).toEqual({ kind: "pass" });
  expect(followed.mock.calls).toEqual([["t-ada", true], ["t-ada", false]]);
  // A chat in terminal view is refused, and nothing is followed.
  expect(await ask("unarchive", "t-bob", {}, { command: "thread.unarchive" })).toMatchObject({ kind: "refuse" });
  expect(followed).toHaveBeenCalledTimes(2);
});

it("runs a message on what its chat's card says, whatever the page had drawn: a pick made just before it counts", async () => {
  await ask("mode", "t-bea", { runtimeMode: "auto" });
  const bea = terminalOf(nodesStore.getState().nodes.bea)!;
  nodesStore.setState((state) => ({ nodes: { ...state.nodes, bea: { ...state.nodes.bea, payload: { ...bea, engine: { ...bea.engine!, model: "claude-opus-5-6", effort: "low", fast: true } } } as never } }));
  const drawn = { instanceId: "kit-of-bea", model: "claude-sonnet-5-6", options: [{ id: "effort", value: "max" }] };
  expect(await ask("send", "t-bea", { type: "message.dispatch", threadId: "t-bea", messageId: "m", text: "go on", modelSelection: drawn })).toEqual({
    kind: "payload",
    payload: { type: "message.dispatch", threadId: "t-bea", messageId: "m", text: "go on", modelSelection: { instanceId: "kit-of-bea", model: "claude-opus-5-6", options: [{ id: "effort", value: "low" }, { id: "fastMode", value: true }] } },
  });
});

describe("the first message from a page after dummyPlane stopped a turn", () => {
  const message = (text: string) => ({ type: "message.dispatch", threadId: "t-bea", messageId: "m", text });
  /** dummyPlane stops the turn of "bea": a call of it ran that its guard was not asked about. */
  async function stopped() {
    chatStore.setState({ chats: { bea: emptyChat }, links: {} });
    const end = watchUnheard(() => {});
    const step = { id: "i", type: "command_execution", status: "completed", startedAt: "2026-12-20T11:00:00Z", nativeItemRef: { driver: "claudeAgent", nativeId: "call-1" }, output: "a" };
    chatStore.getState().update("bea", (chat) => ({ ...chat, records: { ...chat.records, items: { i: step } } }));
    await vi.waitFor(() => expect(owedNote("bea")).not.toBeNull());
    end();
  }

  it("says who stopped it, once: the next one goes as it was written", async () => {
    await stopped();
    const note = owedNote("bea");
    expect(await ask("send", "t-bea", message("go on"))).toEqual({ kind: "payload", payload: message(`${note}\n\ngo on`) });
    expect(owedNote("bea")).toBeNull();
    expect(await ask("send", "t-bea", message("and then"))).toEqual({ kind: "pass" });
  });

  it("is a later one when the first is a command, which goes as it is, or did not go", async () => {
    await stopped();
    expect(await ask("send", "t-bea", message("/compact"))).toEqual({ kind: "pass" });
    world.turnReady = false;
    expect((await ask("send", "t-bea", message("go on"))).kind).toBe("refuse");
    world.turnReady = true;
    expect((await ask("send", "t-bea", message("go on"))).kind).toBe("payload");
  });
});
