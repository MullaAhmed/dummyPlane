import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExcalidrawArrowElement, ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { withArrangedLayout, withGroupFolded } from "@/canvas/groups";
import { createNodeElement } from "@/canvas/nodeElement";
import { TIMELINE_ROOM } from "@/canvas/overlay/timeline";
import { NOTE_GAP } from "@/nodes/note/link";
import { nodesStore } from "@/store/nodes";
import { familiesSettled, inFamilyGroup, withFamilyLaidOut, withWiresAtRest } from "./families";
import { isByHand, standsByHand } from "./familyLayout";
import { BOARD, FRAME, GRANDKIDS, KIDS, messyFamily, messyRecords, NOTE, openerOf, ROOT, SUBS } from "./familyFixture";
import { GROUP_GAP, NODE_GAP, overlap, PADDING, PADDING_BOTTOM, PADDING_TOP, ROW_GAP } from "./groupLayout";
import { isPinned } from "./spawnLayout";
import { agentLinksOf, boardLinksOf, createWire, isHiddenWire, unformedWires, withBoardLink, withWire } from "./wires";

vi.mock("@/ipc/db", () => ({ getSetting: vi.fn(), setSetting: vi.fn().mockResolvedValue(undefined), saveNode: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { NEVER: "never", IMMEDIATELY: "immediately" },
  newElementWith: (e: object, patch: object) => ({ ...e, ...patch }),
}));

type Scene = readonly ExcalidrawElement[];
const get = (scene: Scene, id: string) => scene.find((e) => e.id === id)!;
const near = (n: number) => Math.round(n * 100) / 100;
const at = (scene: Scene, id: string) => ({ x: near(get(scene, id).x), y: near(get(scene, id).y) });
const spot = (x: number, y: number) => ({ x: near(x), y: near(y) });
const wires = (scene: Scene) => scene.filter((e): e is ExcalidrawArrowElement => e.type === "arrow" && !e.isDeleted);
const drawn = (scene: Scene) => wires(scene).filter((w) => w.opacity > 0).map((w) => w.id);
const corners = (wire: ExcalidrawArrowElement) => wire.points.map(([x, y]) => ({ x: wire.x + x, y: wire.y + y }));
/** Every node and note of the family, none over another, all inside the frame's padding. */
const tidy = (scene: Scene, ids: readonly string[] = [ROOT, BOARD, NOTE, ...SUBS]) => {
  ids.forEach((a, i) => ids.slice(i + 1).forEach((b) => expect(overlap(get(scene, a), get(scene, b)), `${a} ${b}`).toBe(0)));
  const frame = get(scene, FRAME);
  const boxes = ids.map((id) => get(scene, id));
  expect(Math.min(...boxes.map((b) => b.x))).toBeCloseTo(frame.x + PADDING);
  expect(Math.min(...boxes.map((b) => b.y))).toBeCloseTo(frame.y + PADDING_TOP);
  expect(Math.max(...boxes.map((b) => b.x + b.width))).toBeCloseTo(frame.x + frame.width - PADDING);
  expect(Math.max(...boxes.map((b) => b.y + b.height))).toBeCloseTo(frame.y + frame.height - PADDING_BOTTOM);
};
const moved = (scene: Scene, id: string, fields: Partial<ExcalidrawElement>) => scene.map((e) => (e.id === id ? ({ ...e, ...fields } as ExcalidrawElement) : e));
const node = (kind: "output" | "terminal" | "kanban", id: string, fields: Partial<ExcalidrawElement>) =>
  ({ ...(createNodeElement(kind, { x: 0, y: 0 }) as unknown as ExcalidrawElement), id, ...fields }) as ExcalidrawElement;

/** Between a parent and its quick note under it: its frieze of steps, then a note's air. */
const UNDER = TIMELINE_ROOM + NOTE_GAP;

const WORKING = ["k3", "k7"];
const CARDS = SUBS.filter((id) => !WORKING.includes(id));

beforeEach(() => {
  // Shrunk to their cards by hand, not finished: none folds (./familyStrip.test.ts for those).
  nodesStore.setState({ nodes: messyRecords([], "w", CARDS) as never });
});

describe("the user's group of 2026-12-17, opened again", () => {
  const before = messyFamily(WORKING);

  it("holds nineteen lines for nine sub-agents, five of them pinned in rows by the layout that gave way", () => {
    expect(wires(before)).toHaveLength(19);
    expect(before.filter(isPinned).map((e) => e.id)).toEqual(["k1", "k2", "k3", "k4", "k5"]);
    expect(standsByHand(SUBS.map((id) => get(before, id)))).toEqual(new Set());
  });

  it("comes out as a tree: the parent where it stands, its note and its board under it, its sub-agents in one column, theirs in the next", () => {
    const after = familiesSettled(before);
    expect(at(after, ROOT)).toEqual(at(before, ROOT));
    const root = get(after, ROOT);
    // The note straight under its parent, the two one thing (the user, 2026-12-20), then what the parent made.
    const [note, board] = [get(after, NOTE), get(after, BOARD)];
    expect(at(after, NOTE)).toEqual(spot(root.x, root.y + root.height + UNDER));
    expect(at(after, BOARD)).toEqual(spot(root.x, note.y + note.height + ROW_GAP));
    // Right of the board too, which is wider than the parent: the trunk runs down clear of it.
    const column = board.x + board.width + GROUP_GAP;
    expect(new Set(KIDS.map((id) => get(after, id).x))).toEqual(new Set([column]));
    expect(get(after, KIDS[0]).y).toBe(root.y);
    expect(KIDS.map((id) => get(after, id).y)).toEqual([...KIDS.map((id) => get(after, id).y)].sort((a, b) => a - b));
    expect(new Set(GRANDKIDS.map((id) => get(after, id).x)).size).toBe(1);
    expect(get(after, GRANDKIDS[0]).x).toBeGreaterThan(column);
    tidy(after);
    expect(after.filter((e) => isPinned(e) || isByHand(e))).toEqual([]);
  });

  it("draws one line per agent, on one trunk, none to the board but the parent's, and what two of them said to each other", () => {
    const after = familiesSettled(before);
    expect(drawn(after)).toEqual(["w-root-board", ...SUBS.map((id) => `w-${id}`), "w-k6-k3", "w-k7-k1"]);
    const lines = KIDS.map((id) => corners(get(after, `w-${id}`) as ExcalidrawArrowElement));
    // Out of one point, turning in one channel, into the middle of each one's side.
    expect(new Set(lines.map(([first]) => `${first.x} ${first.y}`)).size).toBe(1);
    expect(new Set(lines.map(([, turn]) => Math.round(turn.x))).size).toBe(1);
    KIDS.forEach((id, i) => expect(lines[i][lines[i].length - 1].y).toBeCloseTo(get(after, id).y + get(after, id).height / 2, 0));
    // Straight down to the board.
    const down = corners(get(after, "w-root-board") as ExcalidrawArrowElement);
    expect(down).toHaveLength(2);
    expect(down[0].x).toBeCloseTo(down[1].x, 3);
  });

  it("keeps every link it no longer draws, out of the pointer's way", () => {
    const after = familiesSettled(before);
    const hidden = wires(after).filter(isHiddenWire);
    expect(hidden.map((w) => w.id)).toEqual(KIDS.map((id) => `w-${id}-board`));
    for (const wire of hidden) expect({ opacity: wire.opacity, locked: wire.locked, deleted: wire.isDeleted }, wire.id).toEqual({ opacity: 0, locked: true, deleted: false });
    for (const id of SUBS) expect(boardLinksOf(after, id), id).toEqual(boardLinksOf(before, id));
    for (const id of [ROOT, ...SUBS]) expect(new Set(agentLinksOf(after, id).map((l) => l.peerId)), id).toEqual(new Set(agentLinksOf(before, id).map((l) => l.peerId)));
  });

  it("is settled: laying it out again changes nothing, nor does the wires' upkeep", () => {
    const after = familiesSettled(before);
    expect(familiesSettled(after)).toBe(after);
    expect(withWiresAtRest(after)).toBe(after);
    expect(unformedWires(after)).toEqual([]);
    for (const id of [ROOT, ...SUBS]) expect(withFamilyLaidOut(after, id), id).toBeNull();
  });
});

describe("which lines are drawn", () => {
  it("draws a link to a board the parent is not wired to, however it was made, and the parent's own again once it goes", () => {
    const after = familiesSettled(messyFamily(WORKING));
    const other = node("kanban", "other", { x: -2000, y: 0 });
    const linked = withWiresAtRest(withBoardLink([...after, other], "k3", "other"));
    const byHand = wires(linked).find((w) => w.endBinding?.elementId === "other")!;
    expect(byHand.opacity).toBe(100);
    expect(isHiddenWire(byHand)).toBe(false);
    // The parent's link cut: each sub-agent's says something no other line does again.
    const cut = withWiresAtRest(moved(after, "w-root-board", { isDeleted: true }));
    expect(drawn(cut)).toEqual(expect.arrayContaining(KIDS.map((id) => `w-${id}-board`)));
    for (const id of KIDS) expect(get(cut, `w-${id}-board`)).toMatchObject({ opacity: 100, locked: false });
  });

  it("draws a sub-agent's line to a board it opened itself, and the link of one taken out of the group", () => {
    const after = familiesSettled(messyFamily(WORKING));
    const own = moved(after, BOARD, { customData: { ...get(after, BOARD).customData, attachedTo: "k2" } });
    expect(drawn(withWiresAtRest(own))).toContain("w-k2-board");
    const out = withWiresAtRest(moved(after, "k4", { frameId: null, customData: { ...get(after, "k4").customData, keptOut: true } }));
    expect(drawn(out)).toContain("w-k4-board");
  });

  it("draws what two agents said to each other at rest, not only while one of them is picked (the user, 2026-12-18), inside the group and out of it", () => {
    const after = familiesSettled(messyFamily(WORKING));
    expect(drawn(after)).toEqual(expect.arrayContaining(["w-k6-k3", "w-k7-k1"]));
    const out = withWiresAtRest(moved(after, "k6", { frameId: null, customData: { ...get(after, "k6").customData, keptOut: true } }));
    expect(drawn(out)).toEqual(expect.arrayContaining(["w-k6-k3", "w-k7-k1"]));
    // Inside its group, close round the two it joins: no further out than the frame.
    const frame = get(after, FRAME);
    for (const [x] of (get(after, "w-k6-k3") as ExcalidrawArrowElement).points) expect(get(after, "w-k6-k3").x + x).toBeLessThanOrEqual(frame.x + frame.width);
  });

  it("draws one line of a Decider that answers for the parent and its sub-agents", () => {
    const after = familiesSettled(messyFamily(WORKING));
    const decider = node("terminal", "decider", { x: 0, y: -900 });
    const said = [decider, ...after, ...[ROOT, "k2", "k3"].map((id) => ({ ...createWire(decider, get(after, id), "calm", { decider: true }), id: `d-${id}` }) as unknown as ExcalidrawElement)];
    expect(drawn(withWiresAtRest(said)).filter((id) => id.startsWith("d-"))).toEqual(["d-root"]);
  });

  it("draws no line to what a folded group hides, from outside it either, and brings them back when it opens", () => {
    const outside = node("terminal", "outside", { x: -2000, y: 0 });
    const linked = familiesSettled([...messyFamily(WORKING), outside]);
    const settled = withWiresAtRest([...linked, { ...createWire(outside, get(linked, "k3"), "calm", {}), id: "in" } as unknown as ExcalidrawElement]);
    expect(drawn(settled)).toContain("in");
    const folded = withWiresAtRest(moved(settled, FRAME, { customData: withGroupFolded(get(settled, FRAME).customData, true) }));
    expect(drawn(folded)).toEqual([]);
    const opened = withWiresAtRest(moved(folded, FRAME, { customData: withGroupFolded(get(folded, FRAME).customData, false) }));
    expect(drawn(opened)).toEqual(drawn(settled));
    for (const id of drawn(opened)) expect(get(opened, id)).toMatchObject({ locked: false });
  });

  it("leaves a group its own Arrange laid out where it stands, the lines that repeat another undrawn there too (the user, 2026-12-20)", () => {
    nodesStore.setState({ nodes: messyRecords([]) as never });
    const scene = messyFamily(SUBS).map((e) => (e.id === FRAME ? ({ ...e, customData: withArrangedLayout(e.customData, "grid") } as ExcalidrawElement) : e));
    expect(inFamilyGroup(scene, ROOT)).toBe(false);
    const settled = familiesSettled(scene);
    for (const id of [ROOT, BOARD, NOTE, FRAME, ...SUBS]) expect(at(settled, id), id).toEqual(at(scene, id));
    expect(drawn(settled)).toEqual(drawn(familiesSettled(messyFamily(SUBS))));
    // And takes a line off the trunk once the group is one: nothing stands left of its column any more.
    const after = familiesSettled(messyFamily(SUBS)).map((e) => (e.id === FRAME ? ({ ...e, customData: withArrangedLayout(e.customData, "row") } as ExcalidrawElement) : e));
    const loose = withWiresAtRest(after);
    expect(drawn(loose)).toEqual(drawn(after));
    expect(wires(loose).filter((w) => (w.customData!.dummyplane as { trunk?: boolean }).trunk)).toEqual([]);
  });
});

describe("what keeps its place", () => {
  it("leaves a sub-agent where the user dragged it, the others closing up without it", () => {
    const after = familiesSettled(messyFamily(WORKING));
    const place = { x: at(after, "k2").x + 1700, y: at(after, "k2").y + 600 };
    const placed = moved(after, "k2", { ...place, customData: { kind: "terminal", pinned: true, byHand: true } });
    const next = withFamilyLaidOut(placed, "k2")!;
    expect(at(next, "k2")).toEqual(place);
    expect(get(next, "k3").y).toBeLessThan(get(after, "k3").y);
    tidy(next);
    expect(withFamilyLaidOut(next, "k2")).toBeNull();
  });

  it("takes a pin saved before for the user's when it stands in no line with the others, and says so from then on", () => {
    const alone = messyFamily(WORKING).map((e) => (["k1", "k3", "k4", "k5"].includes(e.id) ? ({ ...e, customData: { kind: "terminal" } } as ExcalidrawElement) : e.id === "k2" ? ({ ...e, x: 3000, y: 1500 } as ExcalidrawElement) : e));
    const after = familiesSettled(alone);
    expect(at(after, "k2")).toEqual({ x: 3000, y: 1500 });
    expect(isByHand(get(after, "k2"))).toBe(true);
  });

  it("goes around a board the user dragged elsewhere in the group", () => {
    const after = familiesSettled(messyFamily(WORKING));
    const place = { x: at(after, ROOT).x, y: 4000 };
    const next = withFamilyLaidOut(moved(after, BOARD, { ...place, customData: { ...get(after, BOARD).customData, byHand: true } }), ROOT)!;
    expect(at(next, BOARD)).toEqual(place);
    // The note stays under the parent, and the column takes the room the board leaves.
    expect(get(next, NOTE).y).toBe(get(next, ROOT).y + get(next, ROOT).height + UNDER);
    expect(get(next, "k1").x).toBe(get(next, ROOT).x + get(next, ROOT).width + GROUP_GAP);
    tidy(next);
  });

  it("puts a sub-agent opened now at the end of the column, moving none above it", () => {
    const after = familiesSettled(messyFamily(WORKING));
    nodesStore.setState((s) => ({ nodes: { ...s.nodes, k8: { workspaceId: "w", kind: "terminal", payload: { ...(s.nodes.k3.payload as object), spawnedBy: ROOT } as never } } }));
    const joined = withWire([...after, node("terminal", "k8", { x: 0, y: 0, frameId: FRAME })], ROOT, "k8", "calm", true);
    const next = withFamilyLaidOut(joined, "k8")!;
    for (const id of [ROOT, BOARD, NOTE, ...SUBS]) expect(at(next, id), id).toEqual(at(after, id));
    expect(get(next, "k8").x).toBe(get(next, "k7").x);
    expect(get(next, "k8").y).toBe(get(next, "k7").y + get(next, "k7").height + ROW_GAP);
    tidy(next, [ROOT, BOARD, NOTE, ...SUBS, "k8"]);
  });
});

describe("what an agent of the family made", () => {
  const shown = (source: string) => {
    nodesStore.setState((s) => ({ nodes: { ...s.nodes, out: { workspaceId: "w", kind: "output", payload: { title: "", ui: "", source } as never } } }));
    const scene = familiesSettled(messyFamily(WORKING));
    return withFamilyLaidOut([...scene, node("output", "out", { x: 9000, y: 9000, frameId: FRAME })], source)!;
  };

  it("stands under one that opened sub-agents, in the order it came", () => {
    const after = shown(ROOT);
    const board = get(after, BOARD);
    expect(at(after, "out")).toEqual(spot(board.x, board.y + board.height + ROW_GAP));
    expect(get(after, NOTE).y).toBeCloseTo(get(after, ROOT).y + get(after, ROOT).height + UNDER);
    tidy(after, [ROOT, BOARD, NOTE, ...SUBS, "out"]);
  });

  it("stands right of one that opened none, its siblings making room under it", () => {
    const after = shown("k2");
    expect(at(after, "out")).toEqual(spot(get(after, "k2").x + get(after, "k2").width + NODE_GAP, get(after, "k2").y));
    expect(get(after, "k3").y).toBeCloseTo(get(after, "out").y + get(after, "out").height + ROW_GAP);
    tidy(after, [ROOT, BOARD, NOTE, ...SUBS, "out"]);
  });
});

describe("what the user linked to an agent of the family by hand", () => {
  const down = (wire: ExcalidrawArrowElement) => corners(wire).length === 2 && near(corners(wire)[0].x) === near(corners(wire)[1].x);
  const lineTo = (scene: Scene, id: string) => wires(scene).find((w) => w.endBinding?.elementId === id)!;
  /** A board of nobody's in the group, linked to `agent`: `under` the parent's own board, or right of it all. */
  const linked = (agent: string, place: "under" | "right", kind: "kanban" | "output" = "kanban") => {
    const group = familiesSettled(messyFamily(WORKING));
    const [board, frame] = [get(group, BOARD), get(group, FRAME)];
    const spots = { under: { x: board.x, y: frame.y + frame.height + 200 }, right: { x: frame.x + frame.width + 200, y: frame.y + 200 } };
    return withWire([...group, node(kind, "linked", { ...spots[place], frameId: FRAME })], agent, "linked");
  };

  it("hangs from the family's one line down where it stands under the parent, as the parent's own work does", () => {
    for (const kind of ["kanban", "output"] as const) {
      const rested = withWiresAtRest(linked(ROOT, "under", kind));
      const laid = withFamilyLaidOut(linked(ROOT, "under", kind), ROOT)!;
      for (const after of [familiesSettled(rested), laid]) {
        expect(down(lineTo(after, "linked")), kind).toBe(true);
        expect(near(corners(lineTo(after, "linked"))[0].x)).toBe(near(corners(lineTo(after, BOARD))[0].x));
        // The wires' upkeep and the layout say the same of it: neither undoes the other's.
        expect(withWiresAtRest(after)).toBe(after);
        expect(withFamilyLaidOut(after, ROOT)).toBeNull();
      }
    }
  });

  it("keeps a line of its own elsewhere, and to an agent that opened none", () => {
    expect(down(lineTo(familiesSettled(linked(ROOT, "right")), "linked"))).toBe(false);
    const single = familiesSettled(linked("k2", "under"));
    expect(lineTo(single, "linked").customData?.dummyplane).toEqual({ kind: "wire" });
  });
});

it("knows the fixture's openers", () => {
  expect(SUBS.map(openerOf)).toEqual([...KIDS.map(() => ROOT), "k1", "k1"]);
});
