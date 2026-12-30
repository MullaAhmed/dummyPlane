// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExcalidrawArrowElement, ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { takeOff } from "@/agents/closeAnywhere";
import { familiesSettled } from "@/agents/families";
import { BOARD, FRAME, KIDS, messyFamily, messyRecords, NOTE, ROOT, SUBS } from "@/agents/familyFixture";
import { overlap } from "@/agents/groupLayout";
import { isHiddenWire, revivableWires, withWire } from "@/agents/wires";
import { insertIntoFrame } from "@/canvas/groups";
import { createNodeElement, nodeLink, type NodeKind } from "@/canvas/nodeElement";
import { cachedElements, forgetScene, rememberScene } from "@/canvas/sceneCache";
import { getSetting } from "@/ipc/db";
import { minimizeTerminal } from "@/nodes/terminal/minimize";
import { nodesStore, terminalOf } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { forgetGoneCards, GONE_CARDS_KEY, installGoneCards } from "./goneCards";
import { placeChatOf } from "./placeChat";

/**
 * A chat closed and opened again, in the scene of a canvas not shown: the scene, its groups' fit, the wires and the
 * placing are the app's own. What the canvas on screen does besides is seen in the rig.
 */

const settings = vi.hoisted(() => new Map<string, unknown>());
vi.mock("@/ipc/db", () => ({
  getSetting: vi.fn(async (key: string) => structuredClone(settings.get(key)) ?? null),
  setSetting: vi.fn(async (key: string, value: unknown) => void settings.set(key, structuredClone(value))),
  saveNode: vi.fn(async () => undefined),
  saveScene: vi.fn(async () => undefined),
}));
vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { IMMEDIATELY: "i", NEVER: "n" },
  newElementWith: (e: { version: number }, patch: object) => ({ ...e, ...patch, version: e.version + 1 }),
}));
vi.mock("@/nodes/terminal/registry", () => ({ markForAutostart: vi.fn(), startUnseen: vi.fn(), disposeTerminal: vi.fn(), freshText: vi.fn(() => ""), quietFor: vi.fn(() => 0) }));
vi.mock("@/agents/naming", async (original) => ({ ...(await original<typeof import("@/agents/naming")>()), nameForNewAgent: vi.fn(async () => "Somebody") }));
vi.mock("@/agents/launchAgent", () => ({ defaultLaunchOptions: () => ({ cwd: "C:/Work/example-project", shell: "cmd", title: "", command: "" }) }));
vi.mock("./link", () => ({ warmEngine: vi.fn() }));
vi.mock("@/agents/personStart", () => ({ personMayStart: vi.fn(async () => true) }));

const OUTPUT = "output", SKETCH = "sketch", HAND = "by-hand";
const FAR = { x: 90_000, y: 90_000 };
type Scene = readonly ExcalidrawElement[];
const scene = (id = "w") => cachedElements(id) ?? [];
const live = (id: string, of: Scene = scene()) => of.find((e) => e.id === id && !e.isDeleted);
const box = (id: string, of: Scene = scene()) => {
  const e = live(id, of);
  return e && [e.x, e.y, e.width, e.height].map(Math.round);
};
const ends = (e: ExcalidrawElement) => [(e as ExcalidrawArrowElement).startBinding?.elementId, (e as ExcalidrawArrowElement).endBinding?.elementId];
/** What a live line joins to `id`, and whether it is drawn. */
const linesOf = (id: string) => Object.fromEntries(scene().flatMap((e) => (e.type === "arrow" && !e.isDeleted && ends(e).includes(id) ? [[ends(e).find((end) => end !== id), !isHiddenWire(e)]] : [])));
const wireTo = (id: string) => scene().find((e) => e.type === "arrow" && !e.isDeleted && ends(e).includes(ROOT) && ends(e).includes(id)) as ExcalidrawArrowElement | undefined;
/** A line straight down: two corners, one under the other. */
const straightDown = (wire: ExcalidrawArrowElement | undefined) => wire?.points.length === 2 && Math.abs(wire.points[0][0] - wire.points[1][0]) < 1;

const node = (kind: NodeKind, id: string, fields: Partial<ExcalidrawElement>) => ({ ...(createNodeElement(kind, { x: 0, y: 0 }) as unknown as ExcalidrawElement), id, link: nodeLink(kind, id), ...fields }) as ExcalidrawElement;
const cards = () => Object.entries(nodesStore.getState().nodes).filter(([id, record]) => terminalOf(record)?.engine?.threadId === "t1" && !nodesStore.getState().isClosed(id)).map(([id]) => id);
const reopen = (workspaceId = "w") => placeChatOf(workspaceId, FAR, { threadId: "t1", cwd: "C:/Work/example-project", title: "Reopened" });
const close = (id = ROOT) => takeOff("w", [id])!;
/** What a close writes in the settings is written. */
const saved = () => new Promise((resolve) => setTimeout(resolve, 5));

/** The group: a chat that opened nine agents, with its board, its note, an output it showed and a drawing it made; and a board of someone else's. */
function group() {
  const drawing = { ...node("output", SKETCH, { x: 40, y: 1900, width: 300, height: 200, frameId: FRAME }), type: "rectangle", link: null, groupIds: ["d1"], customData: { dummyplane: { kind: "drawing", drawing: "d1", drawnBy: ROOT } } } as unknown as ExcalidrawElement;
  let elements: Scene = messyFamily(["k3", "k7"]);
  for (const item of [node("output", OUTPUT, { x: 40, y: 1300, frameId: FRAME }), drawing]) elements = insertIntoFrame(elements, item, live(FRAME, elements)!);
  elements = withWire([...elements, node("kanban", HAND, { x: -4000, y: 0 })], ROOT, OUTPUT);
  elements = withWire(elements, ROOT, HAND);
  return familiesSettled(elements);
}

let stop = () => {};
beforeEach(() => {
  stop();
  settings.clear();
  forgetGoneCards();
  forgetScene("w");
  forgetScene("w2");
  const records = messyRecords([], "w", SUBS.filter((id) => !["k3", "k7"].includes(id)));
  records[ROOT].payload = { ...records[ROOT].payload, name: "Hulk", engine: { threadId: "t1", model: "m", launched: true } };
  const output = { workspaceId: "w", kind: "output", payload: { title: "Findings", ui: "root = Stack([])", source: ROOT } };
  const board = { workspaceId: "w", kind: "kanban", payload: { title: "Board", columns: [] } };
  for (const id of ["w", "w2"]) nodesStore.getState().forgetWorkspace(id);
  nodesStore.setState({ nodes: { ...records, [OUTPUT]: output, [BOARD]: board, [HAND]: board } as never });
  rememberScene("w", group(), {} as never, {}, []);
  rememberScene("w2", [], {} as never, {}, []);
  stop = installGoneCards();
});

describe("a chat closed and opened again", () => {
  it("has its group as it stood: its place in it, its agents, its board, its output and its drawing on their lines", async () => {
    const before = scene();
    const all = [ROOT, FRAME, BOARD, OUTPUT, SKETCH, NOTE, ...SUBS];
    close();
    expect(live(ROOT)).toBeUndefined();
    const id = (await reopen())!;
    expect(terminalOf(nodesStore.getState().nodes[id])?.engine?.threadId).toBe("t1");
    expect(live(id)?.frameId).toBe(FRAME);
    expect(Object.fromEntries(all.map((one) => [one, box(one === ROOT ? id : one)]))).toEqual(Object.fromEntries(all.map((one) => [one, box(one, before)])));
    // One line to each, and those to its board and its output straight down, as before.
    expect(linesOf(id)).toEqual(Object.fromEntries([BOARD, OUTPUT, ...KIDS].map((one) => [one, true])));
    expect([BOARD, OUTPUT].map((one) => straightDown(wireTo(one)))).toEqual([true, true]);
  });

  it("has its name back, and no link the person drew by hand: a link is a permission", async () => {
    expect(Object.keys(linesOf(ROOT))).toContain(HAND);
    close();
    // As the canvas on screen leaves them: marked, to come back with both their ends.
    rememberScene("w", scene().map((e) => (e.isDeleted && e.type === "arrow" ? { ...e, customData: { dummyplane: { ...(e.customData?.dummyplane as object), orphaned: true } } } : e)) as Scene, {} as never, {}, []);
    const id = (await reopen())!;
    expect(terminalOf(nodesStore.getState().nodes[id])?.name).toBe("Hulk");
    expect(Object.keys(linesOf(id))).not.toContain(HAND);
    expect(revivableWires(scene())).toEqual([]);
  });

  it("says what it said: its title and its steps, where the engine knows it by its name alone", async () => {
    const shown = { title: "Sign-in rework", autoTitle: "", steps: [{ title: "Read the auth code", state: "fait" as const }, { title: "Fix the guard", state: "en_cours" as const }] };
    const says = () => {
      const { title, autoTitle, steps } = terminalOf(nodesStore.getState().nodes[ROOT])!;
      return { title, autoTitle, steps };
    };
    nodesStore.getState().update(ROOT, shown);
    close();
    await reopen();
    expect(says()).toEqual(shown);
    // After a restart too, and one kept without them (a version before) has the engine's title.
    close();
    await saved();
    forgetGoneCards();
    await reopen();
    expect(says()).toEqual(shown);
    close();
    await saved();
    const { shown: _shown, ...before } = (settings.get(GONE_CARDS_KEY) as Record<string, object & { shown?: unknown }>).t1;
    settings.set(GONE_CARDS_KEY, { t1: before });
    forgetGoneCards();
    await reopen();
    expect(says()).toEqual({ title: "Reopened", autoTitle: undefined, steps: undefined });
  });

  it("takes another name when an agent has its own meanwhile", async () => {
    close();
    nodesStore.setState(({ nodes }) => ({ nodes: { ...nodes, k2: { ...nodes.k2, payload: { ...nodes.k2.payload, name: "Hulk" } } as never } }));
    await reopen();
    expect(cards()).toEqual([ROOT]);
    expect(terminalOf(nodesStore.getState().nodes[ROOT])?.name).toBe("Somebody");
  });

  it("does so after a restart too: what is on disk is enough", async () => {
    const before = scene();
    close();
    await saved();
    // The app starts again: the scene's live elements, the rows of the nodes on it, and the settings.
    const { nodes, isClosed } = nodesStore.getState();
    const rows = Object.fromEntries(Object.entries(nodes).filter(([id]) => !isClosed(id)));
    const elements = JSON.parse(JSON.stringify(scene().filter((e) => !e.isDeleted))) as Scene;
    for (const id of ["w", "w2"]) nodesStore.getState().forgetWorkspace(id);
    nodesStore.setState({ nodes: rows });
    rememberScene("w", familiesSettled(elements), {} as never, {}, []);
    forgetGoneCards();
    expect(await reopen()).toBe(ROOT);
    // Its quick note went with it, as a closed card's does: the rest stands as it did, what it made that much higher.
    for (const id of [ROOT, ...SUBS]) expect(box(id), id).toEqual(box(id, before));
    for (const id of [ROOT, OUTPUT, BOARD, SKETCH, ...SUBS]) expect(live(id)?.frameId, id).toBe(FRAME);
    expect(Object.keys(linesOf(ROOT)).sort()).toEqual([BOARD, OUTPUT, ...KIDS].sort());
    expect([BOARD, OUTPUT].map((id) => straightDown(wireTo(id)))).toEqual([true, true]);
  });

  it("is one card whatever is undone after: the close's own Undo finds it there, and a second close and open changes nothing", async () => {
    const before = scene();
    const removal = close();
    await reopen();
    expect(removal.restore()).toBe("already");
    expect(cards()).toEqual([ROOT]);
    expect(scene().filter((e) => e.id === ROOT)).toHaveLength(1);
    close();
    await reopen();
    for (const id of [ROOT, FRAME, BOARD, OUTPUT, NOTE, ...SUBS]) expect(box(id), id).toEqual(box(id, before));
  });

  it("closes again without a trace as its opening is undone, and opens again", async () => {
    close();
    const closed = scene();
    await reopen();
    // What Ctrl+Z writes: the scene as it was before the card came back.
    rememberScene("w", closed, {} as never, {}, []);
    nodesStore.getState().close(ROOT);
    expect(await reopen()).toBe(ROOT);
    expect(Object.keys(linesOf(ROOT)).sort()).toEqual([BOARD, OUTPUT, ...KIDS].sort());
  });

  it("goes to the free place nearest its own once one of its group was moved, over nothing, its lines with it", async () => {
    close();
    const moved = scene().map((e) => (e.id === "k3" ? { ...e, x: e.x + 40, y: e.y - 700, customData: { ...e.customData, pinned: true, byHand: true } } : e)) as Scene;
    rememberScene("w", moved, {} as never, {}, []);
    await reopen();
    expect(live(ROOT)?.frameId).toBe(FRAME);
    const nodes = [ROOT, BOARD, OUTPUT, ...SUBS];
    nodes.forEach((a, i) => nodes.slice(i + 1).forEach((b) => expect(overlap(live(a)!, live(b)!), `${a} ${b}`).toBe(0)));
    expect(Object.keys(linesOf(ROOT)).sort()).toEqual([BOARD, OUTPUT, ...KIDS].sort());
  });

  it("opens at its full size, a card shrunk as it closed too, with nothing under it", async () => {
    minimizeTerminal(ROOT);
    expect(live(ROOT)?.height).toBe(68);
    close();
    await reopen();
    expect(box(ROOT)?.slice(2)).toEqual([720, 440]);
    const nodes = [ROOT, BOARD, OUTPUT, ...SUBS];
    nodes.forEach((a, i) => nodes.slice(i + 1).forEach((b) => expect(overlap(live(a)!, live(b)!), `${a} ${b}`).toBe(0)));
  });

  it("stands at its place, or beside it, once its group is gone", async () => {
    const before = scene();
    close();
    rememberScene("w", scene().map((e) => (e.id === FRAME ? { ...e, isDeleted: true } : e.frameId === FRAME ? { ...e, frameId: null } : e)) as Scene, {} as never, {}, []);
    await reopen();
    expect(live(ROOT)?.frameId).toBeNull();
    expect(Math.abs(live(ROOT)!.x - live(ROOT, before)!.x)).toBeLessThan(2000);
    expect(Object.keys(linesOf(ROOT)).sort()).toEqual([BOARD, OUTPUT, ...KIDS].sort());
  });

  it("leaves off a line to its own board that the person had taken off", async () => {
    const wire = wireTo(BOARD)!;
    rememberScene("w", scene().map((e) => (e.id === wire.id ? { ...e, isDeleted: true } : { ...e, boundElements: e.boundElements?.filter((b) => b.id !== wire.id) ?? null })) as Scene, {} as never, {}, []);
    close();
    await reopen();
    expect(Object.keys(linesOf(ROOT)).sort()).toEqual([OUTPUT, ...KIDS].sort());
  });

  it("comes back with its own agents and work when it was a sub-agent, not under the agent that opened it", async () => {
    nodesStore.getState().update("k1", { engine: { threadId: "t1", model: "m", launched: true } });
    nodesStore.getState().update(ROOT, { engine: { threadId: "t0", model: "m", launched: true } });
    close("k1");
    expect(await reopen()).toBe("k1");
    expect(live("k1")?.frameId).toBe(FRAME);
    expect(terminalOf(nodesStore.getState().nodes.k1)?.spawnedBy).toBeUndefined();
    expect(Object.keys(linesOf("k1")).sort()).toEqual(["k1a", "k1b"]);
  });
});

describe("a chat opened again is a new card", () => {
  const isNew = async (workspaceId = "w") => {
    const id = await reopen(workspaceId);
    expect(id).not.toBe(ROOT);
    expect(live(id!, scene(workspaceId))?.frameId).toBeNull();
    return id!;
  };

  it("while its old one stands: nothing moves, nothing is taken from it", async () => {
    const before = scene();
    const id = await isNew();
    expect(scene().filter((e) => e.id !== id).map((e) => [e.id, e.version])).toEqual(before.map((e) => [e.id, e.version]));
  });

  it("while its old one stands on a canvas put away", async () => {
    close();
    workspacesStore.setState({ closed: [{ id: "w9", name: "Sign-in", closedAt: 1, agents: [{ id: ROOT, name: "Hulk" }], consoles: 0, boards: [], notes: 0, nodes: {} }] });
    await isNew();
    workspacesStore.setState({ closed: [] });
  });

  it("on another canvas, or when nothing it made is left", async () => {
    close();
    await isNew("w2");
    takeOff("w", [ROOT, BOARD, OUTPUT, ...SUBS]);
    rememberScene("w", scene().map((e) => (e.id === SKETCH ? { ...e, isDeleted: true } : e)) as Scene, {} as never, {}, []);
    await isNew();
  });

  it("when nothing is known of the old one: a chat closed by a version that kept nothing, a list that does not read", async () => {
    close();
    for (const value of [undefined, "?", { t1: 3 }, { t1: { nodeId: "../root", workspaceId: "w", at: { x: 0, y: 0, width: 1, height: 1 } } }]) {
      settings.set(GONE_CARDS_KEY, value);
      forgetGoneCards();
      const id = await isNew();
      takeOff("w", [id]);
    }
  });

  it("when it was a mission's Manager, or of the team of one under way; not once that is over", async () => {
    const mission = (state: string) => nodesStore.setState(({ nodes }) => ({ nodes: { ...nodes, f1: { workspaceId: "w", kind: "fleet", payload: { name: "Fleet", mission: { state, members: [{ nodeId: ROOT, name: "Hulk" }] } } } as never } }));
    close();
    mission("en_cours");
    takeOff("w", [await isNew()]);
    // The new card made nothing: closed, it takes the place of none.
    mission("terminee");
    expect(await reopen()).toBe(ROOT);
    nodesStore.getState().update(ROOT, { role: "manager", fleet: "f1" } as never);
    forgetGoneCards();
    settings.clear();
    close();
    await isNew();
  });
});

it("writes over no list it could not read", async () => {
  vi.mocked(getSetting).mockRejectedValueOnce(new Error("locked"));
  forgetGoneCards();
  settings.set(GONE_CARDS_KEY, { t9: "kept" });
  close();
  await saved();
  expect(settings.get(GONE_CARDS_KEY)).toEqual({ t9: "kept" });
});
