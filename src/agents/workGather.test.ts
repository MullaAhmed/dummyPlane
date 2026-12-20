import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExcalidrawArrowElement, ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { arrangeLayoutStore } from "@/app/arrangeLayoutSetting";
import { boxOfElements, drawingMembers } from "@/canvas/drawings";
import { createGroupFrame, groupInfoOf, type Rect } from "@/canvas/groups";
import { createNodeElement, NODE_SIZE } from "@/canvas/nodeElement";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { withItemPlaced } from "./agentWork";
import { columnOrder } from "./arrange";
import { arrangeWorkspace } from "./arrangeCanvas";
import { withKeptOut, withKeptOutMarked } from "./attachments";
import { byHandData } from "./familyLayout";
import { withGroupItemsKept } from "./groupItemsWatch";
import { frameAround, NODE_GAP, overlap, ROW_GAP } from "./groupLayout";
import type { LinkGroupOptions } from "./linkGroup";
import { withWire } from "./wires";
import { withWorkGathered } from "./workGather";

vi.mock("@/ipc/db", () => ({ getSetting: vi.fn(), setSetting: vi.fn().mockResolvedValue(undefined), saveNode: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { NEVER: "never", IMMEDIATELY: "immediately" },
  newElementWith: (e: { version: number }, patch: object) => ({ ...e, ...patch, version: e.version + 1 }),
}));
let scene: readonly ExcalidrawElement[] = [];
const updateScene = vi.fn(({ elements }: { elements: readonly ExcalidrawElement[]; captureUpdate: string }) => {
  scene = elements;
});
vi.mock("@/canvas/canvasStore", async (original) => {
  const { canvasStore } = await original<typeof import("@/canvas/canvasStore")>();
  return { canvasStore: Object.assign(canvasStore, { getState: () => ({ ...canvasStore.getInitialState(), api: { updateScene }, view: { ...canvasStore.getInitialState().view, width: 1600, height: 1000 } }) }) };
});
vi.mock("./sceneAccess", () => ({ sceneAccess: () => ({ shown: true, elements: () => scene, write: vi.fn() }) }));
vi.mock("./sceneView", () => ({ viewOfScene: () => null }));

/**
 * The user's Arrange gathers what an agent made (2026-12-18, a screenshot: "the diagram are all over the place and not
 * arranged"): a terminal in no group, its output right of it, and its drawings above, right and under them.
 */

const { width: W } = NODE_SIZE.terminal;
const options: LinkGroupOptions = { pantheon: () => "marvel", parentOf: (id) => parents[id], isManager: () => false, missionGroups: new Set() };
let parents: Record<string, string> = {};

const node = (kind: "terminal" | "output" | "kanban", id: string, x: number, y: number, fields: object = {}) =>
  ({ ...(createNodeElement(kind, { x: 0, y: 0 }) as unknown as ExcalidrawElement), id, x, y, frameId: null, ...fields }) as ExcalidrawElement;

function drawing(id: string, by: string, size: { width: number; height: number }, x: number, y: number, fields: object = {}): ExcalidrawElement[] {
  const mark = { dummyplane: { kind: "drawing", drawing: id, drawnBy: by } };
  const base = { angle: 0, groupIds: [id], frameId: null, isDeleted: false, locked: false, boundElements: null, version: 1, versionNonce: 1, updated: 1, customData: mark };
  return [
    { ...base, id: `${id}-box`, type: "rectangle", x, y, ...size, ...fields },
    { ...base, id: `${id}-text`, type: "text", x: x + 10, y: y + 10, width: 100, height: 20, text: id, containerId: null, ...fields },
  ] as unknown as ExcalidrawElement[];
}

/** The screenshot, measured off the picture: four drawings, in the order they came, and where each stood. */
const DRAWINGS = [
  { id: "who-runs", size: { width: 1350, height: 680 }, at: [1990, 60] },
  { id: "several-pcs", size: { width: 1120, height: 620 }, at: [460, 760] },
  { id: "two-views", size: { width: 1560, height: 520 }, at: [1990, -480] },
  { id: "order", size: { width: 1930, height: 310 }, at: [710, -960] },
] as const;
const IDS = DRAWINGS.map((d) => d.id);
const screenshot = (): ExcalidrawElement[] => [
  node("terminal", "aelin", 0, 0),
  node("output", "out", 980, -640, { width: 1000, height: 1330 }),
  ...DRAWINGS.flatMap(({ id, size, at }) => drawing(id, "aelin", size, at[0], at[1])),
];

const get = (id: string, elements = scene) => elements.find((e) => e.id === id && !e.isDeleted)!;
const groups = (elements = scene) => elements.filter((e) => !e.isDeleted && e.type === "frame" && groupInfoOf(e) !== null);
const boxOf = (id: string, elements = scene): Rect => {
  const members = drawingMembers(elements, id);
  return members.length > 0 ? boxOfElements(members) : get(id, elements);
};
const inside = (inner: Rect, outer: Rect) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
const placesOf = (elements = scene) => Object.fromEntries(elements.filter((e) => !e.isDeleted).map((e) => [e.id, [e.x, e.y, e.frameId]]));
/** `ids` under one another right of `agent`, a frieze and air apart, all in its group's frame. */
function expectColumn(agent: string, ids: readonly string[], elements = scene) {
  const host = get(agent, elements);
  let y = host.y;
  for (const id of ids) {
    const box = boxOf(id, elements);
    expect([Math.round(box.x), Math.round(box.y)], id).toEqual([Math.round(host.x + host.width + NODE_GAP), Math.round(y)]);
    expect(inside(box, get(host.frameId!, elements)), `${id} in the frame`).toBe(true);
    y = box.y + box.height + ROW_GAP;
  }
}
/**
 * `ids` laid out by the group's layout right after `agent`, each a piece of its own (the user, 2026-12-18: "all the other
 * nodes need to adhere to arrange settings"): read column by column, agent then ids; all in its group's frame, none over another.
 */
function expectAfter(agent: string, ids: readonly string[], elements = scene) {
  const host = get(agent, elements);
  const boxes = [agent, ...ids].map((id) => ({ id, box: boxOf(id, elements) }));
  expect(columnOrder(boxes, (b) => b.box).map((b) => b.id)).toEqual([agent, ...ids]);
  for (const { id, box } of boxes) expect(inside(box, get(host.frameId!, elements)), `${id} in the frame`).toBe(true);
  boxes.forEach((a, i) => boxes.slice(i + 1).forEach((b) => expect(overlap(a.box, b.box), `${a.id} / ${b.id}`).toBe(0)));
}
const arrange = (asked: Partial<Parameters<typeof arrangeWorkspace>[1]> = {}) => arrangeWorkspace("w", { undoable: true, ...asked });
const groupOf = (id: string, members: readonly ExcalidrawElement[], customData: object = {}) => {
  const frame = createGroupFrame(frameAround(members), "Marvel", { role: "general", pantheon: "marvel" }) as unknown as ExcalidrawElement;
  return { ...frame, id, customData: { ...frame.customData, ...customData } } as ExcalidrawElement;
};

function terminalRecord(payload: Partial<TerminalPayload> = {}): { workspaceId: string; kind: "terminal"; payload: TerminalPayload } {
  return { workspaceId: "w", kind: "terminal", payload: { title: "", name: "", agent: "claude", cwd: "/", shell: "default", command: "", ...payload } };
}
const output = (source: string) => ({ workspaceId: "w", kind: "output" as const, payload: { title: "T", source, ui: "", updatedAt: 1 } });

beforeEach(() => {
  updateScene.mockClear();
  parents = {};
  arrangeLayoutStore.setState(arrangeLayoutStore.getInitialState());
  nodesStore.setState({ nodes: { aelin: terminalRecord(), hulk: terminalRecord(), kid: terminalRecord({ spawnedBy: "aelin" }), out: output("aelin"), later: output("aelin"), his: output("hulk") } });
});

describe("Arrange gathers what an agent made", () => {
  it("puts the screenshot's output and four drawings in one group, laid out by the layout right after their agent, in one undo step; a second Arrange moves nothing", () => {
    scene = screenshot();
    expect(arrange()).toBe(true);
    expect(updateScene).toHaveBeenCalledTimes(1);
    expect(updateScene.mock.calls[0][0].captureUpdate).toBe("immediately");
    expect(groups()).toHaveLength(1);
    expect(get("aelin").frameId).toBe(groups()[0].id);
    for (const id of IDS) for (const m of drawingMembers(scene, id)) expect(m.frameId, m.id).toBe(groups()[0].id);
    expectAfter("aelin", ["out", ...IDS]);
    expect(arrange()).toBe(false);
    expect(updateScene).toHaveBeenCalledTimes(1);
  });

  it("keeps them in one column beside their agent when arranged as a tree", () => {
    scene = screenshot();
    expect(arrange({ layout: "tree" })).toBe(true);
    expect(groups()).toHaveLength(1);
    expectColumn("aelin", ["out", ...IDS]);
    expect(arrange({ layout: "tree" })).toBe(false);
  });

  it("leaves them to the user's Arrange: Auto-arrange, which no undo takes back, gathers nothing", () => {
    scene = screenshot();
    const was = placesOf();
    arrange({ undoable: false, layout: "tree" });
    expect(groups()).toHaveLength(0);
    for (const id of IDS) expect(placesOf()[`${id}-box`], id).toEqual(was[`${id}-box`]);
    // In the other layouts it makes no group either; each drawing is a block of its own there, moved whole.
    scene = screenshot();
    arrange({ undoable: false });
    expect(groups()).toHaveLength(0);
    for (const id of IDS) {
      const [box, text] = [get(`${id}-box`), get(`${id}-text`)];
      expect([text.x - box.x, text.y - box.y], id).toEqual([10, 10]);
      expect(box.frameId, id).toBeNull();
    }
  });

  it("gathers each agent's own, and lays the groups out clear of one another, with the one terminal selected as with none", () => {
    for (const only of [undefined, ["aelin"]]) {
      scene = [...screenshot(), node("terminal", "hulk", 1500, 300), node("output", "his", -900, 2000), ...drawing("his-plan", "hulk", { width: 500, height: 300 }, 200, -700)];
      expect(arrange({ only })).toBe(true);
      expect(groups()).toHaveLength(2);
      expectAfter("aelin", ["out", ...IDS]);
      expectAfter("hulk", ["his", "his-plan"]);
      expect(overlap(groups()[0], groups()[1])).toBe(0);
    }
  });

  it("in a selection, gathers the selected agent's alone, and what its group then covers moves out of its way", () => {
    scene = [...screenshot(), node("terminal", "hulk", 1000, 1600), ...drawing("his-plan", "hulk", { width: 500, height: 300 }, 5000, 5000)];
    expect(arrange({ only: ["aelin"], scope: "selection" })).toBe(true);
    expect(groups()).toHaveLength(1);
    expectAfter("aelin", ["out", ...IDS]);
    expect(overlap(get("hulk"), groups()[0])).toBe(0);
    expect(boxOf("his-plan")).toMatchObject({ x: 5000, y: 5000 });
  });

  it("takes a grouped agent's loose drawings into its group, beside it, its other agent's place kept clear", () => {
    const members = [node("terminal", "aelin", 32, 48, { frameId: "g" }), node("terminal", "hulk", 32, 900, { frameId: "g" })];
    scene = [...members, groupOf("g", members), ...drawing("order", "aelin", DRAWINGS[3].size, 4000, -900)];
    expect(arrange({ only: ["g"] })).toBe(true);
    expect(groups().map((g) => g.id)).toEqual(["g"]);
    expectAfter("aelin", ["order", "hulk"]);
    expect(overlap(boxOf("order"), get("hulk"))).toBe(0);
    expect(inside(get("hulk"), get("g"))).toBe(true);
    expect(arrange({ only: ["g"] })).toBe(false);
  });

  it("in a family's group, takes the parent's loose drawing in under the parent, where that layout has its work, its sub-agent clear of it", () => {
    parents = { kid: "aelin" };
    const members = [node("terminal", "aelin", 32, 48, { frameId: "g" }), node("terminal", "kid", 1200, 48, { frameId: "g" })];
    scene = [...members, groupOf("g", members), ...drawing("order", "aelin", DRAWINGS[3].size, 4000, -900)];
    expect(arrange()).toBe(true);
    const [agent, box] = [get("aelin"), boxOf("order")];
    for (const m of drawingMembers(scene, "order")) expect(m.frameId, m.id).toBe("g");
    expect([Math.round(box.x), Math.round(box.y)]).toEqual([Math.round(agent.x), Math.round(agent.y + agent.height + ROW_GAP)]);
    expect(overlap(box, get("kid"))).toBe(0);
    expect(inside(box, get("g"))).toBe(true);
  });

  it("puts a column beside where its agent stands by then: one that a group grown first moved out of its way", () => {
    parents = { kid: "aelin" };
    const members = [node("terminal", "aelin", 32, 48, { frameId: "g" }), node("terminal", "kid", 1200, 48, { frameId: "g" })];
    // Hulk right under the group, where Aelin's drawing makes its frame grow.
    scene = [...members, groupOf("g", members), ...drawing("order", "aelin", { width: 700, height: 900 }, 4000, -900), node("terminal", "hulk", 32, 700), ...drawing("his-plan", "hulk", { width: 500, height: 300 }, 4000, 900)];
    const { elements } = withWorkGathered(scene, ["aelin", "hulk"], options)!;
    expect(get("hulk", elements).y).toBeGreaterThan(700);
    expectColumn("hulk", ["his-plan"], elements);
    expect(arrange()).toBe(true);
    expectAfter("hulk", ["his-plan"]);
    expect(arrange()).toBe(false);
  });

  it("gathers again after an undo, which is no drag out of the group", () => {
    const members = [node("terminal", "aelin", 32, 48, { frameId: "g" })];
    const before: readonly ExcalidrawElement[] = [...members, groupOf("g", members), node("output", "out", 3000, 900), ...drawing("order", "aelin", DRAWINGS[3].size, 4000, -900)];
    scene = before;
    arrange();
    expectAfter("aelin", ["out", "order"]);
    const arranged = scene;
    // What the watch on the scene reads of the undo.
    scene = withGroupItemsKept(arranged, before);
    expect(scene.some((e) => e.customData?.keptOut)).toBe(false);
    expect(arrange()).toBe(true);
    expectAfter("aelin", ["out", "order"]);
    // Dragged out by the user after that, they stay out.
    const dragged = scene.map((e) => (e.id === "out" || e.id.startsWith("order") ? ({ ...e, frameId: null, x: e.x + 5000 } as ExcalidrawElement) : e));
    scene = withGroupItemsKept(scene, dragged);
    for (const id of ["out", "order-box"]) expect(get(id).customData?.keptOut, id).toBe(true);
    arrange();
    for (const id of ["out", "order-box"]) expect(get(id).frameId, id).toBeNull();
  });

  it("moves nothing the second time, in any layout", () => {
    for (const layout of ["grid", "row", "column", "tree"] as const) {
      scene = [...screenshot(), node("terminal", "hulk", 1500, 300), ...drawing("his-plan", "hulk", { width: 500, height: 300 }, 200, -700)];
      expect(arrange({ layout }), layout).toBe(true);
      if (layout === "tree") expectColumn("aelin", ["out", ...IDS]);
      else expectAfter("aelin", ["out", ...IDS]);
      expect(arrange({ layout }), layout).toBe(false);
    }
  });

  it("lines up what stands out of the column in the group already, and keeps the order of a column that is straight", () => {
    scene = screenshot();
    arrange({ layout: "tree" });
    const agent = get("aelin");
    const x = agent.x + W + NODE_GAP;
    // The drawings swapped by the user, still one column: their order stays, the gap they left closed.
    const [first, second] = [boxOf("who-runs"), boxOf("several-pcs")];
    const move = (id: string, to: { x: number; y: number }) => {
      const box = boxOf(id);
      const ids = new Set(drawingMembers(scene, id).map((m) => m.id));
      scene = scene.map((e) => (ids.has(e.id) ? ({ ...e, x: e.x + to.x - box.x, y: e.y + to.y - box.y } as ExcalidrawElement) : e));
    };
    move("several-pcs", { x, y: first.y });
    move("who-runs", { x, y: first.y + second.height + ROW_GAP + 90 });
    move("two-views", { x, y: boxOf("two-views").y + 200 });
    move("order", { x, y: boxOf("order").y + 200 });
    expect(arrange({ layout: "tree" })).toBe(true);
    expectColumn("aelin", ["out", "several-pcs", "who-runs", "two-views", "order"]);
    move("two-views", { x: x - 500, y: boxOf("two-views").y });
    expect(arrange({ layout: "tree" })).toBe(true);
    const lefts = new Set(["out", ...IDS].map((id) => Math.round(boxOf(id).x)));
    expect(lefts.size).toBe(1);
  });

  it("starts under the agent's quick note, one left far off brought back first", () => {
    const note = { ...(createNodeElement("note", { x: 0, y: 0 }) as unknown as ExcalidrawElement), id: "note", x: 5000, y: 5000, frameId: null } as ExcalidrawElement;
    scene = [...screenshot(), { ...note, customData: { ...note.customData, note: { of: "aelin", x: "right", dx: 5000 - W, y: "top", dy: 5000 } } } as ExcalidrawElement];
    arrange({ layout: "tree" });
    const placed = get("note");
    const all = ["out", ...IDS].map((id) => boxOf(id));
    expect(Math.abs(placed.x - (get("aelin").x + W))).toBeLessThan(40);
    for (const box of all) expect(overlap(box, placed)).toBe(0);
    expect(new Set(all.map((b) => Math.round(b.x))).size).toBe(1);
  });

  it("routes the wires of what it moved again: each ends at its output's new place", () => {
    scene = withWire(screenshot(), "aelin", "out");
    const wire = scene.find((e) => e.type === "arrow")!;
    arrange();
    const now = get(wire.id) as ExcalidrawArrowElement;
    const [ex, ey] = now.points[now.points.length - 1];
    const out = get("out");
    expect(now.endBinding?.elementId).toBe("out");
    expect(now.x + ex).toBeGreaterThan(out.x - 40);
    expect(now.x + ex).toBeLessThan(out.x + out.width + 40);
    expect(now.y + ey).toBeGreaterThan(out.y - 40);
    expect(now.y + ey).toBeLessThan(out.y + out.height + 40);
  });
});

describe("what is not gathered", () => {
  const plan = (fields: object = {}) => drawing("order", "aelin", DRAWINGS[3].size, 4000, -900, fields);
  const still = (before: readonly ExcalidrawElement[], asked: LinkGroupOptions = options) => expect(withWorkGathered(before, ["aelin"], asked)).toBeNull();

  it("leaves a mission's Manager, one in a frame drawn by hand, and one whose sub-agent the group would leave behind", () => {
    const agent = node("terminal", "aelin", 0, 0);
    still([agent, ...plan()], { ...options, isManager: () => true });
    const byHand = { ...groupOf("f", [agent]), customData: {} } as ExcalidrawElement;
    still([{ ...agent, frameId: "f" } as ExcalidrawElement, byHand, ...plan()]);
    parents = { kid: "aelin" };
    still([agent, node("terminal", "kid", 2000, 0), ...plan()]);
  });

  it("leaves a board a Fleet's mission runs on beside its Fleet, though the agent opened it", () => {
    const board = node("kanban", "board", 3000, 900);
    const opened = { ...board, customData: { ...board.customData, attachedTo: "aelin" } } as ExcalidrawElement;
    const before = [node("terminal", "aelin", 0, 0), opened, node("output", "out", 5000, 0)];
    expect(get("board", [...withWorkGathered(before, ["aelin"], options)!.elements]).frameId).not.toBeNull();
    const { elements } = withWorkGathered(before, ["aelin"], { ...options, isMissionBoard: (id) => id === "board" })!;
    expect(get("board", elements)).toBe(opened);
    expect(get("out", elements).frameId).not.toBeNull();
  });

  it("leaves that board beside its Fleet through the whole Arrange, and the agent's own output comes in", () => {
    const fleet = { ...(createNodeElement("fleet", { x: 0, y: 0 }) as unknown as ExcalidrawElement), id: "fleet", x: 2000, y: 900, frameId: null } as ExcalidrawElement;
    nodesStore.setState({ nodes: { ...nodesStore.getState().nodes, fleet: { workspaceId: "w", kind: "fleet", payload: { mission: { board: "board" } } } as never } });
    const board = node("kanban", "board", 3000, 900);
    scene = [node("terminal", "aelin", 0, 0), fleet, { ...board, customData: { ...board.customData, attachedTo: "aelin" } } as ExcalidrawElement, node("output", "out", 5000, 0)];
    expect(arrange()).toBe(true);
    expect(get("out").frameId).toBe(get("aelin").frameId);
    expect(get("board").frameId).toBeNull();
    expect([get("board").x - get("fleet").x, get("board").y - get("fleet").y]).toEqual([1000, 0]);
    expect(overlap(get("board"), groups()[0])).toBe(0);
  });

  it("leaves a mission's group and a folded one as they are", () => {
    const agent = node("terminal", "aelin", 32, 48, { frameId: "g" });
    still([agent, groupOf("g", [agent]), ...plan()], { ...options, missionGroups: new Set(["g"]) });
    const frame = groupOf("g", [agent]);
    const folded = { ...frame, customData: { dummyplane: { ...(frame.customData!.dummyplane as object), folded: true, unfolded: { height: frame.height } } } } as ExcalidrawElement;
    expect(groupInfoOf(folded)?.folded).toBe(true);
    still([agent, folded, ...plan()]);
  });

  it("leaves what the user locked, took out of the group, placed in it by hand or put in another frame", () => {
    const agent = node("terminal", "aelin", 32, 48, { frameId: "g" });
    const group = [agent, groupOf("g", [agent])];
    const mark = (plan()[0].customData ?? {}) as Record<string, unknown>;
    still([...group, ...plan({ locked: true })]);
    still([...group, ...plan().map(withKeptOut)]);
    still([...group, ...plan({ frameId: "g", customData: byHandData(mark) })]);
    const other = node("terminal", "hulk", 4000, -900);
    still([...group, other, groupOf("h", [other]), ...plan({ frameId: "h" })]);
  });

  it("leaves the user's sketches and other agents' drawings, its column clear of them, whole and straight", () => {
    const sketch = { ...plan()[0], id: "sketch", customData: undefined, groupIds: [], x: W + NODE_GAP + 50, y: 100, width: 200, height: 120 } as unknown as ExcalidrawElement;
    const before = [...screenshot(), sketch, ...drawing("theirs", "gone", { width: 300, height: 200 }, W + NODE_GAP, 700)];
    const { elements } = withWorkGathered(before, ["aelin"], options)!;
    for (const id of ["sketch", "theirs-box", "theirs-text"]) expect(get(id, elements)).toBe(get(id, before));
    const boxes = ["out", ...IDS].map((id) => boxOf(id, elements));
    expect(new Set(boxes.map((b) => Math.round(b.x))).size).toBe(1);
    for (const box of boxes) for (const id of ["sketch", "theirs"]) expect(overlap(box, boxOf(id, elements)), id).toBe(0);
  });

  it("marks a drawing dragged out of its agent's group as kept out, and no longer once it is back", () => {
    const agent = node("terminal", "aelin", 32, 48, { frameId: "g" });
    const frame = groupOf("g", [agent]);
    const within = [agent, frame, ...plan({ frameId: "g" })];
    const out = withKeptOutMarked(within, [agent, frame, ...plan()]);
    still(out);
    const back = out.map((e) => (e.id.startsWith("order") ? ({ ...e, frameId: "g" } as ExcalidrawElement) : e));
    expect(withKeptOutMarked(out, back).some((e) => e.customData?.keptOut)).toBe(false);
  });
});

describe("the group an agent gets as it makes its next thing", () => {
  it("lines up the drawing and the output its new frame covered where they stood with the rest", () => {
    const before = screenshot();
    const next = withItemPlaced(before, node("output", "later", 0, 0), "aelin", options);
    expect(groups(next)).toHaveLength(1);
    expectColumn("aelin", ["out", "later", ...IDS], next);
  });
});
