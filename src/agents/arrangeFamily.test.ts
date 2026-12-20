import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExcalidrawArrowElement, ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { arrangedLayoutOf, type Rect } from "@/canvas/groups";
import { NODE_SIZE, nodeKindOf } from "@/canvas/nodeElement";
import { foldedIn, isFoldedIn, stripHeight, stripMarkOf, stripPlaceOf } from "@/canvas/strips";
import { noteLinkOf, notesClearOfNodes, noteSpotFor, settleNotes } from "@/nodes/note/link";
import { boxOfElements, drawingMembers } from "@/canvas/drawings";
import { nestFrameAround } from "@/canvas/nests";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { withDrawingPlaced, withItemPlaced } from "./agentWork";
import { arrangeWorkspace } from "./arrangeCanvas";
import { arrangeRecords, arrangeScene, FAMILY, FINISHED, LEAD, LOOSE, MADE, MEMBERS, NOTES, PAIR, SUBS } from "./arrangeFixture";
import { ARRANGE_LAYOUTS, columnHeightsOf, type ArrangeLayout } from "./arrangeLayout";
import { familiesSettled, familiesToFold, withFamilyLaidOut, withStraysOut, withStripMoved, withStripOpen, withWiresSettled } from "./families";
import { withGroupsFitted } from "./groupFit";
import { withGroupItemsKept } from "./groupItemsWatch";
import { COLUMN_GAP, GROUP_GAP, MAX_ROWS, NODE_GAP, overlap } from "./groupLayout";
import { withNestsKept, withNewNest } from "./nests";
import { spawnLayoutOf } from "./spawnTree";
import { isHiddenWire, isWire, wireFlagsOf } from "./wires";

/**
 * A family's group under every layout of Arrange (the user, 2026-12-20: "the hidden traces, groups agents get fucked up when
 * i arrage to anythong other than tree", and "quick notes should not count as an element it and its agent are 1 component"):
 * its finished agents stay in their strip, its repeated lines undrawn, and a quick note is one thing with its terminal. Through
 * `arrangeWorkspace`, then what the app runs on every scene it writes.
 */

vi.mock("@/ipc/db", () => ({ getSetting: vi.fn(), setSetting: vi.fn().mockResolvedValue(undefined), saveNode: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { NEVER: "never", IMMEDIATELY: "immediately" },
  newElementWith: (e: object, patch: object) => ({ ...e, ...patch }),
}));
type Scene = readonly ExcalidrawElement[];
let scene: Scene = [];
const write = vi.fn((next: Scene) => void (scene = next));
vi.mock("./sceneAccess", () => ({ sceneAccess: () => ({ shown: false, elements: () => scene, write }) }));

const get = (of: Scene, id: string) => of.find((e) => e.id === id && !e.isDeleted)!;
const rect = (e: Rect): Rect => ({ x: Math.round(e.x), y: Math.round(e.y), width: Math.round(e.width), height: Math.round(e.height) });
const nodes = (of: Scene) => of.filter((e) => !e.isDeleted && nodeKindOf(e) !== null);
const rects = (of: Scene) => Object.fromEntries(of.filter((e) => !e.isDeleted && !isWire(e)).map((e) => [e.id, rect(e)]));
const folded = (of: Scene) => foldedIn(of, LEAD).map((e) => e.id);
const hidden = (of: Scene) => of.filter((e) => !e.isDeleted && isWire(e) && isHiddenWire(e)).map((e) => e.id).sort();
const edit = (of: Scene, id: string, fields: Partial<ExcalidrawElement>) => of.map((e) => (e.id === id ? ({ ...e, ...fields } as ExcalidrawElement) : e));
const payload = (id: string, fields: Record<string, unknown>) =>
  nodesStore.setState((s) => ({ nodes: { ...s.nodes, [id]: { ...s.nodes[id], payload: { ...s.nodes[id].payload, ...fields } } as never } }));

/** The canvas as it is opened: the strip formed, the repeated lines undrawn. */
const opened = () => familiesSettled(arrangeScene());
/** `from` arranged as the user does, and what the app then makes of it: the wires' upkeep. Null when nothing moved. */
function arranged(from: Scene, layout: ArrangeLayout, only?: readonly string[]): Scene | null {
  scene = from;
  return arrangeWorkspace("w", { layout, only, undoable: true }) ? withWiresSettled(scene) : null;
}

/** What has to hold whatever the layout (see the top of this file). `start`: the canvas before. */
function sound(after: Scene, start: Scene) {
  // Who is folded stays so: in one place, out of the pointer's way, in the group.
  const strip = folded(after);
  expect(strip).toEqual(folded(start));
  for (const id of strip) expect([rect(get(after, id)), get(after, id).locked, get(after, id).frameId], id).toEqual([rect(get(after, strip[0])), true, FAMILY]);
  // No two things on each other: the strip is one.
  const shown = nodes(after).filter((e) => !isFoldedIn(e) || e.id === strip[0]);
  shown.forEach((a, i) => shown.slice(i + 1).forEach((b) => expect(overlap(a, b), `${a.id} on ${b.id}`).toBe(0)));
  // Each quick note where it stood from its terminal.
  for (const [id, host] of Object.entries(NOTES)) {
    const [note, link] = [get(after, id), noteLinkOf(get(after, id))!];
    expect(link, id).toEqual(noteLinkOf(get(start, id)));
    if (!isFoldedIn(note)) expect({ x: note.x, y: note.y }, id).toEqual(noteSpotFor(link, get(after, host)));
  }
  // Each group holds its own, their notes with them, and nothing else; no two groups on each other.
  const inside = (e: Rect, f: Rect) => e.x >= f.x - 0.5 && e.y >= f.y - 0.5 && e.x + e.width <= f.x + f.width + 0.5 && e.y + e.height <= f.y + f.height + 0.5;
  for (const [frameId, members] of Object.entries(MEMBERS)) {
    const frame = get(after, frameId);
    const own = new Set([...members, ...Object.keys(NOTES).filter((id) => members.includes(NOTES[id]))]);
    for (const e of shown) {
      if (own.has(e.id)) expect(inside(e, frame), `${e.id} in ${frameId}`).toBe(true);
      else expect(overlap(e, frame), `${e.id} under ${frameId}`).toBe(0);
    }
    for (const id of members) expect(get(after, id).frameId, id).toBe(frameId);
  }
  expect(overlap(get(after, FAMILY), get(after, PAIR))).toBe(0);
  // The same lines undrawn, none gone, and those drawn end on their nodes.
  expect(hidden(after)).toEqual(hidden(start));
  expect(after.filter((e) => !e.isDeleted && isWire(e))).toHaveLength(start.filter(isWire).length);
  for (const wire of after.filter((e): e is ExcalidrawArrowElement => isWire(e) && !isHiddenWire(e))) {
    const ends = [wire.points[0], wire.points[wire.points.length - 1]];
    [wire.startBinding!, wire.endBinding!].forEach(({ elementId }, i) => {
      const { x, y, width, height } = get(after, elementId);
      expect(overlap({ x: wire.x + ends[i][0] - 6, y: wire.y + ends[i][1] - 6, width: 12, height: 12 }, { x, y, width, height }), `${wire.id} off ${elementId}`).toBeGreaterThan(0);
    });
  }
  // Nothing left for the app's own passes to move.
  expect(withStraysOut(after)).toBe(after);
  expect(familiesToFold(after)).toEqual([]);
  expect(settleNotes(after)).toBe(after);
  expect(notesClearOfNodes(after)).toBe(after);
  expect(withGroupItemsKept(after, after)).toBe(after);
  expect(rects(familiesSettled(after))).toEqual(rects(after));
}

/** The lines of an arranged group drawn clear: none along the inside of a node's edge (right behind one is the router's last resort), nor out of the group that holds both its ends. */
function clear(after: Scene) {
  const inside = (e: Rect, f: Rect) => e.x >= f.x && e.y >= f.y && e.x + e.width <= f.x + f.width && e.y + e.height <= f.y + f.height;
  const shown = nodes(after).filter((e) => !isFoldedIn(e));
  for (const wire of after.filter((e): e is ExcalidrawArrowElement => isWire(e) && !isHiddenWire(e))) {
    const [from, to] = [wire.startBinding!.elementId, wire.endBinding!.elementId].map((id) => get(after, id));
    const home = from.frameId && from.frameId === to.frameId ? get(after, from.frameId) : null;
    const points = wire.points.map(([x, y]) => ({ x: wire.x + x, y: wire.y + y }));
    points.slice(1).forEach((b, i) => {
      const a = points[i];
      const run = { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), width: Math.abs(a.x - b.x) || 0.01, height: Math.abs(a.y - b.y) || 0.01 };
      if (home) expect(inside(run, home), `${wire.id} out of ${home.id}`).toBe(true);
      for (const e of shown) {
        if (overlap(run, e) === 0 || overlap(from, e) > 0 || overlap(to, e) > 0) continue;
        const edge = run.width < 1 ? Math.min(run.x - e.x, e.x + e.width - run.x) : Math.min(run.y - e.y, e.y + e.height - run.y);
        expect(edge, `${wire.id} along ${e.id}`).toBeGreaterThan(24);
      }
    });
  }
}

beforeEach(() => {
  nodesStore.setState({ nodes: arrangeRecords() as never });
  terminalStatusStore.setState({ statuses: {} });
  agentActivityStore.setState({ activities: {} });
  write.mockClear();
});

it("starts from a canvas with two agents in the strip and five lines undrawn", () => {
  const start = opened();
  expect(folded(start)).toEqual([...FINISHED]);
  expect(hidden(start)).toEqual(["w-lead-s4", "w-s1-board", "w-s2-board", "w-s3-board", "w-s4-board"]);
  sound(start, start);
});

const WAYS: [string, readonly string[] | undefined][] = [
  ["the group", [FAMILY]],
  ["one of its agents picked", ["s2"]],
  ["the whole canvas", undefined],
];
const LAYOUTS = ARRANGE_LAYOUTS.filter((layout) => layout !== "tree");

describe.each(WAYS)("arranging %s", (_what, only) => {
  it.each(ARRANGE_LAYOUTS)("as %s keeps the group's agents, its strip, its undrawn lines and the quick notes together", (layout) => {
    const start = opened();
    const after = arranged(start, layout, only) ?? start;
    sound(after, start);
    clear(after);
    // Again: nothing moves.
    expect(arranged(after, layout, only)).toBeNull();
  });

  it.each(LAYOUTS)("as %s, then as a tree, and back", (layout) => {
    const start = opened();
    const tree = arranged(start, "tree", only) ?? start;
    const there = arranged(start, layout, only)!;
    const back = arranged(there, "tree", only) ?? there;
    sound(back, start);
    // The family's own layout is one whichever way it is reached. What a wide layout pushed away stays there.
    if (only?.[0] === FAMILY) for (const id of [FAMILY, ...MEMBERS[FAMILY], "n-lead", "n-s1", "n-s3"]) expect(rect(get(back, id)), id).toEqual(rect(get(tree, id)));
    sound(arranged(back, layout, only) ?? back, start);
  });

  it.each(LAYOUTS)("as %s is one write, of copies: an undo has all of it back", (layout) => {
    const start = opened();
    const was = structuredClone(start);
    arranged(start, layout, only);
    expect(write).toHaveBeenCalledTimes(1);
    expect(start).toEqual(was);
  });
});

describe.each(LAYOUTS)("the cells of a family's group arranged as %s", (layout) => {
  /** What takes a cell: everything shown but the quick notes and the strip. */
  const CELLS = [LEAD, ...SUBS.filter((id) => !(FINISHED as readonly string[]).includes(id)), ...Object.keys(MADE)];
  const cells = (after: Scene) => {
    const columns = new Map<number, string[]>();
    for (const id of CELLS) columns.set(rect(get(after, id)).x, [...(columns.get(rect(get(after, id)).x) ?? []), id]);
    return [...columns].sort(([a], [b]) => a - b).map(([, ids]) => ids.sort((a, b) => get(after, a).y - get(after, b).y));
  };

  it("are its agents and what they made: none for a quick note, nor for who is folded, whose strip closes the group", () => {
    const after = arranged(opened(), layout, [FAMILY])!;
    expect(arrangedLayoutOf(get(after, FAMILY))).toBe(layout);
    const columns = cells(after);
    expect(columns.map((c) => c.length)).toEqual(columnHeightsOf(CELLS.length, layout, MAX_ROWS));
    const foot = Math.max(...CELLS.map((id) => get(after, id).y + get(after, id).height));
    expect(get(after, FINISHED[0]).y).toBeGreaterThan(foot);
    // A note widens its terminal's cell: what stands next is clear of both.
    columns.slice(1).forEach((column, i) => {
      const ids = [...columns[i], ...Object.keys(NOTES).filter((id) => columns[i].includes(NOTES[id]))];
      expect(get(after, column[0]).x).toBeCloseTo(Math.max(...ids.map((id) => get(after, id).x + get(after, id).width)) + COLUMN_GAP);
    });
  });

  it("are the same with the quick notes as without, but for the room they take", () => {
    const order = (after: Scene) => cells(after);
    const bare = opened().filter((e) => nodeKindOf(e) !== "note");
    expect(order(arranged(opened(), layout, [FAMILY])!)).toEqual(order(arranged(bare, layout, [FAMILY])!));
  });

  it("stay when the strip is opened and folded, and when one more agent finishes", () => {
    const after = arranged(opened(), layout, [FAMILY])!;
    const open = withWiresSettled(withStripOpen(after, LEAD, true)!);
    expect(get(open, FINISHED[0]).height).toBe(stripHeight(2, true, get(open, FINISHED[0]).width));
    expect(stripMarkOf(get(open, LEAD))?.open).toBe(true);
    for (const id of CELLS) expect(rect(get(open, id)), id).toEqual(rect(get(after, id)));
    sound(open, after);
    expect(rects(withStripOpen(open, LEAD, false)!)).toEqual(rects(after));

    payload("s5", { minimized: true, lastReport: { status: "done", summary: "x" } });
    const more = withWiresSettled(familiesSettled(edit(after, "s5", { width: 280, height: 68 })));
    expect(folded(more)).toEqual([...FINISHED, "s5"]);
    expect(arrangedLayoutOf(get(more, FAMILY))).toBe(layout);
    sound(more, more);
  });

  it("make room for one that is given new work, out of the strip at its own size, its quick note with it", () => {
    payload("s5", { minimized: true, lastReport: { status: "done", summary: "x" } });
    const after = arranged(familiesSettled(edit(arrangeScene(), "s5", { width: 280, height: 68 })), layout, [FAMILY])!;
    expect(folded(after)).toHaveLength(3);
    payload("s3", { minimized: undefined, lastReport: undefined });
    const next = withWiresSettled(spawnLayoutOf(edit(after, "s3", NODE_SIZE.terminal), "s3")!);
    expect(folded(next)).toEqual(["s4", "s5"]);
    expect(get(next, "s3")).toMatchObject({ ...NODE_SIZE.terminal, locked: false });
    expect(get(next, "n-s3")).toMatchObject({ ...NODE_SIZE.note, locked: false });
    expect(arrangedLayoutOf(get(next, FAMILY))).toBe(layout);
    sound(next, next);
    // The other one too: a strip of one is none.
    payload("s4", { minimized: undefined, lastReport: undefined });
    const none = withWiresSettled(spawnLayoutOf(edit(next, "s4", NODE_SIZE.terminal), "s4")!);
    expect(folded(none)).toEqual([]);
    expect(get(none, "s5")).toMatchObject({ width: 280, height: 68, locked: false });
    expect(stripMarkOf(get(none, LEAD))).toBeNull();
    sound(none, none);
  });

  it("make room for a quick note an agent writes after, with its agent in its cell", () => {
    const after = arranged(opened(), layout, [FAMILY])!;
    const was = cells(after);
    const n = { ...get(after, "n-s1"), id: "n-s2", customData: { kind: "note", note: { of: "s2", x: "right", dx: 16, y: "top", dy: 0 } } } as unknown as ExcalidrawElement;
    const noted = settleNotes([...after, n]);
    // Null where its cell is wide enough for both already (a board over it).
    const next = withWiresSettled(withFamilyLaidOut(noted, "s2") ?? noted);
    expect(cells(next)).toEqual(was);
    const note = get(next, "n-s2");
    expect({ x: note.x, y: note.y }).toEqual({ x: get(next, "s2").x + NODE_SIZE.terminal.width + 16, y: get(next, "s2").y });
    for (const e of nodes(next)) if (e.id !== note.id) expect(overlap(note, e), e.id).toBe(0);
    expect(withGroupItemsKept(next, next)).toBe(next);
  });

  it("close up when a folded agent closes", () => {
    const after = arranged(opened(), layout, [FAMILY])!;
    const next = withWiresSettled(withGroupsFitted(after, edit(edit(after, "s4", { isDeleted: true }), "w-lead-s4", { isDeleted: true }), null)!);
    expect(folded(next)).toEqual([]);
    expect(get(next, "s3")).toMatchObject({ width: 280, height: 68, locked: false });
    expect(arrangedLayoutOf(get(next, FAMILY))).toBe(layout);
  });

  it("stay when the user drags the strip, which stays where they put it until they arrange again", () => {
    const after = arranged(opened(), layout, [FAMILY])!;
    const right = get(after, FAMILY).x + get(after, FAMILY).width;
    const dragged = withWiresSettled(withStripMoved(after, LEAD, { x: right + 400 - get(after, "s3").x, y: 0 })!);
    expect(rect(get(dragged, "s3"))).toMatchObject({ x: Math.round(right + 400), y: Math.round(get(after, "s3").y) });
    for (const id of CELLS) expect(rect(get(dragged, id)), id).toEqual(rect(get(after, id)));
    sound(dragged, after);
    // Onto an agent: beside it, not over it.
    const onto = withWiresSettled(withStripMoved(after, LEAD, { x: get(after, "s2").x - get(after, "s3").x, y: get(after, "s2").y - get(after, "s3").y })!);
    for (const id of CELLS) expect(rect(get(onto, id)), id).toEqual(rect(get(after, id)));
    sound(onto, after);
    const again = arranged(dragged, layout, [FAMILY])!;
    expect(stripPlaceOf(get(again, LEAD))).toBeNull();
    expect(rect(get(again, "s3"))).toEqual(rect(get(after, "s3")));
  });
});

describe("a group that holds another agent beside the family", () => {
  /** The family with p1 in its group, an agent no one of it opened. */
  const guest = () => {
    const start = arrangeScene().filter((e) => !["p2", PAIR].includes(e.id));
    return familiesSettled(edit(start, "p1", { frameId: FAMILY, x: 1700, y: 60 }));
  };
  it.each(LAYOUTS)("keeps the layout its own Arrange gave it (%s) when the canvas is arranged in another", (layout) => {
    const after = arranged(guest(), layout, [FAMILY])!;
    const size = (of: Scene) => [get(of, FAMILY).width, get(of, FAMILY).height].map(Math.round);
    for (const other of ["row", "column", "grid"] as const) {
      const next = arranged(after, other) ?? after;
      expect(size(next), other).toEqual(size(after));
      expect(arrangedLayoutOf(get(next, FAMILY))).toBe(layout);
      expect(folded(next)).toEqual([...FINISHED]);
    }
  });
});

describe("a group of groups around the family's", () => {
  it.each(LAYOUTS)("as %s, its own Arrange, the family's and the canvas's leave the family whole", (layout) => {
    const made = withNewNest(opened(), [FAMILY, PAIR], "marvel");
    const nest = made.frame.id;
    const start = familiesSettled(withNestsKept(made.elements));
    for (const only of [[nest], [FAMILY], ["s2"], undefined]) {
      const after = arranged(start, layout, only) ?? start;
      sound(after, start);
      expect(rect(get(after, nest)), String(only)).toEqual(rect(nestFrameAround([get(after, FAMILY), get(after, PAIR)])));
      expect(withNestsKept(after)).toBe(after);
      expect(arranged(after, layout, only)).toBeNull();
    }
  });
});

describe.each(LAYOUTS)("what an agent makes in a group arranged as %s", (layout) => {
  const options = { pantheon: () => "marvel", parentOf: (id: string) => ((SUBS as readonly string[]).includes(id) ? LEAD : null), isManager: () => false, missionGroups: new Set<string>() };
  /** Nothing on anything, the group holding its own, and nothing left to lay out; the other group moved only if the family's reaches it. */
  const settled = (next: Scene, after: Scene, box: Rect) => {
    const strip = folded(next);
    expect(strip).toEqual([...FINISHED]);
    const others = nodes(next).filter((e) => (!isFoldedIn(e) || e.id === strip[0]) && rect(e).x + rect(e).y !== box.x + box.y);
    for (const e of others) expect(overlap(box, e), e.id).toBe(0);
    const frame = get(next, FAMILY);
    expect(box.x >= frame.x && box.y >= frame.y && box.x + box.width <= frame.x + frame.width && box.y + box.height <= frame.y + frame.height).toBe(true);
    expect(withGroupItemsKept(next, next)).toBe(next);
    expect(withFamilyLaidOut(next, LEAD)).toBeNull();
    if (overlap(frame, get(after, PAIR)) === 0) expect(rect(get(next, PAIR))).toEqual(rect(get(after, PAIR)));
  };

  it("takes a cell right after it: an output", () => {
    const after = arranged(opened(), layout, [FAMILY])!;
    nodesStore.setState((s) => ({ nodes: { ...s.nodes, more: { workspaceId: "w", kind: "output", payload: { title: "", ui: "", source: "s2", updatedAt: 0 } } } }));
    const output = { ...get(after, "out"), id: "more", frameId: null, boundElements: null, customData: { kind: "output" } } as unknown as ExcalidrawElement;
    const next = withItemPlaced(after, output, "s2", options);
    expect(get(next, "more").frameId).toBe(FAMILY);
    settled(next, after, rect(get(next, "more")));
  });

  it("takes a cell right after it: a drawing", () => {
    const after = arranged(opened(), layout, [FAMILY])!;
    const mark = { dummyplane: { kind: "drawing", drawing: "d", drawnBy: "s2" } };
    const part = (id: string, type: string, width: number, height: number) =>
      ({ id, type, x: 0, y: 0, width, height, angle: 0, groupIds: ["d"], frameId: null, isDeleted: false, locked: false, boundElements: null, version: 1, versionNonce: 1, updated: 1, customData: mark }) as unknown as ExcalidrawElement;
    const next = withDrawingPlaced(after, [part("d-box", "rectangle", 600, 300), part("d-text", "text", 100, 20)], "s2", options)!;
    const members = drawingMembers(next, "d");
    expect(members.map((m) => m.frameId)).toEqual([FAMILY, FAMILY]);
    settled(next, after, boxOfElements(members));
  });
});

describe("an agent in no group and its quick note are one thing", () => {
  const right = (of: Scene, id: string) => get(of, id).x + get(of, id).width;

  it("as close to the next agent as one with no note", () => {
    const [one, other] = LOOSE;
    const after = arranged(opened().filter((e) => [...LOOSE, "n-solo"].includes(e.id)), "row")!;
    expect(get(after, other).x).toBe(right(after, "n-solo") + NODE_GAP);
    expect(get(after, "n-solo").x).toBe(right(after, one) + 16);
    // A group beside it keeps a group's gap.
    const row = arranged(opened(), "row")!;
    const xs = [FAMILY, PAIR, ...LOOSE].map((id) => ({ id, x: get(row, id).x, end: id === "solo" ? right(row, "n-solo") : right(row, id) })).sort((a, b) => a.x - b.x);
    xs.slice(1).forEach((e, i) => expect(e.x, e.id).toBe(xs[i].end + ([FAMILY, PAIR].some((id) => id === e.id || id === xs[i].id) ? GROUP_GAP : NODE_GAP)));
  });

  it("picked with its note, or by its note, is one agent picked", () => {
    const start = opened();
    const whole = rects(arranged(start, "row")!);
    expect(rects(arranged(start, "row", ["solo", "n-solo"])!)).toEqual(whole);
    expect(rects(arranged(start, "row", ["n-solo"])!)).toEqual(whole);
    // In a group: the group.
    const group = rects(arranged(start, "row", [FAMILY])!);
    expect(rects(arranged(start, "row", ["s1", "n-s1"])!)).toEqual(group);
    expect(rects(arranged(start, "row", ["n-s1"])!)).toEqual(group);
  });
});

describe("a parent's quick note in its family's layout", () => {
  it("stands straight under it, before what it made", () => {
    const start = opened();
    const [lead, note, board] = [LEAD, "n-lead", "board"].map((id) => get(start, id));
    expect(note.x).toBe(lead.x);
    expect(note.y - (lead.y + lead.height)).toBe(40);
    expect(board.y).toBeGreaterThan(note.y + note.height);
    expect(wireFlagsOf(get(start, "w-lead-board")).under).toBe(true);
  });

  it("left under all its parent made by a group saved before, comes back beside it with the group's Arrange", () => {
    const start = opened();
    const { note } = get(start, "n-lead").customData as { note: object };
    const far = settleNotes(edit(start, "n-lead", { customData: { ...get(start, "n-lead").customData, note: { ...note, dy: 1100 } } }));
    for (const layout of LAYOUTS) {
      const after = arranged(far, layout, [FAMILY])!;
      expect([get(after, "n-lead").x, get(after, "n-lead").y], layout).toEqual([get(after, LEAD).x + NODE_SIZE.terminal.width + 16, get(after, LEAD).y]);
    }
  });
});
