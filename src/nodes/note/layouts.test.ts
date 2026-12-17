import { describe, expect, it } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { arrangedElements } from "@/agents/arrange";
import { layoutSignature } from "@/agents/autoArrange";
import { GROUP_GAP } from "@/agents/groupLayout";
import { layoutSpawnTree, type ParentOf } from "@/agents/spawnLayout";
import { createGroupFrame, type Rect } from "@/canvas/groups";
import { createNodeElement, NODE_SIZE } from "@/canvas/nodeElement";
import { isNoteAway, linkFor, NOTE_GAP, notesClearOfNodes, withNoteLink } from "./link";
import { newNoteRect, withNoteBackBeside } from "./placement";

/**
 * The layouts keep a host's quick notes beside it and make room for them:
 * a new note's place, Arrange, the spawn tree's flowchart, Auto-arrange.
 */

const { width: W, height: H } = NODE_SIZE.terminal;
const NOTE = NODE_SIZE.note;

function terminal(id: string, x: number, y: number, extra: Partial<ExcalidrawElement> = {}): ExcalidrawElement {
  const e = createNodeElement("terminal", { x: 0, y: 0 }) as unknown as ExcalidrawElement;
  return { ...e, id, x, y, ...extra } as ExcalidrawElement;
}

function noteBeside(id: string, host: ExcalidrawElement, x: number, y: number): ExcalidrawElement {
  const e = createNodeElement("note", { x: 0, y: 0 }) as unknown as ExcalidrawElement;
  const note = { ...e, id, x, y } as ExcalidrawElement;
  return { ...note, customData: withNoteLink(note.customData, linkFor(host.id, note, host)) } as ExcalidrawElement;
}

const at = (elements: readonly ExcalidrawElement[], id: string) => elements.find((e) => e.id === id)!;
const pos = (elements: readonly ExcalidrawElement[], id: string) => ({ x: at(elements, id).x, y: at(elements, id).y });
const parents =
  (map: Record<string, string>): ParentOf =>
  (id) =>
    map[id] ?? null;

function overlap(a: Rect, b: Rect): boolean {
  return Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x) && Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y);
}

/** `a` wholly inside `b`. */
const within = (a: Rect, b: Rect) => a.x >= b.x && a.y >= b.y && a.x + a.width <= b.x + b.width && a.y + a.height <= b.y + b.height;

function expectNoOverlap(elements: readonly ExcalidrawElement[]) {
  const nodes = elements.filter((e) => !e.isDeleted && e.type === "embeddable");
  for (let i = 0; i < nodes.length; i++) for (let j = i + 1; j < nodes.length; j++) expect(overlap(nodes[i], nodes[j]), `${nodes[i].id} / ${nodes[j].id}`).toBe(false);
}

describe("a new note's place", () => {
  it("goes right of its terminal, tops level, then stacks under the notes already there", () => {
    const host = terminal("batman", 0, 0);
    const first = newNoteRect([host], host, NOTE);
    expect(first).toEqual({ x: W + NOTE_GAP, y: 0, ...NOTE });
    const note = noteBeside("n1", host, first.x, first.y);
    expect(newNoteRect([host, note], host, NOTE)).toEqual({ x: W + NOTE_GAP, y: NOTE.height + NOTE_GAP, ...NOTE });
  });

  it("covers no other node: a terminal right beside pushes it to the nearest free spot", () => {
    const host = terminal("batman", 0, 0);
    const neighbour = terminal("cyborg", W + 40, 0);
    const rect = newNoteRect([host, neighbour], host, NOTE);
    expectNoOverlap([host, neighbour, { ...createNodeElement("note", { x: 0, y: 0 }), ...rect } as ExcalidrawElement]);
    expect(rect.x - (W + NOTE_GAP)).toBeGreaterThanOrEqual(0);
  });

  it("stays clear of an occupied lane: left of it, under its host when there is no room beside it, else as it would have (audit 3 F-20)", () => {
    const host = terminal("batman", 0, 0);
    // The Agents panel's band starts a note's width short of where the note would end: it would be cut by it.
    const lane = { x: W + 100, y: -500, width: 400, height: 3000 };
    const rect = newNoteRect([host], host, NOTE, new Set(), [lane]);
    expect(rect.x + rect.width).toBeLessThanOrEqual(lane.x);
    expect(overlap(rect, host)).toBe(false);
    expect(rect.y).toBeGreaterThan(H);
    // A lane that leaves no room on its left at all changes nothing; nor does one the note clears.
    expect(newNoteRect([host], host, NOTE, new Set(), [{ x: -5000, y: -500, width: 10_000, height: 3000 }])).toEqual({ x: W + NOTE_GAP, y: 0, ...NOTE });
    expect(newNoteRect([host], host, NOTE, new Set(), [{ x: W + 10 * NOTE.width, y: -500, width: 400, height: 3000 }])).toEqual({ x: W + NOTE_GAP, y: 0, ...NOTE });
  });

  it("stands in its host's group, right of it, past the frame's edge that then grows: never in another group", () => {
    const frame = createGroupFrame({ x: 0, y: 0, width: 2 * 32 + W, height: 48 + H + 56 }, "Olympus", { role: "general", pantheon: "greek" }) as ExcalidrawElement;
    const host = terminal("batman", 32, 48, { frameId: frame.id });
    const rect = newNoteRect([host, frame], host, NOTE);
    // Its own group's frame is no obstacle: beside its terminal, tops level, as for a terminal in no group.
    expect(rect).toEqual({ x: 32 + W + NOTE_GAP, y: 48, ...NOTE });
    // Another group's frame where it would go is one: the note stays out of it.
    const other = createGroupFrame({ x: 32 + W + 40, y: 0, width: 2000, height: 2000 }, "Asgard", { role: "general", pantheon: "norse" }) as ExcalidrawElement;
    expect(overlap(newNoteRect([host, frame, other], host, NOTE), other)).toBe(false);
  });
});

describe("a note back beside its host", () => {
  const host = terminal("batman", 0, 0);

  it("comes back from far away to the spot right of its host, linked there", () => {
    const far = noteBeside("n1", host, 3000, 1500);
    const out = withNoteBackBeside([host, far], "n1")!;
    expect(pos(out, "n1")).toEqual({ x: W + NOTE_GAP, y: 0 });
    expect(at(out, "n1").customData?.note).toEqual({ of: "batman", x: "right", dx: NOTE_GAP, y: "top", dy: 0 });
    expect(at(out, "n1").version).toBe(far.version + 1);
    // Already there: nothing to do.
    expect(withNoteBackBeside(out, "n1")).toBeNull();
  });

  it("stacks under the note already there", () => {
    const first = noteBeside("n1", host, W + NOTE_GAP, 0);
    const out = withNoteBackBeside([host, first, noteBeside("n2", host, -3000, 0)], "n2")!;
    expect(pos(out, "n2")).toEqual({ x: W + NOTE_GAP, y: NOTE.height + NOTE_GAP });
  });

  it("brings the last of a long stack back beside its host, not into a second column", () => {
    const stack = [0, 1, 2].map((i) => noteBeside(`s${i}`, host, W + NOTE_GAP, i * (NOTE.height + NOTE_GAP)));
    const out = withNoteBackBeside([host, ...stack, noteBeside("n1", host, 3000, 0)], "n1")!;
    const note = at(out, "n1");
    expect(isNoteAway(note, host)).toBe(false);
    expect([host, ...stack].some((e) => overlap(note, e))).toBe(false);
  });

  it("comes beside a host deep in a group, over the frame, where a new note would go outside it", () => {
    const frame = createGroupFrame({ x: 0, y: 0, width: 4000, height: 3000 }, "Olympus", { role: "general", pantheon: "greek" }) as ExcalidrawElement;
    const deep = terminal("batman", 1600, 1200, { frameId: frame.id });
    const out = withNoteBackBeside([frame, deep, noteBeside("n1", deep, 6000, 0)], "n1")!;
    expect(pos(out, "n1")).toEqual({ x: 1600 + W + NOTE_GAP, y: 1200 });
  });

  it("does nothing for a note whose host is gone", () => {
    const gone = terminal("gone", 0, 0, { isDeleted: true });
    expect(withNoteBackBeside([gone, noteBeside("n1", gone, 3000, 0)], "n1")).toBeNull();
  });
});

describe("Arrange", () => {
  it("moves a terminal's notes with it and keeps room for them: nothing lands on a note", () => {
    const a = terminal("a", 0, 0);
    const b = terminal("b", 3000, 0);
    const note = noteBeside("n1", a, W + NOTE_GAP, 0);
    const out = arrangedElements({ elements: [b, note, a], parentOf: () => null, isMinimized: () => false, aspect: 4 })!.elements;
    expectNoOverlap(out);
    // The note kept its place beside a.
    expect(pos(out, "n1")).toEqual({ x: at(out, "a").x + W + NOTE_GAP, y: at(out, "a").y });
  });

  it("takes a selected note for its terminal, and lays out a note whose terminal closed as a node of its own", () => {
    const a = terminal("a", 0, 0);
    const gone = terminal("gone", 0, 2000, { isDeleted: true });
    const alone = noteBeside("n2", gone, W + NOTE_GAP, 2000);
    const out = arrangedElements({ elements: [a, gone, alone], parentOf: () => null, isMinimized: () => false })!.elements;
    expectNoOverlap(out);
    expect(at(out, "n2").customData?.note).toEqual(alone.customData?.note);
  });

  it("keeps a minimized terminal with a note among the tabs", () => {
    const tab = terminal("tab", 0, 0, { width: 280, height: 68 });
    const note = noteBeside("n1", tab, 280 + NOTE_GAP, 0);
    const big = terminal("big", 2000, 0);
    const out = arrangedElements({ elements: [tab, note, big], parentOf: () => null, isMinimized: (id) => id === "tab" })!.elements;
    // Tabs gather under the rest.
    expect(at(out, "tab").y).toBeGreaterThan(at(out, "big").y + H - 1);
    expect(pos(out, "n1")).toEqual({ x: at(out, "tab").x + 280 + NOTE_GAP, y: at(out, "tab").y });
    expectNoOverlap(out);
  });
});

describe("the spawn tree's flowchart", () => {
  it("puts the children past the root's notes, and its children's notes follow them", () => {
    const root = terminal("root", 0, 0);
    const rootNote = noteBeside("rn", root, W + NOTE_GAP, 0);
    const child = terminal("a", 5000, 5000);
    const childNote = noteBeside("an", child, 5000 + W + NOTE_GAP, 5000);
    const out = layoutSpawnTree([root, rootNote, child, childNote], parents({ a: "root" }), "a")!;
    // The root's box is the root and its note: the child's column starts GROUP_GAP past the note.
    expect(pos(out, "a")).toEqual({ x: W + NOTE_GAP + NOTE.width + GROUP_GAP, y: 0 });
    expect(pos(out, "an")).toEqual({ x: at(out, "a").x + W + NOTE_GAP, y: 0 });
    expect(pos(out, "rn")).toEqual({ x: W + NOTE_GAP, y: 0 });
    expectNoOverlap(out);
  });

  it("is not pushed away by its own notes, but keeps clear of another terminal's", () => {
    const root = terminal("root", 0, 0);
    const child = terminal("a", 5000, 5000);
    const other = terminal("other", 0, 2000);
    const otherNote = noteBeside("on", other, W + NOTE_GAP, 2000);
    const childNote = noteBeside("an", child, 5000 + W + NOTE_GAP, 5000);
    const out = layoutSpawnTree([root, child, childNote, other, otherNote], parents({ a: "root" }), "a")!;
    expect(pos(out, "a")).toEqual({ x: W + GROUP_GAP, y: 0 });
    expect(pos(out, "on")).toEqual({ x: W + NOTE_GAP, y: 2000 });
    expectNoOverlap(out);
  });
});

it("lays out a spawn tree inside a group without creeping: its notes stand inside the frame, which holds them", () => {
  const frame = createGroupFrame({ x: 0, y: 0, width: 2 * 32 + W, height: 48 + H + 56 }, "Olympus", { role: "general", pantheon: "greek" }) as ExcalidrawElement;
  const root = terminal("root", 32, 48, { frameId: frame.id });
  const child = terminal("a", 5000, 5000, { frameId: frame.id });
  const note = noteBeside("rn", root, 32 + W + NOTE_GAP, 48);
  const first = layoutSpawnTree([frame, root, child, note], parents({ a: "root" }), "a")!;
  // The child goes past its spawner's note, which stays beside it; the group grew around both and the note.
  expect(pos(first, "a")).toEqual({ x: 32 + W + NOTE_GAP + NOTE.width + GROUP_GAP, y: 48 });
  expect(pos(first, "rn")).toEqual({ x: 32 + W + NOTE_GAP, y: 48 });
  const grown = at(first, frame.id);
  for (const id of ["root", "a", "rn"]) expect(within(at(first, id), grown), id).toBe(true);
  expect(at(first, "rn").frameId).toBeNull();
  // Laid out again: nothing moves.
  const settled = [...notesClearOfNodes(first)];
  expect(layoutSpawnTree(settled, parents({ a: "root" }), "a")).toBeNull();
});

it("Auto-arrange leaves the canvas as it is when a note opens or closes", () => {
  const a = terminal("a", 0, 0);
  const note = noteBeside("n1", a, W + NOTE_GAP, 0);
  expect(layoutSignature([a, note], () => false)).toBe(layoutSignature([a], () => false));
});
