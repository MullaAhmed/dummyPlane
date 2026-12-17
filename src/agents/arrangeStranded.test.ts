import { describe, expect, it } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { NODE_SIZE, toStoredKind, type NodeKind } from "@/canvas/nodeElement";
import { arrangedElements, type ArrangeInput } from "./arrange";
import { anchorsOf } from "./attachments";
import { overlap, ROW_GAP } from "./groupLayout";

/**
 * Arrange takes in the outputs and boards of an agent in a group that stand outside the group's frame (made before
 * outputs went into groups, or shown before the agent was grouped, never regrouped): a member of the frame, beside its
 * agent, laid out with it. One the user took out of the frame (`keptOut`) stays out; so does the output of an agent
 * outside the group.
 */

const element = (id: string, type: string, x: number, y: number, width: number, height: number, fields: Record<string, unknown> = {}) =>
  ({ id, type, x, y, width, height, angle: 0, isDeleted: false, frameId: null, groupIds: [], version: 1, ...fields }) as unknown as ExcalidrawElement;

const node = (id: string, kind: NodeKind, x: number, y: number, fields: Record<string, unknown> = {}, data: Record<string, unknown> = {}) =>
  element(id, "embeddable", x, y, NODE_SIZE[kind].width, NODE_SIZE[kind].height, {
    link: `dummyplane://${toStoredKind(kind)}/${id}`,
    customData: { kind: toStoredKind(kind), ...data },
    ...fields,
  });

const terminal = (id: string, x: number, y: number, fields: Record<string, unknown> = {}) => node(id, "terminal", x, y, fields);
/** An output or a board `agent` made, wherever it stands (`attachedTo`, as open_board marks a board). */
const made = (kind: "output" | "kanban", id: string, x: number, y: number, agent: string, fields: Record<string, unknown> = {}, data: Record<string, unknown> = {}) =>
  node(id, kind, x, y, fields, { attachedTo: agent, ...data });
const group = (id: string, x: number, y: number, width: number, height: number, info: Record<string, unknown> = {}) =>
  element(id, "frame", x, y, width, height, { customData: { dummyplane: { kind: "group", role: "general", pantheon: "olympus", ...info } } });

/** A group "g" around two agents, a and b, as the grid lays them out. */
const base = () => [terminal("a", 40, 60, { frameId: "g" }), terminal("b", 40, 700, { frameId: "g" }), group("g", 0, 0, 800, 1300)];

const input = (elements: ExcalidrawElement[], rest: Partial<ArrangeInput> = {}): ArrangeInput => ({
  elements,
  parentOf: () => null,
  isMinimized: () => false,
  attachedTo: anchorsOf(elements),
  aspect: 16 / 10,
  ...rest,
});
/** The group's own Arrange (its ring, or the group selected), and the canvas's. */
const ofGroup = (elements: ExcalidrawElement[], rest: Partial<ArrangeInput> = {}) => arrangedElements(input(elements, { only: ["g"], ...rest }));
const ofCanvas = (elements: ExcalidrawElement[], rest: Partial<ArrangeInput> = {}) => arrangedElements(input(elements, rest));

type Result = ReturnType<typeof arrangedElements>;
const get = (result: { elements: readonly ExcalidrawElement[] } | null, id: string) => result!.elements.find((e) => e.id === id)!;
const rect = (e: ExcalidrawElement) => ({ x: e.x, y: e.y, width: e.width, height: e.height });
const inside = (inner: ReturnType<typeof rect>, outer: ReturnType<typeof rect>) =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
const order = (result: Result) => result!.elements.map((e) => e.id);

const ways: [string, (elements: ExcalidrawElement[], rest?: Partial<ArrangeInput>) => Result][] = [
  ["a group's Arrange", ofGroup],
  ["the canvas's Arrange", ofCanvas],
];

describe.each(ways)("%s takes in what its agents made that stands outside the frame", (_name, arrange) => {
  it("an output left beside the group becomes a member, a piece of the grid right after its agent, held by the frame", () => {
    // Beside the group, as one shown before the agent was grouped would stand.
    const result = arrange([...base(), made("output", "o", 900, 60, "a")]);
    const o = get(result, "o");
    const frame = get(result, "g");
    expect(o.frameId).toBe("g");
    expect(inside(rect(o), rect(frame))).toBe(true);
    // A node of its own (the user, 2026-12-18): under its agent in the grid's column, b under it.
    const a = get(result, "a");
    expect(o.x).toBe(a.x);
    expect(o.y).toBe(a.y + a.height + ROW_GAP);
    expect(get(result, "b").y).toBe(o.y + o.height + ROW_GAP);
    // Under its frame in the order: Excalidraw keeps a frame above its children.
    expect(order(result).indexOf("o")).toBeLessThan(order(result).indexOf("g"));
  });

  it("a board an agent opened, however far it stands", () => {
    const result = arrange([...base(), made("kanban", "k", -5000, 9000, "b")]);
    const k = get(result, "k");
    expect(k.frameId).toBe("g");
    expect(inside(rect(k), rect(get(result, "g")))).toBe(true);
    // Under its agent, the last of the grid's column.
    expect(k.x).toBe(get(result, "b").x);
    expect(k.y).toBe(get(result, "b").y + get(result, "b").height + ROW_GAP);
    // The frame was not stretched to where it stood.
    expect(get(result, "g").width).toBeLessThan(5000);
  });

  it("a stranded output moves with the frame afterwards, as a member (nothing about it left outside)", () => {
    const result = arrange([...base(), made("output", "o", 900, 60, "a")]);
    const members = result!.elements.filter((e) => e.frameId === "g").map((e) => e.id);
    expect(members).toEqual(expect.arrayContaining(["a", "b", "o"]));
  });

  it("two of one agent stand apart, each inside the frame", () => {
    const result = arrange([...base(), made("output", "o1", 900, 60, "a"), made("output", "o2", 4000, 4000, "a")]);
    expect(overlap(rect(get(result, "o1")), rect(get(result, "o2")))).toBe(0);
    for (const id of ["o1", "o2"]) {
      expect(get(result, id).frameId, id).toBe("g");
      expect(inside(rect(get(result, id)), rect(get(result, "g"))), id).toBe(true);
    }
  });

  it("leaves one the user took out of the frame (keptOut) where it stands, outside", () => {
    const out = made("output", "out", 3000, 100, "a", {}, { keptOut: true });
    const elements = [...base(), out, made("output", "o", 900, 60, "a")];
    const result = arrange(elements);
    expect(get(result, "out").frameId).toBeNull();
    expect(get(result, "o").frameId).toBe("g");
    // Not moved by being left out: it is no member, and is where the frame's side puts it, or as it stood.
    expect(get(result, "out").customData?.keptOut).toBe(true);
  });

  it("never takes in the output of an agent outside the group", () => {
    const elements = [...base(), terminal("far", 6000, 100), made("output", "o", 900, 60, "far"), made("output", "ghost", 950, 60, "gone")];
    const result = arrange(elements);
    expect(get(result, "o").frameId).toBeNull();
    expect(get(result, "ghost").frameId).toBeNull();
  });

  it("leaves a locked one where the user pinned it", () => {
    const result = arrange([...base(), made("output", "o", 900, 60, "a", { locked: true })]);
    expect(get(result, "o").frameId).toBeNull();
  });

  it("leaves one in another frame alone, and a quick note", () => {
    const elements = [
      ...base(),
      element("hand", "frame", 3000, 0, 700, 700),
      made("output", "o", 3040, 40, "a", { frameId: "hand" }),
      node("n", "note", 900, 60, {}, { note: { of: "a", x: "right", dx: 16, y: "top", dy: 0 } }),
    ];
    const result = arrange(elements);
    expect(get(result, "o").frameId).toBe("hand");
    expect(get(result, "n").frameId).toBeNull();
  });

  it("takes nothing into a folded group", () => {
    const elements = [terminal("a", 40, 60, { frameId: "g" }), group("g", 0, 0, 800, 800, { folded: true }), made("output", "o", 900, 60, "a")];
    expect(get(arrange(elements) ?? { elements }, "o").frameId).toBeNull();
  });

  it("settles: arranging again moves nothing", () => {
    const first = arrange([...base(), made("output", "o", 900, 60, "a"), made("kanban", "k", 4000, 4000, "b")]);
    expect(first).not.toBeNull();
    expect(arrange(first!.elements)).toBeNull();
  });

  it("reports the item among the nodes that moved, for its wires", () => {
    const result = arrange([...base(), made("output", "o", 900, 60, "a")]);
    expect(result!.movedNodeIds.has("o")).toBe(true);
  });
});

describe("what a take-in does around the group", () => {
  it("pushes a neighbour the grown frame now covers out of its way", () => {
    // The group is tidy and short; the output under its agent in the grid makes it taller, over what stood under it.
    const tidy = [terminal("a", 40, 60, { frameId: "g" }), group("g", 0, 0, 40 + NODE_SIZE.terminal.width + 40, 60 + NODE_SIZE.terminal.height + 60)];
    const frame = tidy[1];
    const next = terminal("n", 0, frame.y + frame.height + 20);
    const result = ofGroup([...tidy, made("output", "o", 5000, 5000, "a"), next]);
    expect(get(result, "o").frameId).toBe("g");
    expect(overlap(rect(get(result, "n")), rect(get(result, "g")))).toBe(0);
    expect(rect(get(result, "n"))).not.toEqual(rect(next));
  });

  it("takes into the group asked for only: another group's stranded output is left", () => {
    const elements = [
      ...base(),
      terminal("c", 2000, 60, { frameId: "h" }),
      group("h", 1960, 0, 600, 600),
      made("output", "oa", 900, 60, "a"),
      made("output", "oc", 2700, 60, "c"),
    ];
    const result = ofGroup(elements);
    expect(get(result, "oa").frameId).toBe("g");
    expect(get(result, "oc").frameId).toBeNull();
    // The canvas's Arrange lays both out.
    const canvas = ofCanvas(elements);
    expect(get(canvas, "oa").frameId).toBe("g");
    expect(get(canvas, "oc").frameId).toBe("h");
  });

  it("takes nothing into a group whose spawn tree reaches into another frame (it is not laid out)", () => {
    const elements = [...base(), terminal("child", 5100, 5100, { frameId: "h" }), group("h", 5000, 5000, 1000, 1000), made("output", "o", 900, 60, "a")];
    const result = arrangedElements(input(elements, { only: ["g"], parentOf: (id) => (id === "child" ? "a" : null) }));
    expect(get(result ?? { elements }, "o").frameId).toBeNull();
  });
});
