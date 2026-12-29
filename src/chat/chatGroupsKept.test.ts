// @vitest-environment happy-dom
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { canvasAgentsStore } from "@/agents/canvasAgents";
import { canvasStore } from "@/canvas/canvasStore";
import { framesFromScene } from "@/canvas/groups";
import { forgetScene, rememberScene } from "@/canvas/sceneCache";
import { liveNodeIds } from "@/canvas/sceneSync";
import type { ChatGroup } from "@/engine/manage/chat";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { installChatGroups } from "./chatGroups";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" } }));

/** The engine as far as a chat's group goes: its list, what it is asked, and whether it can be reached and takes it. */
const engine = vi.hoisted(() => ({
  groups: {} as Record<string, { id: string; name: string } | null>,
  asked: [] as [thread: string, group: string | null][],
  refuses: null as string | null,
  silent: false,
  connection: {} as object | null,
  heard: new Set<() => void>(),
  linked: new Set<() => void>(),
}));
const news = () => [...engine.heard].forEach((hear) => hear());
const link = (connection: object | null) => {
  engine.connection = connection;
  for (const hear of [...engine.linked]) hear();
};
vi.mock("@/engine/manage/live", () => ({
  chatChanges: {
    view: () => Object.fromEntries(Object.entries(engine.groups).map(([id, group]) => [id, { id, group }])),
    subscribe: (hear: () => void) => (engine.heard.add(hear), () => void engine.heard.delete(hear)),
    change: async ([id]: string[], { group }: { group: ChatGroup | null }) => {
      engine.asked.push([id!, group?.id ?? null]);
      await Promise.resolve();
      const refused = engine.connection === null ? "out of reach" : engine.refuses;
      if (!refused && !engine.silent) engine.groups[id!] = group;
      news();
      return { done: refused ? [] : [id], refused: refused ? [{ id, words: refused }] : [], undo: null };
    },
  },
}));
vi.mock("@/engine/roster", () => ({ shellStore: { getState: () => ({ shell: { records: Object.fromEntries(Object.entries(engine.groups).map(([id, group]) => [id, { id, group }])) } }) } }));
vi.mock("@/engine/link", () => ({
  engineLink: {
    get connection() {
      return engine.connection;
    },
    onChange: (hear: () => void) => (engine.linked.add(hear), () => void engine.linked.delete(hear)),
  },
}));
const stored = vi.hoisted(() => ({ scenes: {} as Record<string, unknown[]>, read: [] as string[], fails: false }));
vi.mock("@/ipc/db", async (original) => ({
  ...(await original<object>()),
  loadWorkspace: (id: string) => {
    stored.read.push(id);
    return stored.fails ? Promise.reject(new Error("busy")) : Promise.resolve({ elementsJson: JSON.stringify(stored.scenes[id] ?? []), nodes: [], files: [] });
  },
}));

const OURS = { id: "dp-g1", name: "Batman" };
const group = (id: string, name = "Batman") => ({ id, type: "frame", name, x: 0, y: 0, width: 9, height: 9, isDeleted: false, customData: { dummyplane: { kind: "group", role: "backend", pantheon: "marvel", folded: false } } });
const card = (id: string, frameId: string | null) => ({ id, type: "embeddable", x: 0, y: 0, width: 5, height: 5, isDeleted: false, frameId, customData: { kind: "terminal" } });
const record = (workspaceId: string, threadId: string, more: object = {}) => ({ workspaceId, kind: "terminal", payload: { agent: "claude", name: threadId, cwd: "D:/p", engine: { threadId, model: "m", launched: true }, ...more } }) as unknown as NodeRecord;

/** Canvas `id` holds these elements, as an edit leaves it: on screen or not. */
const scene = (id: string, ...elements: object[]) => {
  rememberScene(id, elements as unknown as ExcalidrawElement[], {} as never, {}, []);
  if (shown === id) show(id, elements);
};
let shown: string | null = null;
const show = (id: string | null, elements: object[] = []) => {
  shown = id;
  const all = elements as unknown as ExcalidrawElement[];
  canvasStore.setState({ api: id ? ({} as never) : null, frames: framesFromScene(all), nodeIds: liveNodeIds(all) });
};
const settle = (ms = 1000) => vi.advanceTimersByTimeAsync(ms);

let stop = () => {};
const start = () => void (stop = installChatGroups());

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockImplementation(() => {});
  Object.assign(engine, { groups: { t1: OURS }, asked: [], refuses: null, silent: false, connection: {} });
  Object.assign(stored, { scenes: {}, read: [], fails: false });
  nodesStore.setState({ nodes: { n1: record("w1", "t1") } });
  canvasAgentsStore.setState({ byProject: {} });
});
afterEach(() => {
  stop();
  for (const id of ["w1", "w2"]) forgetScene(id);
  show(null);
  vi.useRealTimers();
  vi.restoreAllMocks();
});

it("lets a chat out of its group while other chats keep the engine's list busy", async () => {
  show("w1");
  scene("w1", group("g1"), card("n1", "g1"));
  start();
  await settle();
  scene("w1", group("g1"), card("n1", null));
  for (let i = 0; i < 20; i++) {
    await vi.advanceTimersByTimeAsync(100);
    news();
  }
  expect(engine.groups.t1).toBeNull();
});

it("follows a canvas that is not on screen", async () => {
  show(null);
  scene("w1", group("g1"), card("n1", "g1"));
  start();
  await settle();
  scene("w1", group("g1"), card("n1", null));
  await settle();
  expect(engine.groups.t1).toBeNull();
});

it("follows a canvas left before it settled", async () => {
  show("w1");
  scene("w1", group("g1"), card("n1", "g1"));
  start();
  await settle();
  scene("w1", card("n1", null));
  await vi.advanceTimersByTimeAsync(50);
  show("w2");
  scene("w2");
  await settle();
  expect(engine.groups.t1).toBeNull();
});

it("follows a card to another canvas, and says nothing while it is on neither", async () => {
  show("w1");
  scene("w1", group("g1"), card("n1", "g1"));
  scene("w2", group("g2", "Review"));
  start();
  await settle();
  scene("w1", group("g1"));
  await settle();
  expect(engine.asked).toEqual([]);
  nodesStore.setState({ nodes: { n1: record("w2", "t1") } });
  scene("w2", group("g2", "Review"), card("n1", "g2"));
  await settle();
  expect(engine.groups.t1).toEqual({ id: "dp-g2", name: "Review" });
});

it("sends again what was lost with the connection, once it is back", async () => {
  show("w1");
  scene("w1", card("n1", null));
  engine.connection = null;
  start();
  await settle();
  expect(engine.groups.t1).toEqual(OURS);
  link({});
  await settle();
  expect(engine.groups.t1).toBeNull();
});

it("asks an engine that refuses once, however much news comes, and once more on a new connection", async () => {
  show("w1");
  scene("w1", card("n1", null));
  engine.refuses = "no";
  start();
  for (let i = 0; i < 20; i++) {
    await settle(500);
    news();
  }
  expect(engine.asked).toHaveLength(1);
  link({});
  await settle();
  news();
  await settle();
  expect(engine.asked).toHaveLength(2);
});

it("does not go on asking an engine that takes it and never shows it", async () => {
  show("w1");
  scene("w1", card("n1", null));
  engine.silent = true;
  start();
  for (let i = 0; i < 20; i++) {
    await settle(500);
    news();
  }
  expect(engine.asked).toHaveLength(1);
});

it("lets it out a second time when something else put it back in the engine", async () => {
  show("w1");
  scene("w1", card("n1", null));
  start();
  await settle();
  expect(engine.groups.t1).toBeNull();
  news();
  await settle();
  engine.groups.t1 = OURS;
  news();
  await settle();
  expect(engine.groups.t1).toBeNull();
});

it("puts right after a restart what is stale on a canvas nobody opened, without holding that canvas", async () => {
  nodesStore.setState({ nodes: {} });
  canvasAgentsStore.setState({ byProject: { p: { n1: record("w1", "t1"), n2: record("w1", "t2") } } });
  engine.groups.t2 = null;
  stored.scenes.w1 = [group("g1"), card("n1", null), card("n2", "g1")];
  start();
  await settle();
  expect(engine.groups).toEqual({ t1: null, t2: OURS });
  news();
  await settle();
  expect(stored.read).toEqual(["w1"]);
  expect(nodesStore.getState().nodes).toEqual({});
});

it("reads a canvas afresh once it was opened, changed and closed again", async () => {
  stored.scenes.w1 = [group("g1"), card("n1", "g1")];
  start();
  await settle();
  scene("w1", group("g1"), card("n1", null));
  await settle();
  expect(engine.groups.t1).toBeNull();
  stored.scenes.w1 = [group("g1"), card("n1", null)];
  forgetScene("w1");
  news();
  await settle();
  expect(engine.asked).toEqual([["t1", null]]);
  expect(stored.read).toEqual(["w1", "w1"]);
});

it("moves no chat of a canvas that cannot be read, and tries it a few times only", async () => {
  nodesStore.setState({ nodes: {} });
  canvasAgentsStore.setState({ byProject: { p: { n1: record("w1", "t1") } } });
  stored.fails = true;
  start();
  for (let i = 0; i < 10; i++) {
    await settle();
    news();
  }
  expect(engine.asked).toEqual([]);
  expect(stored.read).toHaveLength(3);
});

it("lets out a chat in terminal view too, and a Decider standing in the frame, as the canvas counts them", async () => {
  show("w1");
  engine.groups.t2 = OURS;
  nodesStore.setState({ nodes: { n1: record("w1", "t1", { engine: undefined, chatAside: { threadId: "t1" } }), n2: record("w1", "t2", { decider: true }) } });
  scene("w1", group("g1"), card("n1", null), card("n2", "g1"));
  start();
  await settle();
  expect(engine.groups).toEqual({ t1: null, t2: null });
});

it("leaves alone a group the person made, a closed card's chat and one with no card", async () => {
  show("w1");
  engine.groups = { t1: { id: "mine", name: "Mine" }, t2: OURS, t3: OURS };
  nodesStore.setState({ nodes: { n1: record("w1", "t1"), n2: record("w1", "t2") } });
  scene("w1", card("n1", null), { ...card("n2", null), isDeleted: true });
  start();
  await settle();
  expect(engine.asked).toEqual([]);
});
