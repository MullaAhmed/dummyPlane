// @vitest-environment happy-dom
/**
 * Two browsers and the person at the PC change the same canvases and boards at random, with the canvas's own watchers and
 * the layout rules running, words on their way both ways and links cut and restored. Once all is said, the three show the
 * same, the database holds it, and no node nor card is gone but those somebody deleted by name.
 *
 * `EDITS_SEED` runs one seed again, `EDITS_STEPS` as many steps as wanted:
 * `EDITS_STEPS=5000 EDITS_SEED=7 node node_modules/vitest/vitest.mjs run src/leader/edits/random.test.tsx`
 */
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { afterEach, expect, it, vi } from "vitest";
import { removeNodes } from "@/agents/nodeRemoval";
import { pantheonForNewGroup } from "@/agents/naming";
import { sceneAccess } from "@/agents/sceneAccess";
import { withNewGroup } from "@/agents/selectionGroup";
import { ungrouped } from "@/agents/groups";
import { isWire, withWireBetween } from "@/agents/wires";
import { Canvas } from "@/canvas/Canvas";
import { canvasStore, EMPTY_VIEW } from "@/canvas/canvasStore";
import { createNodeElement, nodeKindOf } from "@/canvas/nodeElement";
import { forgetScene, loadScene } from "@/canvas/sceneCache";
import { forgetReadProjects } from "@/engine/cardsAnywhere";
import { canvasTopic, liveOf, type Said } from "@/follower/doc";
import { createEditor } from "@/follower/edits";
import { PIECE_POINTS, type Drawing, type Edit, type EditArgs, type Edited, type Spot } from "@/follower/editWire";
import { createMirror, createMirrorStore } from "@/follower/mirror";
import { addCard, moveCard, removeCard, updateCard } from "@/kanban/board";
import { flushAll } from "@/lib/flush";
import { addNote } from "@/nodes/note/notes";
import type { KanbanPayload } from "@/nodes/types";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { projectsStore, type Project } from "@/store/projects";
import { workspacesStore } from "@/store/workspaces";
import { createLeader } from "../docs";
import { runEdit } from "./all";
import { createEdits } from "./run";

type Element = ExcalidrawElement;
const fake = vi.hoisted(() => ({ change: (() => undefined) as () => void }));
const state = { elements: [] as Element[], app: {} as Record<string, unknown> };
// Excalidraw as far as the canvas speaks to it: it changes the elements a person drags in place, as the real one does.
vi.mock("@excalidraw/excalidraw", () => ({
  Excalidraw: ({ onChange, excalidrawAPI, initialData }: { onChange: (...args: unknown[]) => void; excalidrawAPI: (api: unknown) => void; initialData: { elements?: Element[]; appState?: object } }) => {
    fake.change = () => onChange(state.elements, state.app, {});
    useEffect(() => {
      state.elements = [...(initialData.elements ?? [])];
      state.app = { scrollX: 0, scrollY: 0, zoom: { value: 1 }, width: 1280, height: 720, offsetLeft: 0, offsetTop: 0, activeTool: { type: "selection" }, selectedElementIds: {}, activeEmbeddable: null, newElement: null, editingFrame: null, ...initialData.appState };
      excalidrawAPI(api);
    }, []);
    useEffect(() => fake.change());
    return null;
  },
  getSceneVersion: (elements: Element[]) => elements.reduce((sum, e) => sum + e.version, 0),
  newElementWith: (element: Element, updates: object) => ({ ...element, ...updates, version: element.version + 1, versionNonce: Math.floor(Math.random() * 2 ** 31) }),
  CaptureUpdateAction: { NEVER: "never", IMMEDIATELY: "immediately" },
}));
const api = {
  getSceneElements: () => state.elements.filter((e) => !e.isDeleted),
  getSceneElementsIncludingDeleted: () => state.elements,
  getAppState: () => state.app,
  getFiles: () => ({}),
  refresh: () => undefined,
  onPointerDown: () => () => undefined,
  setActiveTool: (tool: object) => api.updateScene({ appState: { activeTool: tool } }),
  updateScene: (next: { elements?: readonly Element[]; appState?: object }) => {
    if (next.elements) state.elements = [...next.elements];
    state.app = { ...state.app, ...next.appState };
    fake.change();
  },
};
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const plain = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const CANVASES = ["a1", "a2"] as const;

/** Numbers that come again with their seed (mulberry32). */
function dice(seed: number) {
  let at = seed >>> 0;
  const next = () => {
    at = (at + 0x6d2b79f5) >>> 0;
    let t = at;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
  const upTo = (n: number) => Math.floor(next() * n);
  return {
    next,
    upTo,
    some: (chance: number) => next() < chance,
    one: <T,>(of: readonly T[]): T | undefined => of[upTo(of.length)],
    few: <T,>(of: readonly T[], most: number): T[] => [...of].sort(() => next() - 0.5).slice(0, 1 + upTo(most)),
    by: (most: number) => Math.round((next() * 2 - 1) * most),
  };
}

/** What the app keeps in SQLite, as Rust keeps it: a scene's save drops the rows of the nodes it does not name. */
function database() {
  const scenes = new Map<string, string>();
  const rows = new Map<string, { workspaceId: string; kind: string; payloadJson: string }>();
  return {
    scenes,
    rows,
    answer(cmd: string, raw: unknown): unknown {
      const args = (raw ?? {}) as Record<string, never>;
      if (cmd === "list_workspaces") return [...CANVASES, "code"].map((id, position) => ({ id, projectId: "a", name: id, position, pantheon: null, kind: id === "code" ? "code" : "canvas", folder: null }));
      if (cmd === "load_workspace") return { elementsJson: scenes.get(args.id) ?? "[]", appStateJson: null, files: [], nodes: [...rows].flatMap(([id, row]) => (row.workspaceId === args.id ? [{ id, kind: row.kind, payloadJson: row.payloadJson }] : [])) };
      if (cmd === "save_node") rows.set(args.id, { workspaceId: args.workspaceId, kind: args.kind, payloadJson: args.payloadJson });
      if (cmd === "save_scene") {
        scenes.set(args.workspaceId, args.elementsJson);
        const named = new Set(args.nodeIds as string[]);
        for (const [id, row] of [...rows]) if (row.workspaceId === args.workspaceId && !named.has(id)) rows.delete(id);
      }
      if (cmd === "list_closed_workspaces" || cmd === "agent_nodes") return [];
      return null;
    },
  };
}

const drawing = (id: string, more: Partial<Drawing> = {}): Drawing => ({
  id,
  type: "rectangle",
  x: 0,
  y: 0,
  width: 80,
  height: 60,
  frame: null,
  angle: 0,
  strokeColor: "#1e1e1e",
  backgroundColor: "transparent",
  fillStyle: "solid",
  strokeWidth: 2,
  strokeStyle: "solid",
  roughness: 1,
  opacity: 100,
  roundness: null,
  seed: 1,
  groupIds: [],
  bound: [],
  ...more,
});

let root: Root;

async function run(seed: number, steps: number) {
  const d = dice(seed);
  let made = 0;
  vi.spyOn(Math, "random").mockImplementation(d.next);
  // The seed is in each id: a node closed in one run stays known as closed in the next one of this file.
  const run = (seed % 0x10000).toString(16).padStart(4, "0");
  vi.spyOn(crypto, "randomUUID").mockImplementation(() => `00000000-${run}-4000-8000-${(++made).toString(16).padStart(12, "0")}`);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const db = database();
  mockIPC((cmd, raw) => db.answer(cmd, raw));
  projectsStore.setState({ projects: [{ id: "a", name: "a", path: "C:/a", lastOpenedAt: 0, missing: false } as Project], activeId: "a", view: "project" });
  workspacesStore.setState({ projectId: null, workspaces: [], held: {}, closed: [], activeId: null, lastCanvasId: null });
  await workspacesStore.getState().load("a");

  // ---- what is there first ----
  const agent = (name: string) => ({ title: "", name, agent: "claude", cwd: "C:/a", shell: "default", command: "" });
  const kanban = (): KanbanPayload => {
    let board = { title: "Work", columns: ["todo", "doing", "done"].map((id) => ({ id, title: id, cardIds: [] })), cards: {} } as unknown as KanbanPayload;
    for (let n = 0; n < 4; n++) board = addCard(board, d.one(["todo", "doing"])!, { title: `card ${n}`, notes: "", priority: "none" });
    return board;
  };
  for (const id of CANVASES) {
    const nodes = [0, 1, 2, 3, 4].map((n) => createNodeElement("terminal", { x: n * 900, y: d.by(200) })) as Element[];
    const boards = [createNodeElement("kanban", { x: 0, y: 900 }), createNodeElement("kanban", { x: 900, y: 900 })] as Element[];
    nodes.forEach((e, n) => db.rows.set(e.id, { workspaceId: id, kind: "terminal", payloadJson: JSON.stringify(agent(`${id}-${n}`)) }));
    boards.forEach((e) => db.rows.set(e.id, { workspaceId: id, kind: "kanban", payloadJson: JSON.stringify(kanban()) }));
    db.scenes.set(id, JSON.stringify([...nodes, ...boards]));
    await loadScene(id);
    const scene = sceneAccess(id)!;
    scene.write(withWireBetween(withNewGroup(scene.elements(), scene.elements().slice(0, 2), pantheonForNewGroup(id)).elements, nodes[1].id, nodes[3].id));
    await addNote(nodes[4].id, { text: "first", focus: false });
  }

  const on = async (id: string) => {
    await act(async () => {
      workspacesStore.setState((s) => ({ activeId: id, lastCanvasId: id === "code" ? s.lastCanvasId : id }));
      const canvasId = workspacesStore.getState().lastCanvasId ?? "a1";
      root.render(<Canvas key={canvasId} workspaceId={canvasId} covered={id === "code"} />);
    });
    await act(async () => vi.advanceTimersByTimeAsync(50));
  };
  root = createRoot(document.body.appendChild(document.createElement("div")));
  await on("a1");

  // ---- who may be gone ----
  const liveIds = () => new Set(CANVASES.flatMap((id) => (sceneAccess(id)?.elements() ?? []).filter((e) => !e.isDeleted && nodeKindOf(e)).map((e) => e.id)));
  const cardIds = () => new Set(Object.values(nodesStore.getState().nodes).flatMap((record) => (record.kind === "kanban" ? Object.keys(record.payload.cards) : [])));
  let nodesThere = liveIds();
  let cardsThere = cardIds();
  /** Nothing that was there is gone but `may`; what came since counts from now on. */
  const still = (what: string, may: readonly string[] = [], mayCards: readonly string[] = []) => {
    const now = liveIds();
    const cards = cardIds();
    expect([...nodesThere].filter((id) => !now.has(id) && !may.includes(id)), `nodes lost by ${what}`).toEqual([]);
    expect([...cardsThere].filter((id) => !cards.has(id) && !mayCards.includes(id)), `cards lost by ${what}`).toEqual([]);
    nodesThere = now;
    cardsThere = cards;
  };

  // ---- the window ----
  const done: Record<string, number> = {};
  const count = (what: string) => void (done[what] = (done[what] ?? 0) + 1);
  const toPage = (page: number, body: unknown) => {
    const one = pages.find((each) => each.number === page);
    if (one?.open) one.inbox.push(plain(body));
  };
  const leader = createLeader({ say: (page, said: Said) => toPage(page, said), epoch: "run-1" });
  const edits = createEdits({
    say: (page, edited: Edited) => {
      count(`${edited.state === "refused" ? `refused: ${edited.why}` : edited.state}`);
      toPage(page, edited);
    },
    epoch: "run-1",
    leader,
    isPaired: () => Promise.resolve(true),
    dropped: () => undefined,
    run: async (edit, editing) => {
      still("something before an edit");
      const answer = await runEdit(edit, editing);
      count(edit.edit);
      const named = edit.edit === "noteGone" ? [edit.args.nodeId] : [];
      const cards = edit.edit === "cardGone" ? [edit.args.cardId] : edit.edit === "columnGone" ? edit.args.cardIds : [];
      still(edit.edit, named, cards);
      return answer;
    },
  });
  const deaf = leader.listen();

  // ---- the browsers ----
  let numbers = 0;
  function browser(name: string) {
    const store = createMirrorStore();
    let nodes: Record<string, NodeRecord> = {};
    const hears = new Set<(body: unknown) => void>();
    const arrives = new Set<() => void>();
    const cuts = new Set<() => void>();
    const heard = (set: Set<never>, one: unknown) => ((set as Set<unknown>).add(one), () => void (set as Set<unknown>).delete(one));
    const page = {
      number: ++numbers,
      open: true,
      inbox: [] as unknown[],
      outbox: [] as { frame: "ask" | "edit"; body: unknown }[],
      mine: [] as string[],
      canvas: "a1" as string,
      store,
      nodes: () => nodes,
    };
    const send = (frame: "ask" | "edit", body: unknown) => page.open && page.outbox.push({ frame, body: plain(body) }) > 0;
    const link = {
      ask: (body: unknown) => send("ask", body),
      edit: (id: string, edit: string, args: object) => send("edit", { id, edit: { edit, args } }),
      onDoc: (one: (body: unknown) => void) => heard(hears as never, one),
      onArrival: (one: () => void) => heard(arrives as never, one),
      onCut: (one: () => void) => heard(cuts as never, one),
      onRefusal: () => () => undefined,
    };
    const mirror = createMirror(link as never, { store, setNodes: (next) => (nodes = next), setAgents: () => undefined });
    const editor = createEditor(link as never, mirror);
    mirror.start();
    editor.start();
    mirror.look("a", "a1");
    return Object.assign(page, {
      mirror,
      editor,
      look: (id: string) => mirror.look("a", (page.canvas = id)),
      cut() {
        if (!page.open) return;
        page.open = false;
        // What was on its way is lost, both ways.
        page.inbox = [];
        page.outbox = [];
        leader.left(page.number);
        edits.left(page.number);
        cuts.forEach((one) => one());
      },
      back() {
        if (page.open) return;
        page.open = true;
        page.number = ++numbers;
        arrives.forEach((one) => one());
      },
      hear: () => {
        const body = page.inbox.shift();
        hears.forEach((one) => one(body));
      },
      say: async () => {
        const { frame, body } = page.outbox.shift()!;
        if (frame === "ask") return void leader.heard(page.number, body);
        const { id, edit } = body as { id: string; edit: Edit };
        await edits.heard(page.number, { id: name, name }, id, edit);
      },
    });
  }
  type Page = ReturnType<typeof browser>;
  const pages: Page[] = [browser("one"), browser("two")];

  /** Lets some of what waits through, in its order. */
  async function pump(page: Page, most: number) {
    for (let n = 0; n < most && page.inbox.length + page.outbox.length > 0; n++) {
      if (page.outbox.length > 0 && (page.inbox.length === 0 || d.some(0.5))) await act(async () => page.say());
      else page.hear();
    }
  }
  const pass = (ms: number) => act(async () => vi.advanceTimersByTimeAsync(ms));

  // ---- what a browser does ----
  function browse(page: Page) {
    const { mirror, editor } = page;
    const elements = (page.store.getState().canvases[page.canvas]?.elements ?? []) as Element[];
    const seq = mirror.seq(canvasTopic(page.canvas));
    if (seq === null || elements.length === 0) return;
    const at = { canvasId: page.canvas, run: mirror.run()!, seq };
    const frames = elements.filter((e) => e.type === "frame");
    const movable = elements.filter((e) => !isWire(e));
    const drawings = movable.filter((e) => e.type !== "frame" && !nodeKindOf(e));
    const nodes = page.nodes();
    const boards = Object.entries(nodes).filter(([, one]) => one.kind === "kanban") as [string, NodeRecord & { kind: "kanban" }][];
    const notes = Object.entries(nodes).filter(([, one]) => one.kind === "note") as [string, NodeRecord & { kind: "note" }][];
    const spot = (e: Element, dx: number, dy: number, more: Partial<Spot> = {}): Spot => ({ id: e.id, x: e.x + dx, y: e.y + dy, width: e.width, height: e.height, frame: e.frameId, ...more });
    const make = <Name extends keyof EditArgs>(edit: Name, args: EditArgs[Name], how = {}) => {
      void editor.make(edit, args, how).then((ended) => ended && ["cardGone", "columnGone", "noteGone"].includes(edit) && page.mine.push(ended.id));
    };
    const place = (spots: Spot[]) => {
      const byId = new Map(spots.map((one) => [one.id, one]));
      const local = elements.flatMap((e) => {
        const to = byId.get(e.id);
        return to ? [{ ...e, x: to.x, y: to.y, width: to.width, height: to.height, frameId: to.frame } as Element] : [];
      });
      make("place", { ...at, spots }, { local });
    };
    const board = d.one(boards);
    const roll = d.upTo(20);
    if (roll < 5) {
      const [dx, dy] = [d.by(900), d.by(600)];
      return place(d.few(movable, 3).flatMap((e) => (e.type === "frame" ? [spot(e, dx, dy, { frame: null }), ...elements.filter((child) => child.frameId === e.id && !isWire(child)).map((child) => spot(child, dx, dy))] : [spot(e, dx, dy, d.some(0.2) ? { frame: d.one(frames)?.id ?? null } : d.some(0.2) ? { frame: null } : {})])).filter((one, n, all) => all.findIndex((other) => other.id === one.id) === n));
    }
    if (roll === 5) {
      const e = d.one(movable.filter((one) => nodeKindOf(one) || one.type === "frame"));
      return e && place([spot(e, 0, 0, { width: Math.max(200, e.width + d.by(300)), height: Math.max(150, e.height + d.by(200)) })]);
    }
    if (roll < 8) {
      const was = d.some(0.4) ? d.one(drawings) : undefined;
      const id = was?.id ?? crypto.randomUUID();
      const long = !was && d.some(0.2);
      const points = Array.from({ length: long ? PIECE_POINTS + 50 : 5 }, (_, n) => [n, d.upTo(50)] as const);
      const type = (was?.type as Drawing["type"]) ?? (long ? "freedraw" : d.one(["rectangle", "ellipse", "arrow", "text", "freedraw"] as const)!);
      const lined = type === "arrow" || type === "freedraw" || type === "line";
      const hold = d.one(movable.filter((e) => nodeKindOf(e)));
      const one = drawing(id, {
        type,
        x: was?.x ?? d.by(3000),
        y: was?.y ?? d.by(2000),
        frame: was?.frameId ?? null,
        strokeColor: d.one(["#e03131", "#1971c2"])!,
        ...(lined ? (long ? { pieces: 2 } : { points }) : {}),
        ...(type === "arrow" && hold ? { start: { elementId: hold.id, focus: 0, gap: 4 }, end: null } : {}),
        ...(type === "text" ? { text: `words ${made}` } : {}),
      });
      const parts = long ? [0, 1].map((piece) => ({ drawing: id, piece, points: points.slice(piece * PIECE_POINTS, (piece + 1) * PIECE_POINTS), pressures: [] })) : [];
      return make("draw", { ...at, drawings: [one] }, { parts, local: [{ ...(was ?? { version: 1, versionNonce: 1, isDeleted: false }), ...one, frameId: one.frame } as unknown as Element] });
    }
    // Now and then it names a node: the window has to refuse all of it.
    if (roll === 8) return make("erase", { ...at, ids: d.few(d.some(0.2) ? movable : drawings, 3).map((e) => e.id) });
    if (roll === 9) return make("group", { ...at, ids: d.few(movable.filter((e) => (d.some(0.8) ? nodeKindOf(e) === "terminal" && !e.frameId : e.type !== "frame")), 3).map((e) => e.id) });
    if (roll === 10) {
      const frame = d.one(frames) as (Element & { name: string }) | undefined;
      if (!frame) return;
      return d.some(0.5) ? make("ungroup", { ...at, groupId: frame.id }) : make("nameGroup", { ...at, groupId: frame.id, name: `Group ${made}`, was: frame.name });
    }
    if (roll === 11) {
      const host = d.one(Object.entries(nodes).filter(([, one]) => one.kind === "terminal"));
      return host && make("note", { hostId: host[0], text: `note ${made}` });
    }
    if (roll === 12) {
      const note = d.one(notes);
      if (!note) return;
      return d.some(0.6) ? make("noteText", { nodeId: note[0], text: `text ${made}`, was: note[1].payload.text }) : make("noteGone", { nodeId: note[0], was: note[1].payload.text });
    }
    if (roll === 13) {
      const edit = d.some(0.7) ? page.mine.pop() : undefined;
      return edit && make("undo", { edit });
    }
    if (!board) return;
    const [nodeId, { payload }] = board;
    const card = d.one(Object.values(payload.cards));
    const column = d.one(payload.columns);
    // Two deletes asked for at once: the window refuses the second, a board keeps a column.
    if (!column) return;
    if (roll < 16) return card && make("cardMove", { nodeId, cardId: card.id, columnId: column.id, before: d.some(0.5) ? (d.one(column.cardIds.filter((id) => id !== card.id)) ?? null) : null });
    if (roll === 16) return make("cardAdd", { nodeId, cardId: crypto.randomUUID(), columnId: column.id, words: { title: `new ${made}`, notes: "", priority: "low", due: null } });
    if (roll === 17) return card && make("cardEdit", { nodeId, cardId: card.id, set: { title: `card ${made}` }, was: { title: card.title } });
    if (roll === 18) return card && make("cardGone", { nodeId, cardId: card.id, was: { title: card.title, notes: card.notes } });
    if (d.some(0.4)) return make("columnAdd", { nodeId, columnId: crypto.randomUUID(), title: `column ${made}` });
    if (d.some(0.4)) return make("columnMove", { nodeId, columnId: column.id, before: d.one(payload.columns.filter((one) => one !== column))?.id ?? null });
    if (d.some(0.5)) return make("columnName", { nodeId, columnId: column.id, title: `column ${made}`, was: column.title });
    return make("columnGone", { nodeId, columnId: column.id, cardIds: column.cardIds });
  }

  // ---- what the person at the PC does ----
  let taken: { restore: () => unknown } | null = null;
  async function work() {
    const id = d.one(CANVASES)!;
    const scene = sceneAccess(id)!;
    const live = scene.elements().filter((e) => !e.isDeleted);
    const movable = live.filter((e) => !isWire(e));
    const roll = d.upTo(12);
    if (roll < 4 && scene.shown) {
      // A drag, frame by frame: the elements change in place, and words from the browsers land in the middle of it.
      const picked = d.few(movable, 2);
      const ids = new Set(picked.flatMap((e) => [e.id, ...(e.type === "frame" ? movable.filter((child) => child.frameId === e.id).map((child) => child.id) : [])]));
      const selectedElementIds = Object.fromEntries([...ids].map((one) => [one, true]));
      const [dx, dy] = [d.by(120), d.by(120)];
      for (let n = 0; n < 4; n++) {
        await act(async () => {
          for (const e of state.elements) if (ids.has(e.id) && !e.isDeleted) Object.assign(e, { x: e.x + dx, y: e.y + dy, version: e.version + 1, versionNonce: d.upTo(2 ** 31) });
          api.updateScene({ appState: { selectedElementIds, selectedElementsAreBeingDragged: true } });
        });
        await pass(d.upTo(60));
        if (d.some(0.4)) await pump(d.one(pages)!, 3);
      }
      return act(async () => api.updateScene({ appState: { selectedElementsAreBeingDragged: false } }));
    }
    if (roll < 5) {
      // An agent's write, on the screen or not.
      const e = d.one(movable.filter((one) => one.type !== "frame"));
      return e && act(async () => scene.write(scene.elements().map((one) => (one.id === e.id ? ({ ...one, x: one.x + d.by(500), version: one.version + 1, versionNonce: d.upTo(2 ** 31) } as Element) : one))));
    }
    if (roll === 5) {
      const element = createNodeElement("terminal", { x: d.by(4000), y: d.by(3000) }) as Element;
      return act(async () => {
        await nodesStore.getState().create(element.id, { workspaceId: id, kind: "terminal", payload: agent(`new ${made}`) } as unknown as NodeRecord);
        const now = sceneAccess(id)!;
        now.write([...now.elements(), element]);
      });
    }
    if (roll === 6) {
      still("something before the PC closed a node");
      const nodes = movable.filter((e) => nodeKindOf(e));
      if (taken && d.some(0.5)) {
        const back = taken;
        taken = null;
        return act(async () => void back.restore());
      }
      const e = nodes.length > 6 ? d.one(nodes) : undefined;
      if (!e) return;
      const notes = Object.entries(nodesStore.getState().nodes).flatMap(([one, { kind }]) => (kind === "note" ? [one] : []));
      const cards = nodesStore.getState().nodes[e.id];
      await act(async () => void (taken = removeNodes(id, [e.id])));
      await pass(100);
      // Its quick notes go with an agent; the notes of others stay, which the next line would not see: a browser's edits never take one.
      still("the PC closing a node", [e.id, ...notes], cards?.kind === "kanban" ? Object.keys(cards.payload.cards) : []);
      return;
    }
    if (roll === 7) {
      const frame = d.one(live.filter((e) => e.type === "frame"));
      const members = d.few(movable.filter((e) => nodeKindOf(e) === "terminal" && !e.frameId), 3);
      const next = frame && d.some(0.4) ? ungrouped(scene.elements(), frame.id) : members.length > 1 ? withNewGroup(scene.elements(), members, pantheonForNewGroup(id)).elements : null;
      return next && act(async () => scene.write(next));
    }
    if (roll < 11) {
      const boards = Object.entries(nodesStore.getState().nodes).filter(([one, { kind }]) => kind === "kanban" && !nodesStore.getState().isClosed(one)) as [string, NodeRecord & { kind: "kanban" }][];
      const [nodeId, { payload }] = d.one(boards) ?? [null, { payload: null }];
      const card = payload && d.one(Object.values(payload.cards));
      if (!nodeId || !payload || !card) return;
      const column = d.one(payload.columns)!.id;
      const next = d.some(0.5) ? moveCard(payload, card.id, column, d.upTo(4)) : d.some(0.4) ? updateCard(payload, card.id, { title: `on the PC ${made}` }) : d.some(0.8) ? addCard(payload, column, { title: `PC ${made}`, notes: "", priority: "none" }) : removeCard(payload, card.id);
      return act(async () => {
        nodesStore.getState().update(nodeId, { columns: next.columns, cards: next.cards });
        still("the PC's change to a board", [], [card.id]);
      });
    }
    return on(d.one(["a1", "a2", "code"])!);
  }

  // ---- the run ----
  await pass(1_000);
  still("the start");
  for (let step = 0; step < steps; step++) {
    const page = d.one(pages)!;
    const roll = d.next();
    if (roll < 0.5) {
      browse(page);
      count("asked");
    } else if (roll < 0.72) await work();
    else if (roll < 0.76) d.some(0.5) ? page.cut() : pages.forEach((one) => one.back());
    else if (roll < 0.79) page.look(d.one(CANVASES)!);
    else await pump(page, 6);
    await pass(d.some(0.1) ? 700 : d.upTo(60));
  }

  // ---- all is said ----
  pages.forEach((page) => page.back());
  const quiet = async () => {
    for (let n = 0; n < 12; n++) {
      for (const page of pages) await pump(page, 1_000);
      await pass(700);
    }
  };
  await quiet();
  still("the end");
  expect(pages.map((page) => page.editor.waiting())).toEqual([0, 0]);
  await act(async () => {
    const saved = flushAll();
    await vi.advanceTimersByTimeAsync(5_000);
    await saved;
  });
  const { nodes, isClosed } = nodesStore.getState();
  const standing = Object.fromEntries(Object.entries(nodes).filter(([id]) => !isClosed(id)));
  for (const id of CANVASES) {
    pages.forEach((page) => page.look(id));
    await quiet();
    const elements = plain(liveOf(sceneAccess(id)!.elements()));
    for (const page of pages) expect(plain(page.store.getState().canvases[id].elements), `canvas ${id}`).toEqual(elements);
    expect(JSON.parse(db.scenes.get(id)!), `the saved canvas ${id}`).toEqual(plain(sceneAccess(id)!.elements().filter((e) => !e.isDeleted)));
    // Each node on it has its record, and each record its node.
    const onIt = elements.filter((e) => nodeKindOf(e)).map((e) => e.id).sort();
    expect(Object.keys(standing).filter((one) => standing[one].workspaceId === id).sort()).toEqual(onIt);
    expect([...db.rows].filter(([, row]) => row.workspaceId === id).map(([one]) => one).sort()).toEqual(onIt);
  }
  for (const page of pages) expect(plain(page.nodes())).toEqual(plain(standing));
  for (const [id, row] of db.rows) expect(JSON.parse(row.payloadJson), `the saved node ${id}`).toEqual(plain(standing[id].payload));
  deaf();
  return done;
}

afterEach(async () => {
  await act(async () => root.unmount());
  for (const id of CANVASES) forgetScene(id);
  nodesStore.setState({ nodes: {} });
  canvasStore.setState({ view: EMPTY_VIEW });
  forgetReadProjects();
  clearMocks();
  document.body.replaceChildren();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const asked = Number(process.env.EDITS_SEED ?? 0);
const steps = Number(process.env.EDITS_STEPS ?? 400);
const seeds = asked ? [asked] : [Math.floor(Date.now() % 1_000_000) + 1, 1];

it.each(seeds)("ends the same for two browsers, the window and the database, with nothing lost (seed %i)", { timeout: 600_000 }, async (seed) => {
  vi.useFakeTimers();
  process.stdout.write(`edits at random: seed ${seed}, ${steps} steps\n`);
  try {
    const done = await run(seed, steps);
    if (process.env.EDITS_STEPS) process.stdout.write(`${JSON.stringify(done)}\n`);
  } catch (error) {
    throw new Error(`with EDITS_SEED=${seed} EDITS_STEPS=${steps}: ${(error as Error).message}`, { cause: error });
  }
});
