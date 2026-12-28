// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { mockIPC } from "@tauri-apps/api/mocks";
import { canvasAgentsStore } from "@/agents/canvasAgents";
import { canvasStore } from "@/canvas/canvasStore";
import { createNodeElement } from "@/canvas/nodeElement";
import { cachedElements, forgetScene } from "@/canvas/sceneCache";
import { nodesStore } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import { shellStore } from "./roster";
import { emptyShell } from "./shell";

/* Archive and unarchive are one act in the page and in the app's list: the chat's card leaves its canvas, and comes back to it. */

const engine = vi.hoisted(() => ({ openThread: vi.fn(), command: vi.fn(() => Promise.resolve()), archivedAt: null as string | null, reads: 0 }));
vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" },
  newElementWith: (element: object, change: object) => ({ ...element, ...change }),
}));
vi.mock("./openThread", async (original) => ({ ...(await original<object>()), openThread: engine.openThread }));
vi.mock("./threadCommand", () => ({ threadCommand: engine.command }));
vi.mock("./sessions", () => ({
  connected: async () => ({
    call: async () => {
      engine.reads += 1;
      return { thread: { id: "x", archivedAt: engine.archivedAt } };
    },
  }),
}));

const { bringCardsBack, followArchive, putCardsAway, takeOutOfArchive } = await import("./archivedCards");

const card = (id: string) => ({ ...createNodeElement("terminal", { x: 0, y: 0 }), id }) as unknown as ExcalidrawElement;
const payload = (id: string) => ({ title: "", name: id, agent: "claude", cwd: "C:/api", shell: "default", command: "", engine: { threadId: `t-${id}`, model: "m" } });
const live = (elements: readonly ExcalidrawElement[] | null | undefined) => (elements ?? []).filter((e) => !e.isDeleted).map((e) => e.id);
const listed = (...ids: string[]) =>
  shellStore.setState({ shell: { ...emptyShell, projects: { p: { id: "p", title: "api", workspaceRoot: "C:/api" } }, records: Object.fromEntries(ids.map((id) => [id, { id, projectId: "p", title: id }])) } });

let screen: readonly ExcalidrawElement[];
let run = 0;
let ids: Record<"a" | "b" | "c", string>;

beforeEach(() => {
  vi.clearAllMocks();
  Object.assign(engine, { archivedAt: null, reads: 0 });
  // A node closed in one test stays closed: each has its own.
  run += 1;
  ids = { a: `a${run}`, b: `b${run}`, c: `c${run}` };
  const on = { w1: [ids.a, ids.b], w2: [ids.c] } as Record<string, string[]>;
  for (const id of ["w1", "w2"]) forgetScene(id);
  mockIPC((cmd, args) => {
    if (cmd === "list_workspaces") return ["w1", "w2"].map((id, position) => ({ id, projectId: "p", name: id, position, pantheon: null, kind: "canvas", folder: null }));
    if (cmd === "agent_nodes" || cmd === "list_closed_workspaces") return [];
    if (cmd !== "load_workspace") return undefined;
    const here = on[(args as { id: string }).id] ?? [];
    return { elementsJson: JSON.stringify(here.map(card)), appStateJson: null, files: [], nodes: here.map((id) => ({ id, kind: "terminal", payloadJson: JSON.stringify(payload(id)) })) };
  });
  nodesStore.setState({ nodes: {} });
  canvasAgentsStore.setState({ byProject: {} });
  projectsStore.setState({ activeId: "p", projects: [{ id: "p", name: "api", path: "C:/api" } as never] });
  workspacesStore.setState({ projectId: "p", activeId: "w1", workspaces: ["w1", "w2"].map((id) => ({ id, kind: "canvas", name: id }) as unknown as Workspace) });
  screen = [ids.a, ids.b].map(card);
  canvasStore.setState({
    api: {
      getSceneElements: () => screen.filter((e) => !e.isDeleted),
      getSceneElementsIncludingDeleted: () => screen,
      updateScene: ({ elements }: { elements: readonly ExcalidrawElement[] }) => void (screen = elements),
    } as never,
  });
  listed(`t-${ids.a}`, `t-${ids.b}`, `t-${ids.c}`);
});

describe("the card of an archived chat", () => {
  it("leaves its canvas, on screen or not, and comes back as it was once the chat is out of the archive", async () => {
    await putCardsAway([`t-${ids.a}`, `t-${ids.c}`, "t-without-card"]);
    expect([live(screen), live(cachedElements("w2"))]).toEqual([[ids.b], []]);
    await bringCardsBack([`t-${ids.a}`, `t-${ids.c}`]);
    expect([live(screen), live(cachedElements("w2"))]).toEqual([[ids.a, ids.b], [ids.c]]);
    expect(nodesStore.getState().isClosed(ids.a)).toBe(false);
    expect(engine.openThread).not.toHaveBeenCalled();
  });

  it("is a new one for a chat archived before this run, and none is added to a chat that has one", async () => {
    engine.openThread.mockResolvedValue({ nodeId: "new", workspaceId: "w1" });
    listed("t-old", `t-${ids.a}`);
    await bringCardsBack(["t-old", `t-${ids.a}`]);
    expect(engine.openThread).toHaveBeenCalledExactlyOnceWith(expect.any(String), "t-old", expect.anything());
  });

  it("waits for the engine's list to have the chat again: its folder is read there", async () => {
    listed();
    const back = bringCardsBack(["t-late"]);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(engine.openThread).not.toHaveBeenCalled();
    listed("t-late");
    await back;
    expect(engine.openThread).toHaveBeenCalledOnce();
  });

  it("comes back with one press: the chat leaves the archive first", async () => {
    listed("t-old");
    await takeOutOfArchive("t-old");
    expect(engine.command).toHaveBeenCalledExactlyOnceWith("t-old", { type: "thread.unarchive" });
    expect(engine.openThread).toHaveBeenCalledOnce();
  });
});

describe("a chat archived in the page", () => {
  it("loses its card once the engine archived it, and not before", async () => {
    const followed = followArchive(`t-${ids.a}`, true);
    await vi.waitFor(() => expect(engine.reads).toBeGreaterThan(0));
    expect(live(screen)).toEqual([ids.a, ids.b]);
    engine.archivedAt = "2026-12-28T10:00:00.000Z";
    await followed;
    expect(live(screen)).toEqual([ids.b]);
  });

  it("keeps it when the engine never archives it", async () => {
    vi.useFakeTimers();
    const followed = followArchive(`t-${ids.b}`, true);
    await vi.runAllTimersAsync();
    await followed;
    vi.useRealTimers();
    expect(live(screen)).toEqual([ids.a, ids.b]);
  });

  it("gets it back when it is taken out there", async () => {
    await putCardsAway([`t-${ids.a}`]);
    await followArchive(`t-${ids.a}`, false);
    expect(live(screen)).toEqual([ids.a, ids.b]);
  });
});
