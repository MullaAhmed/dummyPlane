import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ExcalidrawArrowElement, ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { framesFromScene, hiddenNodeIds, withArrangedLayout, withGroupFolded } from "@/canvas/groups";
import { createNodeElement, NODE_SIZE } from "@/canvas/nodeElement";
import { foldedIn, isFoldedIn, STRIP_HEIGHT, stripHeight, stripMarkOf, stripPlaceOf } from "@/canvas/strips";
import { namedInStrip, wirePaths, wiresOf } from "@/canvas/overlay/wirePaths";
import { MINIMIZED_HEIGHT, MINIMIZED_WIDTH } from "@/nodes/terminal/minimize";
import { settleNotes, withNoteLink } from "@/nodes/note/link";
import type { TerminalPayload } from "@/nodes/types";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { familiesSettled, familiesToFold, withFamilyLaidOut, withFamilyTree, withStraysOut, withStripMoved, withStripOpen, withWiresAtRest } from "./families";
import { BOARD, FRAME, messyFamily, messyRecords, NOTE, ROOT, SUBS } from "./familyFixture";
import { NODE_GAP, overlap, PADDING, PADDING_BOTTOM, ROW_GAP } from "./groupLayout";
import { withGroupsFitted } from "./groupFit";
import { boardLinksOf, wireFlagsOf } from "./wires";

vi.mock("@/ipc/db", () => ({ getSetting: vi.fn(), setSetting: vi.fn().mockResolvedValue(undefined), saveNode: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { NEVER: "never", IMMEDIATELY: "immediately" },
  newElementWith: (e: object, patch: object) => ({ ...e, ...patch }),
}));

type Scene = readonly ExcalidrawElement[];
const get = (scene: Scene, id: string) => scene.find((e) => e.id === id)!;
const box = (scene: Scene, id: string) => {
  const { x, y, width, height } = get(scene, id);
  return { x: Math.round(x), y: Math.round(y), width, height };
};
const folded = (scene: Scene) => foldedIn(scene, ROOT).map((e) => e.id);
const drawn = (scene: Scene) => scene.filter((e): e is ExcalidrawArrowElement => e.type === "arrow" && !e.isDeleted && e.opacity > 0).map((w) => w.id);
const payload = (id: string, fields: Partial<TerminalPayload>) => nodesStore.setState((s) => ({ nodes: { ...s.nodes, [id]: { ...s.nodes[id], payload: { ...s.nodes[id].payload, ...fields } } as never } }));
const working = (id: string, activity: "working" | "waiting" | "idle" | null) => {
  terminalStatusStore.setState((s) => ({ statuses: { ...s.statuses, [id]: { state: "running" } } }));
  agentActivityStore.setState((s) => ({ activities: { ...s.activities, ...(activity ? { [id]: { activity, since: 0 } } : {}) } as never }));
};
const moved = (scene: Scene, id: string, fields: Partial<ExcalidrawElement>) => scene.map((e) => (e.id === id ? ({ ...e, ...fields } as ExcalidrawElement) : e));
/** What stands in the frame, the strip once, all apart and inside it. */
const tidy = (scene: Scene, extra: readonly string[] = []) => {
  const strip = folded(scene);
  const ids = [ROOT, BOARD, NOTE, ...SUBS.filter((id) => !strip.includes(id)), ...strip.slice(0, 1), ...extra];
  ids.forEach((a, i) => ids.slice(i + 1).forEach((b) => expect(overlap(get(scene, a), get(scene, b)), `${a} ${b}`).toBe(0)));
  const frame = get(scene, FRAME);
  expect(Math.max(...ids.map((id) => get(scene, id).x + get(scene, id).width))).toBeCloseTo(frame.x + frame.width - PADDING);
  expect(Math.max(...ids.map((id) => get(scene, id).y + get(scene, id).height))).toBeCloseTo(frame.y + frame.height - PADDING_BOTTOM);
};

const WORKING = ["k3", "k7"];
const FINISHED = SUBS.filter((id) => !WORKING.includes(id));

beforeEach(() => {
  nodesStore.setState({ nodes: messyRecords(FINISHED) as never });
  terminalStatusStore.setState({ statuses: {} });
  agentActivityStore.setState({ activities: {} });
});

describe("the user's group of 2026-12-17, its finished agents folded as it is opened", () => {
  const opened = () => familiesSettled(messyFamily(WORKING));

  it("shows the two at work at full size, and the other seven as one strip closing their column", () => {
    const after = opened();
    expect(folded(after).sort()).toEqual([...FINISHED].sort());
    const [a, b] = WORKING.map((id) => box(after, id));
    expect([a.width, a.height, b.width, b.height]).toEqual([720, 440, 720, 440]);
    expect(b.x).toBe(a.x);
    const strips = FINISHED.map((id) => box(after, id));
    for (const s of strips) expect(s).toEqual(strips[0]);
    expect(strips[0]).toEqual({ x: a.x, y: b.y + 440 + ROW_GAP, width: 720, height: STRIP_HEIGHT });
    tidy(after);
    expect(STRIP_HEIGHT).toBe(MINIMIZED_HEIGHT);
  });

  it("draws six lines where there were nineteen: to the board, to each at work, to the strip, and the two talks", () => {
    const after = opened();
    expect(drawn(after).sort()).toEqual(["w-k1", "w-k3", "w-k6-k3", "w-k7", "w-k7-k1", "w-root-board"]);
    expect(after.filter((e) => e.type === "arrow" && !e.isDeleted)).toHaveLength(19);
    for (const id of SUBS) expect(boardLinksOf(after, id), id).toEqual(id.length === 3 ? [] : [BOARD]);
  });

  it("keeps the folded ones off the screen, out of the pointer's way", () => {
    const after = opened();
    const frames = framesFromScene(after, () => false);
    expect([...hiddenNodeIds(frames)].sort()).toEqual([...FINISHED].sort());
    expect(frames[0].memberIds).toHaveLength(10);
    for (const id of FINISHED) expect(get(after, id).locked, id).toBe(true);
    for (const id of [ROOT, ...WORKING]) expect(get(after, id).locked, id).toBe(false);
  });

  it("is settled: nothing to fold, nothing to lay out, nothing to fit", () => {
    const after = opened();
    expect(familiesSettled(after)).toBe(after);
    expect(familiesToFold(after)).toEqual([]);
    expect(withStraysOut(after)).toBe(after);
    expect(settleNotes(after)).toBe(after);
    expect(withWiresAtRest(after)).toBe(after);
  });

  it("is one strip under the parent's line when all nine are finished", () => {
    nodesStore.setState({ nodes: messyRecords(SUBS) as never });
    const after = familiesSettled(messyFamily([]));
    expect(folded(after)).toHaveLength(9);
    expect(box(after, "k1").y).toBe(box(after, ROOT).y);
    expect(drawn(after)).toHaveLength(2);
    tidy(after);
  });
});

describe("who is in the strip", () => {
  const scene = () => familiesSettled(messyFamily(WORKING));

  it("is nobody while only one is finished: its card says more than a strip of one name", () => {
    nodesStore.setState({ nodes: messyRecords(["k5"]) as never });
    const after = familiesSettled(messyFamily(SUBS.filter((id) => id !== "k5")));
    expect(folded(after)).toEqual([]);
    expect(box(after, "k5")).toMatchObject({ width: MINIMIZED_WIDTH, height: MINIMIZED_HEIGHT });
  });

  it("is not one whose own sub-agent is still at work, nor one that failed, is blocked, waits or works again", () => {
    for (const change of [
      () => payload("k1a", { lastReport: undefined }),
      () => working("k1a", "waiting"),
    ]) {
      nodesStore.setState({ nodes: messyRecords(FINISHED) as never });
      change();
      expect(folded(familiesSettled(messyFamily(WORKING))).sort()).toEqual(["k1b", "k2", "k4", "k5", "k6"]);
      agentActivityStore.setState({ activities: {} });
    }
    nodesStore.setState({ nodes: messyRecords(FINISHED) as never });
    payload("k2", { lastReport: { status: "failed", summary: "x" } });
    payload("k4", { lastReport: { status: "blocked", summary: "x" } });
    working("k5", "working");
    expect(folded(familiesSettled(messyFamily(WORKING))).sort()).toEqual(["k1", "k1a", "k1b", "k6"]);
  });

  it("is not one the user keeps open, nor one they put somewhere by hand", () => {
    payload("k2", { minimized: undefined });
    const messy = messyFamily(["k3", "k7", "k2"]).map((e) => (e.id === "k4" ? ({ ...e, x: 5000, y: 3000, customData: { kind: "terminal", pinned: true, byHand: true } } as ExcalidrawElement) : e));
    const after = familiesSettled(messy);
    expect(folded(after)).not.toContain("k2");
    expect(folded(after)).not.toContain("k4");
    expect(box(after, "k4")).toMatchObject({ x: 5000, y: 3000, width: MINIMIZED_WIDTH });
  });

  it("comes out as a layout runs once it may not stay, nobody else in by the way", () => {
    const before = scene();
    payload("k6", { lastReport: undefined, minimized: undefined });
    payload("k3", { lastReport: { status: "done", summary: "x" }, minimized: true });
    const after = withFamilyLaidOut(moved(before, "k6", NODE_SIZE.terminal), "k6")!;
    expect(folded(after)).not.toContain("k6");
    expect(folded(after)).not.toContain("k3");
    // At the end of the column, where the strip stood: the two above it did not move.
    expect(box(after, "k6")).toMatchObject({ x: box(before, "k2").x, y: box(before, "k2").y, width: 720, height: 440 });
    expect(get(after, "k6").locked).toBe(false);
    for (const id of [ROOT, BOARD, NOTE, ...WORKING]) expect(box(after, id), id).toEqual(box(before, id));
    tidy(after);
    // Its spawner has no strip to stay in without it, when it is one's own.
    payload("k1a", { lastReport: undefined, minimized: undefined });
    const child = withFamilyLaidOut(moved(before, "k1a", NODE_SIZE.terminal), "k1a")!;
    expect(folded(child).sort()).toEqual(["k1b", "k2", "k4", "k5"]);
    expect(box(child, "k1")).toMatchObject({ width: MINIMIZED_WIDTH, height: MINIMIZED_HEIGHT });
    expect(box(child, "k1a").x).toBeGreaterThan(box(child, "k1").x);
  });

  it("gives its place back to the cards when one is left", () => {
    nodesStore.setState({ nodes: messyRecords(["k4", "k5"]) as never });
    const before = familiesSettled(messyFamily(SUBS.filter((id) => !["k4", "k5"].includes(id))));
    expect(folded(before)).toHaveLength(2);
    payload("k4", { lastReport: undefined, minimized: undefined });
    const after = withFamilyLaidOut(moved(before, "k4", NODE_SIZE.terminal), "k4")!;
    expect(folded(after)).toEqual([]);
    expect(box(after, "k5")).toMatchObject({ width: MINIMIZED_WIDTH, height: MINIMIZED_HEIGHT });
    expect(get(after, "k5").locked).toBe(false);
    tidy(after);
  });
});

describe("the strip opened", () => {
  it("grows down to hold a card for each, and folds back to the line it was", () => {
    const before = familiesSettled(messyFamily(WORKING));
    const open = withStripOpen(before, ROOT, true)!;
    expect(box(open, "k2")).toEqual({ ...box(before, "k2"), height: stripHeight(7, true, 720) });
    expect(framesFromScene(open, () => false)[0].strips![0]).toMatchObject({ rootId: ROOT, open: true });
    for (const id of [ROOT, BOARD, NOTE, ...WORKING]) expect(box(open, id), id).toEqual(box(before, id));
    tidy(open);
    expect(withStripOpen(open, ROOT, true)).toBeNull();
    expect(familiesSettled(open)).toBe(open);
    const closed = withStripOpen(open, ROOT, false)!;
    for (const id of [ROOT, BOARD, FRAME, ...SUBS]) expect(box(closed, id), id).toEqual(box(before, id));
  });

  it("makes room under the group for itself, and covers no other group", () => {
    const scene = familiesSettled(messyFamily(WORKING));
    const frame = get(scene, FRAME);
    const below = messyFamily([], { x: 0, y: frame.y + frame.height + 40 }).map((e) => ({ ...e, id: `${e.id}-b`, frameId: e.frameId ? `${e.frameId}-b` : null })).filter((e) => e.type === "frame") as ExcalidrawElement[];
    const open = withStripOpen([...scene, ...below], ROOT, true)!;
    expect(overlap(get(open, FRAME), get(open, `${FRAME}-b`))).toBe(0);
  });
});

describe("the strip dragged by the user", () => {
  const DOWN = { x: 0, y: 1000 };
  const before = () => familiesSettled(messyFamily(WORKING));
  const dragged = () => withStripMoved(before(), ROOT, DOWN)!;
  const at = (scene: Scene) => ({ x: box(scene, "k2").x, y: box(scene, "k2").y });

  it("stays where it is let go, the family as it was, its line off the trunk", () => {
    const was = before();
    const after = dragged();
    const strip = box(was, "k2");
    for (const id of FINISHED) expect(box(after, id), id).toEqual({ ...strip, y: strip.y + DOWN.y });
    for (const id of [ROOT, BOARD, NOTE, ...WORKING]) expect(box(after, id), id).toEqual(box(was, id));
    const root = box(was, ROOT);
    expect(stripPlaceOf(get(after, ROOT))).toEqual({ x: strip.x - root.x, y: strip.y + DOWN.y - root.y });
    expect(drawn(after)).toContain("w-k1");
    expect(wireFlagsOf(get(after, "w-k1")).trunk).toBeFalsy();
    tidy(after);
  });

  it("is settled where it stands: laying out again moves nothing", () => {
    const after = dragged();
    expect(familiesSettled(after)).toBe(after);
    expect(familiesToFold(after)).toEqual([]);
    expect(withFamilyLaidOut(after, ROOT)).toBeNull();
  });

  it("keeps its place as it opens and folds, as another folds in and as one comes out", () => {
    const after = dragged();
    const place = at(after);
    const open = withStripOpen(after, ROOT, true)!;
    expect(at(open)).toEqual(place);
    expect(stripMarkOf(get(open, ROOT))).toMatchObject({ open: true });
    expect(at(withStripOpen(open, ROOT, false)!)).toEqual(place);

    payload("k3", { lastReport: { status: "done", summary: "x" }, minimized: true });
    const more = familiesSettled(moved(after, "k3", { width: MINIMIZED_WIDTH, height: MINIMIZED_HEIGHT }));
    expect(folded(more)).toContain("k3");
    expect(at(more)).toEqual(place);
    expect(box(more, "k3")).toEqual(box(more, "k2"));

    payload("k6", { lastReport: undefined, minimized: undefined });
    const out = withFamilyLaidOut(moved(after, "k6", NODE_SIZE.terminal), "k6")!;
    expect(folded(out)).not.toContain("k6");
    expect(at(out)).toEqual(place);
    expect(stripPlaceOf(get(out, ROOT))).toEqual(stripPlaceOf(get(after, ROOT)));
    tidy(out);
  });

  it("comes back where it was put when it breaks up and forms again: two finished, one given new work, then done again", () => {
    nodesStore.setState({ nodes: messyRecords(["k4", "k5"]) as never });
    const two = familiesSettled(messyFamily(SUBS.filter((id) => !["k4", "k5"].includes(id))));
    expect(folded(two).sort()).toEqual(["k4", "k5"]);
    const after = withStripMoved(two, ROOT, DOWN)!;
    const place = { x: box(after, "k4").x, y: box(after, "k4").y };
    expect(place.y).toBe(box(two, "k4").y + DOWN.y);
    payload("k4", { lastReport: undefined, minimized: undefined });
    const apart = withFamilyLaidOut(moved(after, "k4", NODE_SIZE.terminal), "k4")!;
    expect(folded(apart)).toEqual([]);
    expect(stripPlaceOf(get(apart, ROOT))).toEqual(stripPlaceOf(get(after, ROOT)));
    payload("k4", { lastReport: { status: "done", summary: "x" }, minimized: true });
    const again = familiesSettled(moved(apart, "k4", { width: MINIMIZED_WIDTH, height: MINIMIZED_HEIGHT }));
    expect(folded(again).sort()).toEqual(["k4", "k5"]);
    expect({ x: box(again, "k4").x, y: box(again, "k4").y }).toEqual(place);
    tidy(again);
  });

  it("goes back to the end of its parent's column with Arrange as a tree", () => {
    const was = before();
    const back = withFamilyTree(dragged(), FRAME)!;
    expect(at(back)).toEqual(at(was));
    expect(stripPlaceOf(get(back, ROOT))).toBeNull();
    expect(wireFlagsOf(get(back, "w-k1")).trunk).toBe(true);
  });

  it("is no drag when it went nowhere, nor of a parent with no strip", () => {
    expect(withStripMoved(before(), ROOT, { x: 0.2, y: -0.3 })).toBeNull();
    expect(withStripMoved(before(), "k3", DOWN)).toBeNull();
  });
});

describe("what goes with a folded agent", () => {
  const output = (source: string) => {
    nodesStore.setState((s) => ({ nodes: { ...s.nodes, out: { workspaceId: "w", kind: "output", payload: { title: "", ui: "", source } as never } } }));
    return { ...(createNodeElement("output", { x: 9000, y: 100 }) as unknown as ExcalidrawElement), id: "out", frameId: FRAME } as ExcalidrawElement;
  };

  it("leaves what it made in sight, right of the strip", () => {
    const after = familiesSettled([...messyFamily(WORKING), output("k2")]);
    const strip = box(after, "k2");
    expect(box(after, "out")).toMatchObject({ x: strip.x + strip.width + NODE_GAP, y: strip.y });
    expect(get(after, "out").locked).toBe(false);
    tidy(after, ["out"]);
  });

  it("takes its quick note off the canvas with it, and gives it back its place and its size", () => {
    const note = { ...(createNodeElement("note", { x: 0, y: 0 }) as unknown as ExcalidrawElement), id: "n2", width: 300, height: 210, customData: withNoteLink({ kind: "note" }, { of: "k2", x: "right", dx: 16, y: "top", dy: 0 }) } as ExcalidrawElement;
    const after = familiesSettled([...messyFamily(WORKING), note]);
    expect(get(after, "n2").locked).toBe(true);
    expect(box(after, "n2")).toEqual(box(after, "k2"));
    expect(settleNotes(after)).toBe(after);
    tidy(after);
    payload("k2", { lastReport: undefined, minimized: undefined });
    const back = withFamilyLaidOut(moved(after, "k2", NODE_SIZE.terminal), "k2")!;
    expect(isFoldedIn(get(back, "n2"))).toBe(false);
    expect(box(back, "n2")).toEqual({ x: box(back, "k2").x + 720 + 16, y: box(back, "k2").y, width: 300, height: 210 });
    tidy(back, ["n2"]);
  });
});

describe("the lines that end in a strip", () => {
  it("go to it for the agent picked, which names who they lead to", () => {
    const after = familiesSettled(messyFamily(WORKING));
    const paths = wirePaths(after);
    const [strip] = framesFromScene(after, () => false)[0].strips!;
    // k7 talked to k1, k3 with k6: both are folded.
    expect(wiresOf(paths, "k7").map((w) => [w.id, w.stroke ?? "solid"])).toEqual([["w-k7", "solid"], ["w-k7-k1", "dashed"]]);
    expect([...namedInStrip(paths, strip, "k7")]).toEqual(["k1"]);
    expect([...namedInStrip(paths, strip, "k3")]).toEqual(["k6"]);
    // All of them are the parent's: naming every one says nothing.
    expect(namedInStrip(paths, strip, ROOT).size).toBe(0);
    const talk = paths.find((p) => p.id === "w-k7-k1")!;
    const end = talk.points[talk.points.length - 1];
    // From right above it, straight down to its top.
    expect(end.y).toBeGreaterThanOrEqual(strip.y - 6);
    expect(end.y).toBeLessThanOrEqual(strip.y + strip.height);
    // Round the side of the column for one further up, inside the frame that holds them all.
    const round = paths.find((p) => p.id === "w-k6-k3")!;
    const frame = get(after, FRAME);
    for (const point of round.points) expect(point.x).toBeLessThan(frame.x + frame.width);
    // Between two in the strip, there is nowhere to go.
    expect(paths.map((p) => p.id)).not.toContain("w-k1a");
  });

  it("are lit from a sub-agent at work to its own that are finished, the parent's line alone drawn at rest", () => {
    nodesStore.setState({ nodes: messyRecords(FINISHED.filter((id) => id !== "k1")) as never });
    const after = familiesSettled(messyFamily([...WORKING, "k1"]));
    expect(drawn(after)).not.toContain("w-k1a");
    const paths = wirePaths(after);
    const [strip] = framesFromScene(after, () => false)[0].strips!;
    expect(wiresOf(paths, "k1").map((w) => w.id)).toEqual(expect.arrayContaining(["w-k1", "w-k1a", "w-k1b"]));
    expect([...namedInStrip(paths, strip, "k1")].sort()).toEqual(["k1a", "k1b"]);
  });
});

describe("a strip whose group changes under it", () => {
  const before = () => familiesSettled(messyFamily(WORKING));
  const loose = (after: Scene) => {
    for (const id of FINISHED) expect([isFoldedIn(get(after, id)), get(after, id).locked, get(after, id).width, get(after, id).height], id).toEqual([false, false, MINIMIZED_WIDTH, MINIMIZED_HEIGHT]);
    FINISHED.forEach((a, i) => FINISHED.slice(i + 1).forEach((b) => expect(overlap(get(after, a), get(after, b)), `${a} ${b}`).toBe(0)));
  };

  it("gives its agents back as cards when the parent closes, is taken out, or the group is undone", () => {
    const scene = before();
    loose(withStraysOut(moved(scene, ROOT, { isDeleted: true })));
    loose(withStraysOut(moved(scene, ROOT, { frameId: null, customData: { ...get(scene, ROOT).customData, keptOut: true } })));
    loose(withStraysOut(scene.map((e) => (e.id === FRAME ? ({ ...e, isDeleted: true } as ExcalidrawElement) : e.frameId === FRAME ? ({ ...e, frameId: null } as ExcalidrawElement) : e))));
  });

  it("stays as it is while its group is folded", () => {
    const scene = before().map((e) => (e.id === FRAME ? ({ ...e, customData: withGroupFolded(e.customData, true) } as ExcalidrawElement) : e));
    expect(withStraysOut(scene)).toBe(scene);
    const after = familiesSettled(scene);
    // Only the wires into it go (./wireRest.ts): nothing moves.
    expect(after.filter((e) => e.type !== "arrow")).toEqual(scene.filter((e) => e.type !== "arrow"));
    expect(familiesSettled(after)).toBe(after);
  });

  it("shrinks as one of its agents closes, the frame with it", () => {
    const scene = withStripOpen(before(), ROOT, true)!;
    const after = withGroupsFitted(scene, moved(moved(scene, "k2", { isDeleted: true }), "k4", { isDeleted: true }), null)!;
    expect(folded(after)).toHaveLength(5);
    expect(get(after, "k5").height).toBe(stripHeight(5, true, 720));
    expect(get(after, FRAME).height).toBeLessThan(get(scene, FRAME).height);
  });

  it("comes back with the family's layout, whatever the group's own Arrange made of it", () => {
    const scene = messyFamily(WORKING).map((e) => (e.id === FRAME ? ({ ...e, customData: withArrangedLayout(e.customData, "grid") } as ExcalidrawElement) : e));
    const after = withFamilyTree(scene, FRAME)!;
    expect(folded(after)).toHaveLength(7);
    expect(after.filter((e) => e.customData?.pinned)).toEqual([]);
    tidy(after);
    expect(withFamilyTree(after, FRAME)).toBe(after);
  });
});
