// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { groupInfoOf, type Rect } from "@/canvas/groups";
import { createNodeElement, nodeLink, type NodeKind } from "@/canvas/nodeElement";
import { arrangedElements } from "./arrange";
import { anchorsOf, isKeptOut, strandedItems, withKeptOutMarked } from "./attachments";
import { withGroupItemsKept } from "./groupItemsWatch";
import { NODE_GAP } from "./groupLayout";
import { withLinkGroup } from "./linkGroup";
import { groupingOf, withNewGroup } from "./selectionGroup";

vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { IMMEDIATELY: "i", NEVER: "n" },
  newElementWith: (e: { version: number }, patch: object) => ({ ...e, ...patch, version: e.version + 1 }),
}));

/**
 * Every output and board an agent made is a member of its agent's group frame: it joins when the agent is grouped
 * ("Group", a link, the family group at a first sub-agent, a drop into a frame), the frame holds it, and it moves with
 * the frame. One the user took out of the frame stays out when the agents are grouped again.
 */

const node = (kind: NodeKind, id: string, x: number, y: number, fields: object = {}) => {
  const base = createNodeElement(kind, { x: 0, y: 0 }) as unknown as ExcalidrawElement;
  return { ...base, id, x, y, link: nodeLink(kind, id), customData: { ...base.customData, ...fields } } as ExcalidrawElement;
};
const terminal = (id: string, x: number, y: number) => node("terminal", id, x, y);
/** An output or a board `agent` made (`attachedTo`, as open_board marks a board). */
const made = (kind: "output" | "kanban", id: string, x: number, y: number, agent: string, extra: object = {}) => node(kind, id, x, y, { attachedTo: agent, ...extra });

const rect = (e: Rect): Rect => ({ x: e.x, y: e.y, width: e.width, height: e.height });
const inside = (inner: Rect, outer: Rect) => inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
const get = (elements: readonly ExcalidrawElement[], id: string) => elements.find((e) => e.id === id)!;
const kept = (e: ExcalidrawElement) => ({ ...e, customData: { ...e.customData, keptOut: true } }) as ExcalidrawElement;
/** What Excalidraw does when the user drags a frame: its children move with it. */
const dragFrame = (elements: readonly ExcalidrawElement[], frameId: string, dx: number, dy: number) =>
  elements.map((e) => (e.id === frameId || e.frameId === frameId ? ({ ...e, x: e.x + dx, y: e.y + dy } as ExcalidrawElement) : e));
/** What Excalidraw does when the user drops an element outside its frame: it is no longer the frame's child. */
const dragOut = (elements: readonly ExcalidrawElement[], id: string, x: number, y: number) =>
  elements.map((e) => (e.id === id ? ({ ...e, x, y, frameId: null, version: e.version + 1 } as ExcalidrawElement) : e));

const [A, B] = [terminal("a", 0, 0), terminal("b", 1120, 0)];

describe("Group on a selection: the outputs and boards its agents made join the group", () => {
  it("takes an output shown before the agents were grouped, however far it stands: beside its agent, in the frame, held by it", () => {
    const grouping = groupingOf([A, B, made("output", "o", 6000, 3000, "a")], ["a", "b"]);
    expect(grouping.blocked).toBeNull();
    const result = withNewGroup([A, B, made("output", "o", 6000, 3000, "a")], grouping.members, "norse");
    const frame = result.frame;
    const output = get(result.elements, "o");
    expect(output.frameId).toBe(frame.id);
    expect(inside(rect(output), rect(get(result.elements, frame.id)))).toBe(true);
    expect(output.x).toBe(A.x + A.width + NODE_GAP);
    // The frame is not stretched across the canvas to where it stood.
    expect(get(result.elements, frame.id).width).toBeLessThan(6000);
    expect(result.elements[result.elements.length - 1].id).toBe(frame.id);
  });

  it("takes an output standing right of the rightmost agent, past the box of the terminals, the frame grown to hold it", () => {
    const beside = made("output", "o", B.x + B.width + NODE_GAP, B.y, "b");
    const result = withNewGroup([A, B, beside], groupingOf([A, B, beside], ["a", "b"]).members, "norse");
    const frame = get(result.elements, result.frame.id);
    expect(get(result.elements, "o").frameId).toBe(frame.id);
    expect(inside(rect(get(result.elements, "o")), rect(frame))).toBe(true);
  });

  it("takes a board an agent opened (open_board) before \"Group\", as it takes an output", () => {
    const board = made("kanban", "k", -4000, 900, "b");
    const result = withNewGroup([A, B, board], groupingOf([A, B, board], ["a", "b"]).members, "norse");
    const frame = get(result.elements, result.frame.id);
    expect(get(result.elements, "k").frameId).toBe(frame.id);
    expect(inside(rect(get(result.elements, "k")), rect(frame))).toBe(true);
  });

  it("leaves alone what no member made, and an output the user took out of its agent's frame", () => {
    const strangers = made("output", "other", 5000, 0, "elsewhere");
    const out = kept(made("output", "out", 6000, 0, "a"));
    const elements = [A, B, strangers, out, terminal("elsewhere", 5200, 900)];
    const result = withNewGroup(elements, groupingOf(elements, ["a", "b"]).members, "norse");
    for (const id of ["other", "out"]) expect([get(result.elements, id).frameId, get(result.elements, id).x], id).toEqual([null, get(elements, id).x]);
  });

  it("gives an output standing in the box, or picked with the agents, back its place in the group for good", () => {
    const reached = kept(made("output", "o", 736, 0, "a"));
    const result = withNewGroup([A, B, reached], groupingOf([A, B, reached], ["a", "b"]).members, "norse");
    expect(get(result.elements, "o").frameId).toBe(result.frame.id);
    expect(isKeptOut(get(result.elements, "o"))).toBe(false);
  });

  it("moves with the frame when the group is dragged, and stays in it through the group's Arrange", () => {
    const elements = [A, B, made("output", "o", 6000, 3000, "a")];
    const grouped = withNewGroup(elements, groupingOf(elements, ["a", "b"]).members, "norse");
    const frameId = grouped.frame.id;
    const dragged = dragFrame(grouped.elements, frameId, 700, 300);
    const offset = (scene: readonly ExcalidrawElement[]) => ({ x: get(scene, "o").x - get(scene, frameId).x, y: get(scene, "o").y - get(scene, frameId).y });
    expect(offset(dragged)).toEqual(offset(grouped.elements));
    expect(get(dragged, "o").frameId).toBe(frameId);
    const arranged = arrangedElements({ elements: grouped.elements, parentOf: () => null, isMinimized: () => false, attachedTo: anchorsOf(grouped.elements), only: [frameId], layout: "row", clearTreeMarks: true });
    expect(arranged).not.toBeNull();
    const after = arranged!.elements;
    expect(get(after, "o").frameId).toBe(frameId);
    expect(inside(rect(get(after, "o")), rect(get(after, frameId)))).toBe(true);
  });
});

describe("a link between two agents: the outputs and boards they made join the group", () => {
  const options = { pantheon: () => "norse", parentOf: () => null, isManager: () => false, missionGroups: new Set<string>() };

  it("makes the group around both, each one's output and board members of its frame, one the user took out left out", () => {
    const elements = [A, B, made("output", "o", 6000, 3000, "a"), made("kanban", "k", -4000, 900, "b"), kept(made("output", "out", 7000, 0, "b"))];
    const { elements: next, outcome } = withLinkGroup(elements, "a", "b", options);
    expect(outcome.kind).toBe("grouped");
    const frame = next.find((e) => groupInfoOf(e) !== null)!;
    for (const id of ["o", "k"]) {
      expect(get(next, id).frameId, id).toBe(frame.id);
      expect(inside(rect(get(next, id)), rect(frame)), id).toBe(true);
    }
    expect(get(next, "out").frameId).toBeNull();
  });

  it("brings the output of an agent that joins a group in with it, except one the user took out", () => {
    const first = withNewGroup([A, B], [A, B], "norse");
    const c = terminal("c", 0, 2000);
    const elements = [...first.elements.slice(0, -1), c, made("output", "o", 6000, 3000, "c"), kept(made("output", "out", 7000, 0, "c")), first.frame];
    const { elements: next, outcome } = withLinkGroup(elements, "a", "c", options);
    expect(outcome).toMatchObject({ kind: "grouped", groupId: first.frame.id });
    expect(get(next, "o").frameId).toBe(first.frame.id);
    expect(get(next, "out").frameId).toBeNull();
  });
});

describe("what the user drags out of a group stays out", () => {
  const grouped = () => {
    const elements = [A, B, made("output", "o", 736, 0, "a"), made("kanban", "k", 1900, 0, "b")];
    return withNewGroup(elements, groupingOf(elements, ["a", "b"]).members, "norse");
  };

  it("marks an output taken out of its agent's frame while the agent stays in it, and no regrouping pulls it back", () => {
    const { elements: before, frame } = grouped();
    expect(get(before, "o").frameId).toBe(frame.id);
    const after = dragOut(before, "o", 9000, 9000);
    const marked = withGroupItemsKept(before, after);
    expect(isKeptOut(get(marked, "o"))).toBe(true);
    expect(get(marked, "k").frameId).toBe(frame.id);
    // Group again: the frame goes (Ungroup), the agents are grouped as the user selects them.
    const ungrouped = marked.filter((e) => e.id !== frame.id).map((e) => (e.frameId === frame.id ? ({ ...e, frameId: null } as ExcalidrawElement) : e));
    const again = withNewGroup(ungrouped, groupingOf(ungrouped, ["a", "b"]).members, "norse");
    expect(get(again.elements, "o").frameId).toBeNull();
    expect([get(again.elements, "o").x, get(again.elements, "o").y]).toEqual([9000, 9000]);
    expect(get(again.elements, "k").frameId).toBe(again.frame.id);
    // …and it is still marked when the agents are linked into a group instead.
    const linked = withLinkGroup(ungrouped, "a", "b", { pantheon: () => "norse", parentOf: () => null, isManager: () => false, missionGroups: new Set() });
    expect(get(linked.elements, "o").frameId).toBeNull();
  });

  it("does not mark an item that leaves with its agent (Remove from group, Ungroup, closing)", () => {
    const { elements: before, frame } = grouped();
    const both = before.map((e) => (e.id === "a" || e.id === "o" ? ({ ...e, frameId: null } as ExcalidrawElement) : e));
    expect(withKeptOutMarked(before, both)).toBe(both);
    const gone = before.filter((e) => e.id !== frame.id).map((e) => (e.frameId === frame.id ? ({ ...e, frameId: null } as ExcalidrawElement) : e));
    expect(withKeptOutMarked(before, gone)).toBe(gone);
  });

  it("clears the mark when the item is back in its agent's frame", () => {
    const { elements: before, frame } = grouped();
    const out = withGroupItemsKept(before, dragOut(before, "o", 9000, 9000));
    const back = out.map((e) => (e.id === "o" ? ({ ...e, frameId: frame.id, version: e.version + 1 } as ExcalidrawElement) : e));
    expect(isKeptOut(get(withKeptOutMarked(out, back), "o"))).toBe(false);
  });

  it("reports an unmarked output in no frame as stranded, and a marked one not", () => {
    const elements = [A, B, made("output", "o", 6000, 0, "a"), kept(made("output", "out", 7000, 0, "a")), made("output", "x", 8000, 0, "zzz")];
    expect(strandedItems(elements, new Set(["a", "b"])).map((e) => e.id)).toEqual(["o"]);
  });
});

describe("an agent dropped into a group brings in the outputs and boards it made before", () => {
  it("places them beside it in the group, the frame grown to hold them", () => {
    const [c, d] = [terminal("c", 0, 0), terminal("d", 1120, 0)];
    const group = withNewGroup([c, d], [c, d], "norse");
    const loose = terminal("e", 0, 2400);
    const before = [...group.elements.slice(0, -1), loose, made("output", "o", 5000, 2400, "e"), kept(made("output", "out", 6000, 2400, "e")), group.frame];
    const dropped = before.map((e) => (e.id === "e" ? ({ ...e, x: 20, y: 300, frameId: group.frame.id, version: e.version + 1 } as ExcalidrawElement) : e));
    const after = withGroupItemsKept(before, dropped);
    const frame = get(after, group.frame.id);
    expect(get(after, "o").frameId).toBe(frame.id);
    expect(inside(rect(get(after, "o")), rect(frame))).toBe(true);
    expect(get(after, "out").frameId).toBeNull();
    // Nothing to do when nothing was dropped.
    expect(withGroupItemsKept(before, before)).toBe(before);
  });
});
