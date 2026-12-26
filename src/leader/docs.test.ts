// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { canvasAgentsStore } from "@/agents/canvasAgents";
import { cachedElements, forgetScene, rememberScene } from "@/canvas/sceneCache";
import { chatStore } from "@/engine/chatStore";
import { emptyChat } from "@/engine/reducer";
import { agentActivityStore } from "@/store/agentActivity";
import { terminalStatusStore } from "@/store/terminalStatus";
import { forgetReadProjects } from "@/engine/cardsAnywhere";
import { canvasTopic, inPieces, createJoiner, liveOf, nodesTopic, type AgentNow, type Said, type Told } from "@/follower/doc";
import { createMirror, createMirrorStore, type Mirror, type MirrorState } from "@/follower/mirror";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { projectsStore, type Project } from "@/store/projects";
import { workspacesStore } from "@/store/workspaces";
import { createLeader, EVERY_MS, readAsk, type Leader } from "./docs";

vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" },
  newElementWith: (element: { version: number }, change: object) => ({ ...element, ...change, version: element.version + 1 }),
}));

/** Every command that reached Rust: a page that looks makes none that writes. */
let commands: string[] = [];
const element = (id: string, version = 1, more: object = {}) => ({ id, type: "rectangle", x: 0, y: 0, width: 10, height: 10, version, versionNonce: version, isDeleted: false, ...more }) as unknown as ExcalidrawElement;
const board = (workspaceId: string, title: string, more: object = {}): NodeRecord => ({ workspaceId, kind: "kanban", payload: { title, columns: [], cards: {}, ...more } }) as unknown as NodeRecord;
const project = (id: string) => ({ id, name: id, path: `C:/${id}`, lastOpenedAt: 0, missing: false }) as Project;
const show = (id: string, elements: ExcalidrawElement[], files: object = {}) => rememberScene(id, elements, {} as never, files as never, []);

beforeEach(async () => {
  vi.useFakeTimers();
  commands = [];
  const canvases: Record<string, string[]> = { a: ["a1", "a2"], b: ["b1"] };
  mockIPC((cmd, raw) => {
    const args = (raw ?? {}) as Record<string, string>;
    commands.push(cmd);
    if (cmd === "list_workspaces") return canvases[args.projectId].map((id, position) => ({ id, projectId: args.projectId, name: id, position, pantheon: null, kind: "canvas", folder: null }));
    if (cmd === "load_workspace") return { elementsJson: JSON.stringify([element(`${args.id}-e`)]), appStateJson: null, files: [], nodes: [{ id: `${args.id}-n`, kind: "kanban", payloadJson: JSON.stringify({ title: args.id, columns: [], cards: {} }) }] };
    if (cmd === "list_closed_workspaces" || cmd === "agent_nodes") return [];
    return null;
  });
  for (const id of ["a1", "a2", "b1"]) forgetScene(id);
  nodesStore.setState({ nodes: {} });
  canvasAgentsStore.setState({ byProject: {} });
  forgetReadProjects();
  projectsStore.setState({ projects: [project("a"), project("b")], activeId: "a", view: "project" });
  workspacesStore.setState({ projectId: null, workspaces: [], held: {}, closed: [], activeId: null, lastCanvasId: null });
  await workspacesStore.getState().load("a");
  commands = [];
});
afterEach(() => {
  clearMocks();
  vi.useRealTimers();
});

/** A page: its own copy, behind a link that can be cut. */
function pageOf(leader: () => Leader, id: number) {
  const store = createMirrorStore();
  let nodes: Record<string, NodeRecord> = {};
  let agents: Record<string, AgentNow> = {};
  let hear: (body: unknown) => void = () => undefined;
  let arrive: () => void = () => undefined;
  let open = true;
  const told: Told[] = [];
  const mirror: Mirror = createMirror(
    {
      ask: (body) => {
        if (open) void leader().heard(id, JSON.parse(JSON.stringify(body)));
        return open;
      },
      onDoc: (listener) => ((hear = listener), () => undefined),
      onArrival: (listener) => ((arrive = listener), () => undefined),
    },
    { store, setNodes: (next) => (nodes = next), setAgents: (next) => (agents = next) },
  );
  mirror.start();
  return {
    mirror,
    told,
    say: (said: Said) => {
      if (!open) return;
      const body = JSON.parse(JSON.stringify(said)) as Said;
      if (!("piece" in body)) told.push(body);
      hear(body);
    },
    cut: () => {
      open = false;
      leader().left(id);
    },
    back: () => {
      open = true;
      arrive();
    },
    state: (): MirrorState => store.getState(),
    nodes: () => nodes,
    agents: () => agents,
  };
}
type Page = ReturnType<typeof pageOf>;

function world(count = 2) {
  const pages = new Map<number, Page>();
  const say = (page: number, said: Said) => pages.get(page)?.say(said);
  let leader = createLeader({ say, epoch: "run-1" });
  let off = leader.listen();
  for (let id = 1; id <= count; id++) pages.set(id, pageOf(() => leader, id));
  return {
    pages: [...pages.values()],
    settle: () => vi.advanceTimersByTimeAsync(EVERY_MS * 3),
    restart() {
      off();
      leader = createLeader({ say, epoch: "run-2" });
      off = leader.listen();
    },
  };
}
const plain = (value: unknown) => JSON.parse(JSON.stringify(value)) as unknown;

describe("what a browser sees", () => {
  it("leaves out the line a custom agent starts with, which may hold a key", async () => {
    const { pages: [page], settle } = world(1);
    await nodesStore.getState().create("own", { workspaceId: "a1", kind: "terminal", payload: { title: "", name: "Mine", agent: "custom", cwd: "C:/a", shell: "default", command: "mine --key s3cret" } });
    page.mirror.look("a", "a1");
    await settle();
    expect(page.nodes().own.payload).toMatchObject({ name: "Mine", command: "" });
    expect(JSON.stringify(page.told)).not.toContain("s3cret");
  });

  it("is told of an element changed in place, as Excalidraw changes those it drags", async () => {
    const { pages: [page], settle } = world(1);
    const card = element("card");
    show("a1", [card]);
    page.mirror.look("a", "a1");
    await settle();
    Object.assign(card, { x: 300, version: 2, versionNonce: 9 });
    show("a1", [card]);
    await settle();
    expect(page.state().canvases.a1.elements).toMatchObject([{ id: "card", x: 300, version: 2 }]);
  });

  it("is all of what it looks at, then each change, and nothing of what it does not", async () => {
    const { pages: [page, other], settle } = world();
    page.mirror.look("a", "a1");
    other.mirror.look("b", "b1");
    await settle();
    expect(page.state().places?.map((p) => [p.id, p.tabs.map((t) => t.id)])).toEqual([["a", ["a1", "a2"]], ["b", ["b1"]]]);
    expect(page.state().canvases.a1.elements.map((e) => e.id)).toEqual(["a1-e"]);
    expect(Object.keys(page.nodes())).toEqual(["a1-n"]);
    // Its own project, which the window does not show, and does not go to.
    expect(other.state().canvases.b1.elements.map((e) => e.id)).toEqual(["b1-e"]);
    expect(workspacesStore.getState()).toMatchObject({ projectId: "a" });

    const before = other.told.length;
    show("a1", [element("a1-e", 2, { x: 50 }), element("new")]);
    nodesStore.getState().update("a1-n", { title: "Renamed" });
    await settle();
    expect(page.state().canvases.a1.elements).toEqual([element("a1-e", 2, { x: 50 }), element("new")]);
    expect(page.nodes()["a1-n"].payload).toMatchObject({ title: "Renamed", columns: [] });
    // The canvas of the other browser had no change: nothing was told to it.
    expect(other.told).toHaveLength(before);
  });

  it("loses what was deleted or closed, while the window keeps it for its undo", async () => {
    const { pages: [page], settle } = world(1);
    page.mirror.look("a", "a1");
    await settle();
    show("a1", [element("a1-e", 2, { isDeleted: true })]);
    nodesStore.getState().close("a1-n");
    await settle();
    expect(page.state().canvases.a1.elements).toEqual([]);
    expect(page.nodes()).toEqual({});
  });

  it("is told of a canvas that is no project's, and reads nothing for it", async () => {
    const { pages: [page], settle } = world(1);
    page.mirror.look("a", "elsewhere");
    await settle();
    expect(page.state().gone).toEqual([canvasTopic("elsewhere")]);
    expect(commands).not.toContain("load_workspace");
  });

  it("shows a drag as few messages, however many the window makes", async () => {
    const { pages: [page], settle } = world(1);
    page.mirror.look("a", "a1");
    await settle();
    const before = page.told.length;
    for (let i = 2; i < 200; i++) show("a1", [element("a1-e", i, { x: i })]);
    await settle();
    expect(page.told.length - before).toBe(1);
    expect(page.state().canvases.a1.elements[0].x).toBe(199);
  });

  it("gets a picture once, after the elements, and one that came while it was away", async () => {
    const picture = (id: string) => ({ [id]: { id, mimeType: "image/png", dataURL: `data:${id}`, created: 1 } });
    const { pages: [page], settle } = world(1);
    page.mirror.look("a", "a1");
    await settle();
    show("a1", [element("a1-e", 2)], picture("p1"));
    await settle();
    show("a1", [element("a1-e", 3)], picture("p1"));
    await settle();
    expect(page.told.filter((told) => "picture" in told)).toHaveLength(1);
    page.cut();
    show("a1", [element("a1-e", 4)], { ...picture("p1"), ...picture("p2") });
    page.back();
    await settle();
    expect(Object.keys(page.state().canvases.a1.pictures).sort()).toEqual(["p1", "p2"]);
  });
});

describe("a browser that comes back", () => {
  it("gets what it missed alone, while another one looks on", async () => {
    const { pages: [page, other], settle } = world();
    for (const one of [page, other]) one.mirror.look("a", "a1");
    await settle();
    page.cut();
    show("a1", [element("a1-e", 2, { x: 7 })]);
    await settle();
    page.told.length = 0;
    page.back();
    await settle();
    expect(page.state().canvases.a1.elements[0].x).toBe(7);
    // Changes, never the whole of it again.
    expect(page.told.filter((told) => "whole" in told)).toEqual([]);
  });

  it("gets all of it anew once dummyPlane was started again", async () => {
    const { pages: [page], settle, restart } = world(1);
    page.mirror.look("a", "a1");
    await settle();
    restart();
    show("a1", [element("after", 1)]);
    page.back();
    await settle();
    expect(page.state().canvases.a1.elements.map((e) => e.id)).toEqual(["after"]);
    show("a1", [element("after", 2, { x: 3 })]);
    await settle();
    expect(page.state().canvases.a1.elements[0].x).toBe(3);
  });
});

it("stays the window's own through random changes, moves between canvases and cuts, in two browsers at once", async () => {
  // The same run each time: a failure can be looked at again.
  let seed = 7;
  const random = (n: number) => ((seed = (seed * 48271) % 2147483647), seed % n);
  const { pages, settle } = world();
  const canvases = [["a", "a1"], ["a", "a2"], ["b", "b1"]] as const;
  const at = pages.map(() => canvases[0] as readonly [string, string]);
  pages.forEach((page) => page.mirror.look("a", "a1"));
  await settle();
  const away = new Set<Page>();
  for (let i = 0; i < 600; i++) {
    const [, id] = canvases[random(3)];
    const elements = [...(cachedElements(id) ?? [])];
    const nodes = Object.keys(nodesStore.getState().nodes);
    switch (random(9)) {
      case 0:
        elements.splice(random(elements.length + 1), 0, element(`e${i}`));
        break;
      case 1:
      case 2: {
        const which = random(elements.length || 1);
        if (elements[which]) elements[which] = { ...elements[which], x: i, version: elements[which].version + 1, versionNonce: i } as ExcalidrawElement;
        break;
      }
      case 3: {
        const which = random(elements.length || 1);
        if (elements[which]) elements[which] = { ...elements[which], isDeleted: !elements[which].isDeleted, version: elements[which].version + 1, versionNonce: i } as ExcalidrawElement;
        break;
      }
      case 4:
        elements.reverse();
        break;
      case 5:
        await nodesStore.getState().create(`n${i}`, board(id, `board ${i}`, random(2) ? { github: { repo: "o/r" } } : {}));
        break;
      case 6:
        if (nodes.length) nodesStore.getState().update(nodes[random(nodes.length)], random(2) ? { title: `t${i}` } : { github: undefined });
        break;
      case 7: {
        const which = random(pages.length);
        at[which] = canvases[random(3)];
        pages[which].mirror.look(...at[which]);
        break;
      }
      default: {
        const page = pages[random(pages.length)];
        if (away.delete(page)) page.back();
        else {
          away.add(page);
          page.cut();
        }
      }
    }
    // Only what was read is kept: writing one never read would make it.
    if (cachedElements(id)) show(id, elements);
    await vi.advanceTimersByTimeAsync(random(4) * 40);
  }
  for (const page of away) page.back();
  await settle();
  pages.forEach((page, i) => {
    const [projectId, id] = at[i];
    expect(page.state().canvases[id].elements).toEqual(plain(liveOf(cachedElements(id)!)));
    const own = Object.fromEntries(Object.entries(nodesStore.getState().nodes).filter(([node, record]) => !nodesStore.getState().isClosed(node) && record.workspaceId.startsWith(projectId)));
    expect(page.nodes()).toEqual(plain(own));
    // Few, though much happened: what it had already was not sent again each time.
    expect(page.told.length).toBeLessThan(1200);
  });
});

describe("what a page may say", () => {
  it("is the one question, and nothing that changes something", async () => {
    const { pages: [page], settle } = world(1);
    page.mirror.look("a", "a1");
    await settle();
    const nodes = nodesStore.getState().nodes;
    const elements = cachedElements("a1");
    const leader = createLeader({ say: () => undefined });
    commands = [];
    for (const body of [
      { nodes: { put: { "a1-n": board("a1", "Mine") } } },
      { ask: "change", topics: { [nodesTopic("a")]: null } },
      { topic: canvasTopic("a1"), changes: [{ canvas: { gone: ["a1-e"] } }] },
      { ask: "sync", topics: [canvasTopic("a1")] },
      "sync",
      null,
      7,
    ]) await leader.heard(1, body);
    await settle();
    expect(nodesStore.getState().nodes).toBe(nodes);
    expect(cachedElements("a1")).toBe(elements);
    expect(commands).toEqual([]);
  });

  it("names documents alone, and few of them", () => {
    expect(readAsk({ ask: "sync", epoch: 3, topics: { places: null, "nodes:a": 4, "settings:all": null, "canvas:../../x": null, "canvas:c": "1" } })).toEqual({ ask: "sync", epoch: null, topics: { places: null, "nodes:a": 4 } });
    expect(readAsk({ ask: "sync", epoch: null, topics: Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`canvas:${i}`, null])) })).toBeNull();
  });
});

it("a message too long goes in pieces, put together only when all came in order", () => {
  const told: Told = { topic: canvasTopic("c"), epoch: "e", seq: 1, whole: Array.from({ length: 50 }, (_, i) => element(`é${i}`)) };
  const pieces = inPieces(told, 100);
  expect(pieces.length).toBeGreaterThan(10);
  const joiner = createJoiner();
  expect(pieces.map((piece) => joiner.take(piece)).filter(Boolean)).toEqual([plain(told)]);
  expect([...pieces.slice(0, 3), ...pieces.slice(4)].map((piece) => joiner.take(piece)).filter(Boolean)).toEqual([]);
});

it("tells where the agents stand as the window says it, and the end of a chat, not all of it", async () => {
  const { pages: [page], settle } = world(1);
  const agent = (more: object = {}) => ({ workspaceId: "a1", kind: "terminal", payload: { title: "", name: "Hulk", agent: "claude", cwd: "C:/a", shell: "default", command: "", ...more } }) as unknown as NodeRecord;
  nodesStore.setState({ nodes: { t: agent(), other: { ...agent(), workspaceId: "b1" } as NodeRecord } });
  terminalStatusStore.getState().set("t", { state: "running" });
  terminalStatusStore.getState().set("other", { state: "running" });
  agentActivityStore.getState().apply({ nodeId: "t", activity: "working", since: 5 });
  const message = (n: number) => ({ kind: "message", id: `m${n}`, role: n % 2 ? "user" : "assistant", text: `words ${n}`, streaming: false, run: 1, at: n });
  chatStore.setState({ chats: { t: { ...emptyChat, entries: [1, 2, 3, 4, 5].map(message) } as never } });
  page.mirror.look("a", "a1");
  await settle();
  expect(page.agents()).toEqual({ t: { status: { state: "running" }, activity: { activity: "working", since: 5 }, chat: { said: [{ who: "person", text: "words 3" }, { who: "agent", text: "words 4" }, { who: "person", text: "words 5" }] } } });
  terminalStatusStore.getState().set("t", { state: "exited", code: 1 });
  agentActivityStore.getState().remove("t");
  chatStore.setState({ chats: {} });
  await settle();
  expect(page.agents()).toEqual({ t: { status: { state: "exited", code: 1 } } });
  expect(page.told.filter((told) => told.topic === "agents:a" && "whole" in told)).toHaveLength(1);
});
