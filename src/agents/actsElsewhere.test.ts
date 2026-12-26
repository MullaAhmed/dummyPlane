// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { canvasStore } from "@/canvas/canvasStore";
import { createNodeElement } from "@/canvas/nodeElement";
import { createRemovalGuard } from "@/canvas/removalGuard";
import { cachedElements, forgetScene } from "@/canvas/sceneCache";
import { closeCardsOf } from "@/chat/closeCards";
import { sendChatLine, stopChat } from "@/engine/chatSession";
import { chatStore } from "@/engine/chatStore";
import { forgetReadProjects } from "@/engine/cardsAnywhere";
import { isFleetClosed } from "@/mission/store";
import { disposeTerminal } from "@/nodes/terminal/registry";
import { restartByHand } from "@/nodes/terminal/restartByHand";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { projectsStore, type Project } from "@/store/projects";
import { terminalStatusStore } from "@/store/terminalStatus";
import { uiStore } from "@/store/ui";
import { workspacesStore } from "@/store/workspaces";
import { pauseAgents, sendToAgents } from "./broadcast";
import { canvasAgentsStore } from "./canvasAgents";
import { reachAgentOn, requestCloseOn, takeOff } from "./closeAnywhere";
import { nameForNewAgent } from "./naming";
import { askBeforeStart } from "./startQuestion";

/* The acts that lose something when they reach the wrong agent, each on one of project "b" while the window shows "a". */

vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" },
  newElementWith: (element: { version: number }, change: object) => ({ ...element, ...change, version: element.version + 1 }),
}));
vi.mock("@/nodes/terminal/registry", async () => {
  const { nodesStore: nodes } = await import("@/store/nodes");
  return { markForAutostart: vi.fn(), startUnseen: vi.fn(), disposeTerminal: vi.fn((id: string) => nodes.getState().close(id)) };
});
vi.mock("./startQuestion", () => ({ askBeforeStart: vi.fn(async () => "started") }));
vi.mock("@/engine/chatSession", async (original) => ({ ...(await original<typeof import("@/engine/chatSession")>()), openChat: vi.fn(), sendChatLine: vi.fn(async () => undefined), stopChat: vi.fn(async () => undefined) }));

const element = (id: string, kind: "terminal" | "fleet" = "terminal") => ({ ...createNodeElement(kind, { x: 0, y: 0 }), id, version: 1, isDeleted: false, frameId: null }) as unknown as ExcalidrawElement;
const payload = (name: string, cwd: string, more: object = {}) => ({ title: "", name, agent: "claude", cwd, shell: "default", command: "", ...more });
const fleet = { name: "Boss", session: payload("Boss", "C:/web", { role: "orchestrator" }) };
const row = (id: string, body: object, kind = "terminal") => ({ id, kind, payloadJson: JSON.stringify(body) });
const project = (id: string, path: string) => ({ id, name: id, path, lastOpenedAt: 0, missing: false }) as Project;

let screen: readonly ExcalidrawElement[];
let calls: { cmd: string; args: Record<string, unknown> }[];
const live = (elements: readonly ExcalidrawElement[] | undefined) => (elements ?? []).filter((e) => !e.isDeleted).map((e) => e.id);
const sent = (cmd: string) => calls.filter((call) => call.cmd === cmd).map((call) => call.args.nodeId);

beforeEach(async () => {
  vi.clearAllMocks();
  calls = [];
  const scenes: Record<string, { ids: string[]; nodes: object[] }> = {
    a1: { ids: ["ada"], nodes: [row("ada", payload("Ada", "C:/api"))] },
    b1: {
      ids: ["bea", "bob", "sub", "boss"],
      nodes: [row("bea", payload("Batman", "C:/web")), row("bob", payload("Robin", "C:/web", { engine: { threadId: "t-bob", model: "m", launched: true } })), row("sub", payload("Flash", "C:/web", { spawnedBy: "bea" })), row("boss", fleet, "orchestrator")],
    },
  };
  const canvases: Record<string, string[]> = { a: ["a1"], b: ["b1"] };
  mockIPC((cmd, raw) => {
    const args = (raw ?? {}) as Record<string, string>;
    calls.push({ cmd, args });
    if (cmd === "list_workspaces") return canvases[args.projectId].map((id, position) => ({ id, projectId: args.projectId, name: id, position, pantheon: "dc", kind: "canvas", folder: null }));
    if (cmd === "agent_nodes") return canvases[args.projectId].flatMap((workspaceId) => scenes[workspaceId].nodes.map((node) => ({ ...node, workspaceId })));
    if (cmd === "list_closed_workspaces") return [];
    if (cmd === "load_workspace") return { elementsJson: JSON.stringify(scenes[args.id].ids.map((id) => element(id, id === "boss" ? "fleet" : "terminal"))), appStateJson: null, files: [], nodes: scenes[args.id].nodes };
    if (cmd === "get_setting") return null;
    return cmd === "pty_interrupt" ? true : undefined;
  });
  for (const id of ["a1", "b1"]) forgetScene(id);
  nodesStore.setState({ nodes: {} });
  for (const id of ["a1", "b1"]) nodesStore.getState().forgetWorkspace(id);
  canvasAgentsStore.setState({ byProject: {} });
  forgetReadProjects();
  uiStore.setState({ closing: null });
  projectsStore.setState({ projects: [project("a", "C:/api"), project("b", "C:/web")], activeId: "a", view: "project" });
  workspacesStore.setState({ projectId: null, workspaces: [], held: {}, closed: [], activeId: null, lastCanvasId: null });
  await workspacesStore.getState().load("a");
  screen = [element("ada")];
  canvasStore.setState({
    frames: [],
    api: {
      getSceneElements: () => screen.filter((e) => !e.isDeleted),
      getSceneElementsIncludingDeleted: () => screen,
      updateScene: ({ elements }: { elements: readonly ExcalidrawElement[] }) => void (screen = elements),
    } as never,
  });
  await reachAgentOn("b1", "bea");
  await workspacesStore.getState().hold("b");
  for (const id of ["ada", "bea", "bob", "sub"]) {
    terminalStatusStore.getState().set(id, { state: "running" });
    agentActivityStore.getState().apply({ nodeId: id, activity: "working", since: 0 });
  }
});
afterEach(() => {
  // Nothing done to a project not shown moves the window, nor touches the agent on its screen.
  expect(workspacesStore.getState()).toMatchObject({ projectId: "a", activeId: "a1" });
  expect(live(screen)).toEqual(["ada"]);
  expect(nodesStore.getState().isClosed("ada")).toBe(false);
  clearMocks();
});

describe("an agent of a project the window does not show", () => {
  it("is stopped, its terminal's turn or its chat's run, and no other", async () => {
    expect(await pauseAgents(["bea"], "person")).toBe(1);
    expect(sent("pty_interrupt")).toEqual(["bea"]);
    chatStore.getState().update("bob", (chat) => ({ ...chat, runs: { r1: { id: "r1", status: "running", ordinal: 1, begun: true } } }) as never);
    await pauseAgents(["bob"], "person");
    expect(vi.mocked(stopChat).mock.calls).toEqual([["bob", "person"]]);
  });

  it("is restarted after the question of its own project, in its own folder", async () => {
    terminalStatusStore.getState().set("bea", { state: "stopped" });
    const start = vi.fn();
    expect(await restartByHand("bea", start)).toBe(true);
    expect(askBeforeStart).toHaveBeenCalledExactlyOnceWith({ projectId: "b", folder: "C:/web", program: "claude" });
    expect(start).toHaveBeenCalledWith(expect.objectContaining({ name: "Batman", cwd: "C:/web" }));
    // Given up at that question, it stays stopped.
    vi.mocked(askBeforeStart).mockResolvedValueOnce("cancelled");
    expect(await restartByHand("bea", start)).toBe(false);
    expect(start).toHaveBeenCalledTimes(1);
  });

  it("gets the message sent to it, a terminal's typed and a chat's sent", async () => {
    for (const id of ["bea", "bob"]) agentActivityStore.getState().apply({ nodeId: id, activity: "idle", since: 1 });
    expect((await sendToAgents(["bea", "bob"], "run the tests")).sent).toBe(2);
    expect(sent("pty_send_text")).toEqual(["bea"]);
    expect(vi.mocked(sendChatLine).mock.calls.map(([id, text]) => [id, text])).toEqual([["bob", "run the tests"]]);
  });

  it("asks before it is closed, with the sub-agents it opened there", async () => {
    await requestCloseOn("b1", "bea");
    expect(uiStore.getState().closing).toMatchObject({ agents: ["bea"], remove: ["bea"], children: ["sub"] });
    expect(live(cachedElements("b1"))).toEqual(["bea", "bob", "sub", "boss"]);
  });

  it("closes at once when it has nothing to lose, on its own canvas", async () => {
    terminalStatusStore.getState().set("sub", { state: "stopped" });
    await requestCloseOn("b1", "sub");
    expect(uiStore.getState().closing).toBeNull();
    expect(live(cachedElements("b1"))).toEqual(["bea", "bob", "boss"]);
  });

  it("leaves its canvas once closed, its process ended, and an Undo brings the card back there", () => {
    const removal = takeOff("b1", ["bea", "sub"])!;
    expect(live(cachedElements("b1"))).toEqual(["bob", "boss"]);
    // No canvas is there to end them: left running, they would work on with no card.
    expect(vi.mocked(disposeTerminal).mock.calls.map(([id]) => id)).toEqual(["bea", "sub"]);
    expect(removal.restore()).toBe("back");
    expect(live(cachedElements("b1"))).toEqual(["bea", "bob", "sub", "boss"]);
  });

  it("holds its mission when a Fleet is closed there, and takes it up again with the Undo", () => {
    const removal = takeOff("b1", ["boss"])!;
    expect(isFleetClosed("boss")).toBe(true);
    removal.restore();
    expect(isFleetClosed("boss")).toBe(false);
  });

  it("leaves no pass behind: a running agent of that canvas, opened later, is still asked about", () => {
    takeOff("b1", ["bea"])!.restore();
    const check = createRemovalGuard(() => true, [element("bea")]);
    expect(check([{ ...element("bea"), isDeleted: true }], ["bea"]).ask).not.toBeNull();
  });

  it("has its card closed when its chat is deleted, and no other card", async () => {
    await closeCardsOf(["t-bob"]);
    expect(live(cachedElements("b1"))).toEqual(["bea", "sub", "boss"]);
    expect(vi.mocked(disposeTerminal).mock.calls.map(([id]) => id)).toEqual(["bob"]);
  });

  it("gives a new agent there a name none of that project has, from that canvas's own set", async () => {
    const before = calls.filter(({ cmd }) => cmd === "set_workspace_pantheon").length;
    const name = await nameForNewAgent("b1");
    expect(["Batman", "Robin", "Flash"]).not.toContain(name);
    expect(calls.filter(({ cmd }) => cmd === "set_workspace_pantheon")).toHaveLength(before);
  });
});
