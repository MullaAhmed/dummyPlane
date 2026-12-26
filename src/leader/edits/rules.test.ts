// @vitest-environment happy-dom
/** What the window takes of a browser, one rule at a time; `random.test.tsx` has them all at once. */
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sceneAccess } from "@/agents/sceneAccess";
import { canvasStore } from "@/canvas/canvasStore";
import { createGroupFrame } from "@/canvas/groups";
import { createNodeElement } from "@/canvas/nodeElement";
import { forgetScene, rememberScene } from "@/canvas/sceneCache";
import { forgetReadProjects } from "@/engine/cardsAnywhere";
import { canvasTopic, nodesTopic, withCanvasChange, type Said, type Told } from "@/follower/doc";
import type { Drawing, Edit, EditArgs, Edited, EditName, Spot } from "@/follower/editWire";
import { nodesStore, type NodeRecord } from "@/store/nodes";
import { projectsStore, type Project } from "@/store/projects";
import { workspacesStore } from "@/store/workspaces";
import { createLeader, EVERY_MS } from "../docs";
import { askClosed } from "@/nodes/terminal/askRoom";
import { MAX_NOTE_TEXT, type AskRoom } from "@/nodes/types";
import { runEdit } from "./all";
import { BOARD_MOST } from "./board";
import { editMessages as t } from "./messages";
import { createEdits, type Done } from "./run";
import { actMessages } from "../acts/messages";
import { onRecord, type Recorded } from "@/notifications/capture";
import { undoChange } from "@/agents/agentChanges";
import { resetWaiting, RESTS_MS, WAITS_MOST_MS } from "./tell";

vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { IMMEDIATELY: "immediately", NEVER: "never" },
  newElementWith: (element: { version: number }, change: object) => ({ ...element, ...change, version: element.version + 1 }),
}));

let commands: { cmd: string; args: Record<string, unknown> }[] = [];
let ids: Record<"agent" | "other" | "board" | "note", string>;
let world: ReturnType<typeof open>;

function open() {
  const answers: { page: number; edited: Edited }[] = [];
  const said: { page: number; told: Told }[] = [];
  const leader = createLeader({ say: (page, one: Said) => "piece" in one || said.push({ page, told: one }), epoch: "run" });
  const edits = createEdits({ say: (page, edited) => answers.push({ page, edited }), epoch: "run", leader, run: runEdit, isPaired: () => Promise.resolve(true), dropped: () => undefined });
  const off = leader.listen();
  let count = 0;
  return {
    answers,
    said,
    edits,
    off,
    look: (page: number) => leader.heard(page, { ask: "sync", epoch: null, topics: { [canvasTopic("w")]: null, [nodesTopic("a")]: null } }),
    seq: () => Math.max(...said.flatMap(({ told }) => (told.topic === canvasTopic("w") && "seq" in told ? [told.seq] : []))),
    /** Makes an edit from page `page` of browser `browser`; answers what its page is told of it. */
    async make<Name extends EditName>(edit: Name, args: EditArgs[Name], { page = 1, browser, id = `edit ${++count}` }: { page?: number; browser?: string; id?: string } = {}): Promise<Edited | undefined> {
      const before = answers.length;
      const name = browser ?? `browser ${page}`;
      await edits.heard(page, { id: name, name }, id, { edit, args } as Edit);
      return answers.slice(before).find(({ edited }) => edited.edited === id)?.edited;
    },
  };
}

const elements = () => sceneAccess("w")!.elements();
const element = (id: string) => elements().find((e) => e.id === id)!;
const at = (seq = world.seq()) => ({ canvasId: "w", run: "run", seq });
const spot = (id: string, more: Partial<Spot> = {}): Spot => {
  const { x, y, width, height, frameId } = element(id);
  return { id, x, y, width, height, frame: frameId, ...more };
};
const shape = (id: string, more: Partial<Drawing> = {}): Drawing => ({ id, type: "rectangle", x: 0, y: 2000, width: 50, height: 50, frame: null, angle: 0, strokeColor: "#000000", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 1, strokeStyle: "solid", roughness: 0, opacity: 100, roundness: null, seed: 1, groupIds: [], bound: [], ...more });
const board = () => (nodesStore.getState().nodes[ids.board] as NodeRecord & { kind: "kanban" }).payload;
const refused = (why: string) => expect.objectContaining({ state: "refused", why });
const done = expect.objectContaining({ state: "done" });

beforeEach(async () => {
  vi.useFakeTimers();
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
  commands = [];
  mockIPC((cmd, raw) => {
    commands.push({ cmd, args: (raw ?? {}) as Record<string, unknown> });
    if (cmd === "list_workspaces") return [{ id: "w", projectId: "a", name: "w", position: 0, pantheon: null, kind: "canvas", folder: null }];
    if (cmd === "list_closed_workspaces" || cmd === "agent_nodes") return [];
    return null;
  });
  forgetReadProjects();
  projectsStore.setState({ projects: [{ id: "a", name: "a", path: "C:/a", lastOpenedAt: 0, missing: false } as Project], activeId: "a", view: "project" });
  workspacesStore.setState({ projectId: null, workspaces: [], held: {}, closed: [], activeId: null, lastCanvasId: null });
  await workspacesStore.getState().load("a");
  const made = { agent: createNodeElement("terminal", { x: 0, y: 0 }), other: createNodeElement("terminal", { x: 2000, y: 0 }), board: createNodeElement("kanban", { x: 4000, y: 0 }), note: createNodeElement("note", { x: 6000, y: 0 }) };
  ids = { agent: made.agent.id, other: made.other.id, board: made.board.id, note: made.note.id };
  const agent = { title: "", name: "Zeus", agent: "claude", cwd: "C:/a", shell: "default", command: "" };
  const payload = { title: "Work", columns: [{ id: "todo", title: "To do", cardIds: ["k1", "k2"] }, { id: "done", title: "Done", cardIds: [] }], cards: { k1: { id: "k1", title: "One", notes: "", priority: "none" }, k2: { id: "k2", title: "Two", notes: "", priority: "none" } } };
  const line = { ...made.agent, id: "line", type: "rectangle", x: 0, y: 1500, width: 50, height: 50, link: null, customData: undefined };
  rememberScene("w", [...Object.values(made), line] as unknown as ExcalidrawElement[], {} as never, {}, []);
  nodesStore.setState({
    nodes: { [ids.agent]: { workspaceId: "w", kind: "terminal", payload: agent }, [ids.other]: { workspaceId: "w", kind: "terminal", payload: agent }, [ids.board]: { workspaceId: "w", kind: "kanban", payload }, [ids.note]: { workspaceId: "w", kind: "note", payload: { text: "mine" } } } as unknown as Record<string, NodeRecord>,
  });
  world = open();
  await world.look(1);
  await world.look(2);
});
afterEach(() => {
  resetWaiting();
  world.off();
  canvasStore.setState({ api: null });
  forgetScene("w");
  nodesStore.setState({ nodes: {} });
  clearMocks();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("a node is never deleted from a browser", () => {
  const all = () => elements().filter((e) => !e.isDeleted).map((e) => e.id);
  it("by an erase that names one, which takes nothing at all", async () => {
    const before = all();
    for (const id of [ids.agent, ids.board, ids.note]) expect(await world.make("erase", { ...at(), ids: ["line", id] })).toEqual(refused(t.notYours));
    expect(all()).toEqual(before);
    expect(await world.make("erase", { ...at(), ids: ["line"] })).toEqual(done);
    expect(all()).toEqual(before.filter((id) => id !== "line"));
  });
  it("by a drawing that takes its id, nor by a note's delete that names another", async () => {
    expect(await world.make("draw", { ...at(), drawings: [shape(ids.agent)] })).toEqual(refused(t.notYours));
    expect(await world.make("noteGone", { nodeId: ids.agent, was: "" })).toEqual(refused(t.gone));
    expect(await world.make("noteGone", { nodeId: ids.board, was: "" })).toEqual(refused(t.gone));
    // Nor a note whose words are others by now.
    expect(await world.make("noteGone", { nodeId: ids.note, was: "older words" })).toEqual(refused(t.differs));
    expect(all()).toHaveLength(5);
  });
  it("by any edit made before it came: what a browser did not know of stays", async () => {
    const seq = world.seq();
    const late = createNodeElement("terminal", { x: 0, y: 5000 });
    await nodesStore.getState().create(late.id, { workspaceId: "w", kind: "terminal", payload: { name: "Late" } } as unknown as NodeRecord);
    sceneAccess("w")!.write([...elements(), late]);
    expect(await world.make("place", { ...at(seq), spots: [spot(ids.agent, { x: 9000 })] })).toEqual(done);
    expect(await world.make("draw", { ...at(seq), drawings: [shape("new")] })).toEqual(done);
    expect(await world.make("erase", { ...at(seq), ids: ["line"] })).toEqual(done);
    expect(all()).toContain(late.id);
    await vi.advanceTimersByTimeAsync(2_000);
    const saves = commands.filter(({ cmd }) => cmd === "save_scene");
    expect(saves.length).toBeGreaterThan(0);
    for (const { args } of saves) expect(args.nodeIds).toEqual(expect.arrayContaining([late.id, ...Object.values(ids)]));
  });
});

describe("two who change the same", () => {
  it("the first is taken, the second refused whole; other elements, and another part of the same one, are not in the way", async () => {
    const seq = world.seq();
    expect(await world.make("place", { ...at(seq), spots: [spot("line", { x: 100 })] }, { page: 1 })).toEqual(done);
    expect(await world.make("place", { ...at(seq), spots: [spot("line", { x: 900 }), spot(ids.agent, { x: 7777 })] }, { page: 2 })).toEqual(refused(t.differs));
    expect([element("line").x, element(ids.agent).x]).toEqual([100, -360]);
    expect(await world.make("place", { ...at(seq), spots: [spot(ids.other, { x: 3000 })] }, { page: 2 })).toEqual(done);
    // The same page goes on from its own change.
    expect(await world.make("place", { ...at(seq), spots: [spot("line", { x: 200 })] }, { page: 1 })).toEqual(done);
    expect(element("line").x).toBe(200);
  });
  it("one the person at the PC drags is not pulled from under their hand", async () => {
    const seq = world.seq();
    Object.assign(element("line"), { x: 40, version: 9 });
    expect(await world.make("place", { ...at(seq), spots: [spot("line", { x: 900 })] })).toEqual(refused(t.differs));
    expect(element("line").x).toBe(40);
  });
  it("cards are merged by card, and a card by its words", async () => {
    expect(await world.make("cardEdit", { nodeId: ids.board, cardId: "k1", set: { title: "Uno" }, was: { title: "One" } }, { page: 1 })).toEqual(done);
    expect(await world.make("cardEdit", { nodeId: ids.board, cardId: "k1", set: { notes: "n" }, was: { notes: "" } }, { page: 2 })).toEqual(done);
    expect(await world.make("cardEdit", { nodeId: ids.board, cardId: "k1", set: { title: "Eins" }, was: { title: "One" } }, { page: 2 })).toEqual(refused(t.differs));
    expect(await world.make("cardMove", { nodeId: ids.board, cardId: "k2", columnId: "done", before: null }, { page: 2 })).toEqual(done);
    expect(board().cards.k1).toMatchObject({ title: "Uno", notes: "n" });
    expect(board().columns.map((one) => one.cardIds)).toEqual([["k1"], ["k2"]]);
  });
  it("a column goes only with the cards its person saw, and a board keeps one", async () => {
    const gone = (cardIds: string[], columnId = "todo") => world.make("columnGone", { nodeId: ids.board, columnId, cardIds });
    expect(await gone(["k1"])).toEqual(refused(t.columnFuller));
    expect(await gone(["k1", "k2"])).toEqual(done);
    expect(await gone([], "done")).toEqual(refused(t.lastColumn));
  });
});

describe("a chat card grown for a question", () => {
  const boxOf = ({ x, y, width, height }: Spot | ExcalidrawElement) => ({ x, y, width, height });
  const roomOf = () => (nodesStore.getState().nodes[ids.agent] as { payload: { askRoom?: AskRoom } }).payload.askRoom;
  /** The card as the browser of page 1 has it. */
  const seen = (id = ids.agent) => {
    let canvas: ExcalidrawElement[] = [];
    for (const { page, told } of world.said) {
      if (page !== 1 || told.topic !== canvasTopic("w")) continue;
      if ("whole" in told) canvas = told.whole as ExcalidrawElement[];
      else if ("changes" in told) for (const one of told.changes) if ("canvas" in one) canvas = withCanvasChange(canvas, one.canvas);
    }
    return canvas.find((e) => e.id === id)!;
  };
  const own = { x: 0, y: 0, width: 0, height: 0 };
  /** Grown up and down, as near the foot of the window. */
  const grow = async () => {
    Object.assign(own, boxOf(element(ids.agent)));
    const to = { ...own, y: own.y - 100, height: own.height + 300 };
    nodesStore.getState().update(ids.agent, { askRoom: { from: { ...own }, to, moved: [] } });
    sceneAccess("w")!.write(elements().map((e) => (e.id === ids.agent ? { ...e, ...to, version: e.version + 1 } : e)));
    await vi.advanceTimersByTimeAsync(EVERY_MS * 2);
  };
  const closed = () => askClosed(elements(), ids.agent, roomOf()!);
  const spotSeen = (more: Partial<Spot> = {}): Spot => ({ id: ids.agent, ...boxOf(seen()), frame: null, ...more });

  it("has its own size in a browser", async () => {
    await grow();
    expect(element(ids.agent).height).toBe(own.height + 300);
    expect(boxOf(seen())).toEqual(own);
  });
  it("moved from there stays grown on the PC, and closes where it was put, at its own size", async () => {
    const seq = world.seq();
    await grow();
    // What the PC grew is no change of the card: the hand that had it already is not refused.
    expect(await world.make("place", { ...at(seq), spots: [spotSeen({ x: 700, y: 900 })] })).toEqual(done);
    expect(boxOf(element(ids.agent))).toEqual({ ...own, x: 700, y: 800, height: own.height + 300 });
    expect(boxOf(seen())).toEqual({ ...own, x: 700, y: 900 });
    expect(boxOf(closed().find((e) => e.id === ids.agent)!)).toEqual({ ...own, x: 700, y: 900 });
  });
  it("resized from there goes back to that size, and never to its growth", async () => {
    await grow();
    expect(await world.make("place", { ...at(), spots: [spotSeen({ width: own.width + 80 })] })).toEqual(done);
    expect(boxOf(element(ids.agent))).toMatchObject({ width: own.width + 80, height: own.height + 300 });
    expect(boxOf(closed().find((e) => e.id === ids.agent)!)).toEqual({ ...own, width: own.width + 80 });
    // As tall as it had grown, or more: that is its size.
    expect(await world.make("place", { ...at(), spots: [spotSeen({ height: own.height + 400 })] })).toEqual(done);
    expect(roomOf()).toBeUndefined();
    expect(element(ids.agent).height).toBe(own.height + 400);
  });
  it("left alone by a change of another is not touched", async () => {
    await grow();
    const [card, room] = [element(ids.agent), roomOf()];
    expect(await world.make("place", { ...at(), spots: [spot("line", { x: 300 })] })).toEqual(done);
    expect(element(ids.agent)).toBe(card);
    expect(roomOf()).toBe(room);
  });
  it("grouped from there leaves its group the room of its own size once it closes", async () => {
    const group = async () => {
      const answer = await world.make("group", { ...at(), ids: [ids.agent, ids.other] });
      expect(answer).toEqual(done);
      return (answer as { made: string }).made;
    };
    const stood = new Map(elements().map((e) => [e.id, boxOf(e)]));
    const plain = await group();
    const wanted = boxOf(element(plain));
    expect(await world.make("ungroup", { ...at(), groupId: plain })).toEqual(done);
    sceneAccess("w")!.write(elements().map((e) => (e.id === ids.agent || e.id === ids.other ? { ...e, ...stood.get(e.id)!, version: e.version + 1 } : e)));
    await grow();
    const frame = await group();
    expect(element(frame).height).toBeGreaterThan(wanted.height);
    const after = closed();
    expect(boxOf(after.find((e) => e.id === frame)!)).toEqual(wanted);
    expect(after.find((e) => e.id === ids.agent)!.height).toBe(own.height);
  });
});

it("an edit sent again is made once, and its page is told again", async () => {
  const args = { hostId: ids.agent, text: "once" };
  const first = await world.make("note", args, { id: "same", browser: "phone" });
  const again = await world.make("note", args, { id: "same", page: 5, browser: "phone" });
  expect(first).toMatchObject({ state: "done", made: expect.any(String) });
  expect(again).toEqual(first);
  expect(Object.values(nodesStore.getState().nodes).filter((one) => one.kind === "note")).toHaveLength(2);
});

it("a change made before dummyPlane started again is refused", async () => {
  expect(await world.make("place", { ...at(), run: "older", spots: [spot("line", { x: 1 })] })).toEqual(refused(t.restarted));
});

it("each takes back their own deletes alone", async () => {
  await world.make("cardGone", { nodeId: ids.board, cardId: "k1", was: { title: "One", notes: "" } }, { page: 1, id: "gone" });
  expect(await world.make("undo", { edit: "gone" }, { page: 2 })).toEqual(refused(t.notUndone));
  expect(board().cards.k1).toBeUndefined();
  expect(await world.make("undo", { edit: "gone" }, { page: 1 })).toEqual(done);
  expect(board().cards.k1.title).toBe("One");
  expect(await world.make("undo", { edit: "gone" }, { page: 1 })).toEqual(refused(t.notUndone));
});

it("on the canvas on screen, a browser's change is no step of the undo history of the person there", async () => {
  const updateScene = vi.fn();
  const shown = elements();
  workspacesStore.setState({ activeId: "w" });
  canvasStore.setState({ api: { getSceneElementsIncludingDeleted: () => shown, getAppState: () => ({}), updateScene } as never });
  expect(await world.make("place", { ...at(), spots: [spot("line", { x: 5 })] })).toEqual(done);
  expect(updateScene.mock.calls.map(([scene]) => (scene as { captureUpdate: string }).captureUpdate)).toEqual(["never"]);
});

describe("a long drawing", () => {
  const points = (piece: number) => ({ drawing: "long", piece, points: [[piece, 0], [piece, 1]] as [number, number][], pressures: [] });
  const stroke = (pieces: number) => ({ ...at(), drawings: [shape("long", { type: "freedraw", pieces })] });
  it("is whole or not there", async () => {
    await world.make("points", points(0), { id: "s" });
    await world.make("points", points(1), { id: "s" });
    expect(await world.make("draw", stroke(2), { id: "s" })).toEqual(done);
    expect((element("long") as unknown as { points: number[][] }).points).toEqual([[0, 0], [0, 1], [1, 0], [1, 1]]);
    // One piece short; and one whose page was cut meanwhile.
    await world.make("points", points(0), { id: "s2" });
    expect(await world.make("draw", stroke(2), { id: "s2" })).toEqual(refused(t.tooLong));
    await world.make("points", points(0), { id: "s3" });
    world.edits.left(1);
    expect(await world.make("draw", stroke(1), { id: "s3" })).toEqual(refused(t.tooLong));
  });
});

it("an issue is made in the repository of the board alone", async () => {
  expect(await world.make("cardIssue", { nodeId: ids.board, cardId: "k1" })).toEqual(refused(t.noRepo));
  expect(commands.filter(({ cmd }) => cmd.startsWith("github_"))).toEqual([]);
});

it("the board's own repository is where an issue is made, whatever the browser", async () => {
  nodesStore.getState().update(ids.board, { github: { repo: "example/project" } } as never);
  await world.make("cardIssue", { nodeId: ids.board, cardId: "k1" });
  const made = commands.filter(({ args }) => args.title === "One");
  expect(made.map(({ args }) => args.repo)).toEqual(["example/project"]);
});

it("a running mission keeps its columns, and its cards move", async () => {
  const fleet = { workspaceId: "w", kind: "fleet", payload: { name: "F", mission: { board: ids.board, state: "en_cours", members: [], tasks: [] } } } as unknown as NodeRecord;
  nodesStore.setState((s) => ({ nodes: { ...s.nodes, fleet } }));
  const nodeId = ids.board;
  expect(await world.make("columnGone", { nodeId, columnId: "done", cardIds: [] })).toEqual(refused(t.mission));
  expect(await world.make("columnMove", { nodeId, columnId: "done", before: "todo" })).toEqual(refused(t.mission));
  expect(await world.make("cardMove", { nodeId, cardId: "k1", columnId: "done", before: null })).toEqual(done);
  expect(board().columns.map(({ id }) => id)).toEqual(["todo", "done"]);
});

it("its page is told of the change before it is told that it was made", async () => {
  const seen = world.said.length;
  await world.make("cardMove", { nodeId: ids.board, cardId: "k1", columnId: "done", before: null });
  expect(world.said.slice(seen).map(({ page, told }) => [page, told.topic])).toEqual([[1, nodesTopic("a")], [2, nodesTopic("a")]]);
  await vi.advanceTimersByTimeAsync(EVERY_MS * 2);
  expect(world.said.slice(seen)).toHaveLength(2);
});

describe("a browser removed while its changes wait", () => {
  const LAPTOP = { id: "b1", name: "Laptop" };
  const edit = { edit: "note", args: { hostId: "h", text: "x" } } as Edit;

  it("has the one under way made and none behind it, and the PC says so once", async () => {
    let paired = true;
    let finish = (_: Done) => undefined as void;
    const run = vi.fn(() => new Promise<Done>((resolve) => (finish = resolve)));
    const isPaired = vi.fn(async () => paired);
    const dropped = vi.fn();
    const answers: Edited[] = [];
    const edits = createEdits({ say: (_, edited) => answers.push(edited), epoch: "run", leader: { unchanged: () => true, tellNow: () => undefined }, run, isPaired, dropped });

    const all = ["one", "two", "three"].map((id) => edits.heard(1, LAPTOP, id, edit));
    await vi.waitFor(() => expect(run).toHaveBeenCalledOnce());
    paired = false;
    finish({ topic: null });
    await Promise.all(all);

    expect(run).toHaveBeenCalledOnce();
    expect(answers.map(({ edited, state }) => [edited, state])).toEqual([["one", "done"], ["two", "refused"], ["three", "refused"]]);
    expect(answers[1]).toMatchObject({ why: actMessages.removed });
    expect(dropped).toHaveBeenCalledExactlyOnceWith(LAPTOP);
  });

  it("is asked about for a change that waited alone, which is made while it is paired", async () => {
    const isPaired = vi.fn(() => Promise.resolve(true));
    const dropped = vi.fn();
    const run = vi.fn(async (): Promise<Done> => ({ topic: null }));
    const edits = createEdits({ say: () => undefined, epoch: "run", leader: { unchanged: () => true, tellNow: () => undefined }, run, isPaired, dropped });

    await edits.heard(1, LAPTOP, "one", edit);
    await edits.heard(1, LAPTOP, "two", edit);
    expect(isPaired).not.toHaveBeenCalled();
    await Promise.all([edits.heard(1, LAPTOP, "three", edit), edits.heard(1, LAPTOP, "four", edit)]);
    expect(isPaired).toHaveBeenCalledExactlyOnceWith("b1");
    expect(run).toHaveBeenCalledTimes(4);
    expect(dropped).not.toHaveBeenCalled();
  });
});

describe("what a browser writes over is said at the PC, with an Undo", () => {
  let told: Recorded[] = [];
  let off = () => undefined as void;
  beforeEach(() => {
    off = onRecord((one) => told.push(one));
    // What the tests before had it say.
    told = [];
  });
  afterEach(() => off());
  const rest = () => vi.advanceTimersByTimeAsync(RESTS_MS);
  const said = () => told.map(({ title, description }) => `${title}: ${description}`);
  const card = (title: string, was: string) => ({ nodeId: ids.board, cardId: "k1", set: { title }, was: { title: was } });

  it("a card's words: quick edits are one notice, which goes back to before the first", async () => {
    await world.make("cardEdit", card("Two words", "One"));
    await world.make("cardEdit", card("Three words now", "Two words"));
    expect(told).toEqual([]);
    await rest();
    expect(said()).toEqual([`One: browser 1 · ${t.told.cardText}`]);
    expect(await undoChange(told[0].key!)).toEqual({ done: true });
    expect(board().cards.k1.title).toBe("One");
  });

  it("an Undo writes over nobody's newer words, also of one who came between two edits", async () => {
    await world.make("cardEdit", card("Browser", "One"));
    nodesStore.getState().update(ids.board, { cards: { ...board().cards, k1: { ...board().cards.k1, title: "PC" } } });
    await world.make("cardEdit", card("Browser again", "PC"));
    await rest();
    expect(told).toHaveLength(2);
    expect(await undoChange(told[0].key!)).toEqual({ done: false, why: t.keptNewer(1, 1) });
    expect(board().cards.k1.title).toBe("Browser again");
    expect(await undoChange(told[1].key!)).toEqual({ done: true });
    expect(board().cards.k1.title).toBe("PC");
  });

  it("says nothing of words added where there were none, nor of what was put back as it was", async () => {
    await world.make("cardEdit", { nodeId: ids.board, cardId: "k1", set: { notes: "new" }, was: { notes: "" } });
    await world.make("cardEdit", card("Else", "One"));
    await world.make("cardEdit", card("One", "Else"));
    await rest();
    expect(told).toEqual([]);
  });

  it("a note emptied, and one that never rests", async () => {
    await world.make("noteText", { nodeId: ids.note, text: "", was: "mine" });
    await rest();
    expect(said()).toEqual([`mine: browser 1 · ${t.told.noteEmptied}`]);
    await undoChange(told[0].key!);
    expect(nodesStore.getState().nodes[ids.note]).toMatchObject({ payload: { text: "mine" } });

    let was = "mine";
    for (let n = 0; n * 2_000 <= WAITS_MOST_MS; n++) {
      await world.make("noteText", { nodeId: ids.note, text: `mine ${n}`, was });
      was = `mine ${n}`;
      await vi.advanceTimersByTimeAsync(2_000);
    }
    expect(told.length).toBeGreaterThan(1);
  });

  it("drawings changed and erased: put back as they were, but for one drawn on since", async () => {
    await world.make("draw", { ...at(), drawings: [shape("a"), shape("b")] });
    await rest();
    expect(told).toEqual([]);
    await vi.advanceTimersByTimeAsync(EVERY_MS);
    await world.make("draw", { ...at(), drawings: [shape("a", { strokeColor: "#ff0000" })] });
    await vi.advanceTimersByTimeAsync(EVERY_MS);
    await world.make("erase", { ...at(), ids: ["b"] });
    await rest();
    expect(said()).toEqual([`w: browser 1 · ${t.told.redrawnErased(1, 1)}`]);
    const scene = sceneAccess("w")!;
    scene.write(scene.elements().map((e) => (e.id === "a" ? { ...e, x: 77, version: e.version + 1 } : e)), { undoable: false });
    expect(await undoChange(told[0].key!)).toEqual({ done: false, why: t.keptNewer(1, 2) });
    expect(element("a")).toMatchObject({ x: 77, strokeColor: "#ff0000" });
    expect(element("b")).toMatchObject({ isDeleted: false, y: 2000 });
  });

  it("goes before the delete that follows it", async () => {
    await world.make("cardEdit", card("Else", "One"));
    await world.make("cardGone", { nodeId: ids.board, cardId: "k1", was: { title: "Else", notes: "" } });
    expect(said()).toEqual([`One: browser 1 · ${t.told.cardText}`, `Else: browser 1 · ${t.told.card}`]);
  });
});

it("a group is named on one line, over a name that was not", async () => {
  const frame = { ...createGroupFrame({ x: 0, y: 8000, width: 500, height: 500 }, "Old\nname", { role: "general", pantheon: "dc" }), id: "g" } as unknown as ExcalidrawElement;
  sceneAccess("w")!.write([...elements(), frame], { undoable: false });
  await vi.advanceTimersByTimeAsync(EVERY_MS * 2);
  expect(await world.make("nameGroup", { ...at(), groupId: "g", name: "New\nname", was: "Old name" })).toEqual(done);
  expect(element("g")).toMatchObject({ name: "New name" });
});

describe("sizes", () => {
  it("a drawing is not made too large nor its lines too thin, and one saved so is moved and erased", async () => {
    for (const more of [{ width: 100_001 }, { height: 1e7 }, { strokeWidth: 0.01 }]) expect(await world.make("draw", { ...at(), drawings: [shape("big", more)] })).toEqual(refused(t.tooLarge));
    expect(await world.make("draw", { ...at(), drawings: [shape("big", { type: "line", points: [[0, 0], [100_001, 0]] })] })).toEqual(refused(t.tooLarge));
    expect(await world.make("draw", { ...at(), drawings: [shape("big", { width: 100_000, height: 100_000, strokeWidth: 0.5 })] })).toEqual(done);

    const scene = sceneAccess("w")!;
    scene.write([...scene.elements(), { ...element("line"), id: "saved", width: 1e7, height: 1e7 } as ExcalidrawElement], { undoable: false });
    await vi.advanceTimersByTimeAsync(EVERY_MS * 2);
    expect(await world.make("place", { ...at(), spots: [spot("saved", { x: 40 })] })).toEqual(done);
    await vi.advanceTimersByTimeAsync(EVERY_MS * 2);
    expect(await world.make("erase", { ...at(), ids: ["saved"] })).toEqual(done);
  });

  it("a node is not made too small to be seen, and one that is so is moved", async () => {
    expect(await world.make("place", { ...at(), spots: [spot(ids.agent, { width: 0, height: 0 })] })).toEqual(refused(t.tooSmall));
    expect(await world.make("place", { ...at(), spots: [spot(ids.agent, { height: 39 })] })).toEqual(refused(t.tooSmall));
    const scene = sceneAccess("w")!;
    scene.write(scene.elements().map((e) => (e.id === ids.other ? ({ ...e, width: 10, height: 10, version: e.version + 1 } as ExcalidrawElement) : e)), { undoable: false });
    await vi.advanceTimersByTimeAsync(EVERY_MS * 2);
    expect(await world.make("place", { ...at(), spots: [spot(ids.other, { x: 3000 })] })).toEqual(done);
  });
});

describe("the text of one board and one note has an end", () => {
  it("a full board takes no more, but what makes it lighter", async () => {
    const full = "x".repeat(BOARD_MOST);
    nodesStore.getState().update(ids.board, { cards: { ...board().cards, k1: { ...board().cards.k1, notes: full } } });
    const words = { title: "New", notes: "", priority: "none" as const, due: null };
    expect(await world.make("cardAdd", { nodeId: ids.board, cardId: "k3", columnId: "todo", words })).toEqual(refused(t.boardFull));
    expect(await world.make("cardEdit", { nodeId: ids.board, cardId: "k2", set: { title: "Longer" }, was: { title: "Two" } })).toEqual(refused(t.boardFull));
    expect(await world.make("columnAdd", { nodeId: ids.board, columnId: "c9", title: "Later" })).toEqual(refused(t.boardFull));
    expect(await world.make("columnName", { nodeId: ids.board, columnId: "todo", title: "Much later", was: "To do" })).toEqual(refused(t.boardFull));
    expect(await world.make("cardMove", { nodeId: ids.board, cardId: "k2", columnId: "done", before: null })).toEqual(done);
    expect(await world.make("cardEdit", { nodeId: ids.board, cardId: "k1", set: { notes: "" }, was: { notes: full } })).toEqual(done);
    expect(await world.make("cardAdd", { nodeId: ids.board, cardId: "k3", columnId: "todo", words })).toEqual(done);
  });

  it("a note too long is refused whole, not cut", async () => {
    expect(await world.make("noteText", { nodeId: ids.note, text: "x".repeat(MAX_NOTE_TEXT + 1), was: "mine" })).toEqual(refused(t.noteLong));
    expect(nodesStore.getState().nodes[ids.note]).toMatchObject({ payload: { text: "mine" } });
    expect(await world.make("noteText", { nodeId: ids.note, text: "x".repeat(MAX_NOTE_TEXT), was: "mine" })).toEqual(done);
  });
});
