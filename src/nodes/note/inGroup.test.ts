import { describe, expect, it, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { framesToHold } from "@/agents/frameFit";
import { withGroupItemsKept } from "@/agents/groupItemsWatch";
import { cellAt, groupGrid, overlap, PADDING, PADDING_TOP } from "@/agents/groupLayout";
import { withFramesHolding } from "@/agents/groupRoom";
import { placeTerminal } from "@/agents/terminals";
import { createGroupFrame, type Rect } from "@/canvas/groups";
import { createNodeElement, NODE_SIZE } from "@/canvas/nodeElement";
import { nodesStore } from "@/store/nodes";
import { isNoteAway, linkFor, NOTE_GAP, notesClearOfNodes, settleNotes, withNoteLink } from "./link";
import { newNoteRect, withNoteBackBeside } from "./placement";

vi.mock("@/ipc/db", () => ({ getSetting: vi.fn(), setSetting: vi.fn().mockResolvedValue(undefined), saveNode: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { NEVER: "never", IMMEDIATELY: "immediately" },
  newElementWith: (e: object, patch: object) => ({ ...e, ...patch }),
}));

/**
 * A quick note of an agent in a group stands in that group, beside its agent, and the frame holds it (the user's report,
 * 2026-12-17: "Note · Thor" stood half above its group's top edge, outside the group). Every way a note is placed agrees.
 */

const { width: W, height: H } = NODE_SIZE.terminal;
const NOTE = NODE_SIZE.note;

const terminal = (id: string, x: number, y: number, frameId: string | null = null) =>
  ({ ...(createNodeElement("terminal", { x: 0, y: 0 }) as unknown as ExcalidrawElement), id, x, y, frameId }) as ExcalidrawElement;
const group = (id: string, rect: Rect) => ({ ...(createGroupFrame(rect, id, { role: "general", pantheon: "norse" }) as unknown as ExcalidrawElement), id }) as ExcalidrawElement;
function note(id: string, host: ExcalidrawElement, rect: { x: number; y: number }): ExcalidrawElement {
  const e = { ...(createNodeElement("note", { x: 0, y: 0 }) as unknown as ExcalidrawElement), id, x: rect.x, y: rect.y } as ExcalidrawElement;
  return { ...e, customData: withNoteLink(e.customData, linkFor(host.id, e, host)) } as ExcalidrawElement;
}
const get = (elements: readonly ExcalidrawElement[], id: string) => elements.find((e) => e.id === id && !e.isDeleted)!;
const within = (a: Rect, b: Rect) => a.x >= b.x - 0.5 && a.y >= b.y - 0.5 && a.x + a.width <= b.x + b.width + 0.5 && a.y + a.height <= b.y + b.height + 0.5;
/** A note added as src/nodes/note/notes.ts `addNote` writes it: at `newNoteRect`, the frames then grown to hold it. */
function added(elements: readonly ExcalidrawElement[], id: string, hostId: string): ExcalidrawElement[] {
  const host = get(elements, hostId);
  const rect = newNoteRect(elements, host, NOTE);
  const written = [...elements, note(id, host, rect)];
  return withFramesHolding(written) ?? written;
}

describe("a note of an agent in a group", () => {
  it("stands in the group beside its agent, the frame grown to hold it, the next group moved out of its way (Thor's note)", () => {
    nodesStore.setState({ nodes: {} });
    // Thor alone in a group, its frame fitted round it; another group to its right, past where the note goes but not
    // past where the frame grows to hold it.
    const grid = groupGrid(1);
    const g = group("g", { x: 0, y: 0, ...grid });
    const thor = terminal("thor", PADDING, PADDING_TOP, "g");
    const next = group("g2", { x: PADDING + W + NOTE_GAP + NOTE.width + NOTE_GAP + 10, y: 0, ...grid });
    const inNext = terminal("odin", next.x + PADDING, PADDING_TOP, "g2");
    const after = added([thor, g, inNext, next], "n", "thor");

    const n = get(after, "n");
    // Right of Thor, tops level: not above the frame, not outside it.
    expect({ x: n.x, y: n.y }).toEqual({ x: PADDING + W + NOTE_GAP, y: PADDING_TOP });
    expect(n.frameId).toBeNull();
    const frame = get(after, "g");
    expect(within(n, frame)).toBe(true);
    expect(frame.width).toBe(PADDING + W + NOTE_GAP + NOTE.width + PADDING);
    // The group beside it moved whole, right, clear of the grown frame.
    expect(overlap(frame, get(after, "g2"))).toBe(0);
    expect(get(after, "odin").x - get(after, "g2").x).toBe(PADDING);
  });

  it("with another group hard by, stands under its agent in its own group, never in the other one", () => {
    nodesStore.setState({ nodes: {} });
    const grid = groupGrid(1);
    const g = group("g", { x: 0, y: 0, ...grid });
    const thor = terminal("thor", PADDING, PADDING_TOP, "g");
    const next = group("g2", { x: grid.width + 96, y: 0, ...grid });
    const after = added([thor, g, terminal("odin", next.x + PADDING, PADDING_TOP, "g2"), next], "n", "thor");
    const n = get(after, "n");
    expect(overlap(n, get(after, "g2"))).toBe(0);
    expect(isNoteAway(n, get(after, "thor"))).toBe(false);
    expect(within(n, get(after, "g"))).toBe(true);
    expect(overlap(get(after, "g"), get(after, "g2"))).toBe(0);
  });

  it("in a packed grid, stands beside its agent (not past the next column) in the frame, covering no member", () => {
    nodesStore.setState({ nodes: {} });
    const grid = groupGrid(4);
    // Two columns of two: right of a0 is b0, under it a1.
    const g = group("g", { x: 0, y: 0, width: 2 * PADDING + 2 * W + 32, height: grid.height });
    const cells = [cellAt(g, 0, 0), cellAt(g, 0, 1), cellAt(g, 1, 0), cellAt(g, 1, 1)];
    const members = ["a0", "a1", "b0", "b1"].map((id, i) => terminal(id, cells[i].x, cells[i].y, "g"));
    const after = added([...members, g], "n", "a0");

    const n = get(after, "n");
    expect(isNoteAway(n, get(after, "a0"))).toBe(false);
    for (const m of ["a0", "a1", "b0", "b1"]) expect(overlap(n, get(after, m)), m).toBe(0);
    expect(within(n, get(after, "g"))).toBe(true);
  });

  it("comes back beside its agent in the group (Back beside), the frame holding it", () => {
    nodesStore.setState({ nodes: {} });
    const grid = groupGrid(1);
    const g = group("g", { x: 0, y: 0, ...grid });
    const thor = terminal("thor", PADDING, PADDING_TOP, "g");
    const back = withNoteBackBeside([thor, g, note("n", thor, { x: 5000, y: -3000 })], "n")!;
    const after = withFramesHolding(back) ?? back;
    expect(within(get(after, "n"), get(after, "g"))).toBe(true);
    expect(get(after, "n").x).toBe(PADDING + W + NOTE_GAP);
  });

  it("is held where its link puts it: a note the user left far from its agent is not, and the frame does not stretch to it", () => {
    const grid = groupGrid(1);
    const g = group("g", { x: 0, y: 0, width: grid.width + NOTE_GAP + NOTE.width, height: grid.height });
    const thor = terminal("thor", PADDING, PADDING_TOP, "g");
    expect(framesToHold([thor, g, note("n", thor, { x: PADDING + W + NOTE_GAP, y: PADDING_TOP })]).size).toBe(0);
    expect(framesToHold([thor, g, note("far", thor, { x: 6000, y: 4000 })]).size).toBe(0);
    // One beside it, past the frame's edge: the frame grows.
    expect(framesToHold([thor, g, note("n", thor, { x: PADDING + W + NOTE_GAP, y: PADDING_TOP + 400 })]).get("g")?.height).toBeGreaterThan(g.height);
  });

  it("goes with its group dragged: once the note watch settles it, the frame holds it as it stood, and the two watches agree", () => {
    nodesStore.setState({ nodes: {} });
    const grid = groupGrid(1);
    const g = group("g", { x: 0, y: 0, width: grid.width + NOTE_GAP + NOTE.width, height: grid.height });
    const thor = terminal("thor", PADDING, PADDING_TOP, "g");
    const n = note("n", thor, { x: PADDING + W + NOTE_GAP, y: PADDING_TOP });
    const before = [thor, g, n];
    // Excalidraw moves a frame's children with it: the note, in no frame, waits for the note watch.
    const dragged = [{ ...thor, x: thor.x + 700, y: thor.y + 300 }, { ...g, x: 700, y: 300 }, n] as ExcalidrawElement[];
    // Whichever watch runs first, the frame is not grown toward where the note stood.
    expect(withGroupItemsKept(before, dragged)).toBe(dragged);
    let scene: readonly ExcalidrawElement[] = dragged;
    let rounds = 0;
    for (; rounds < 5; rounds++) {
      const settled = notesClearOfNodes(settleNotes(scene));
      const kept = withGroupItemsKept(settled, settled);
      if (kept === scene) break;
      scene = kept;
    }
    expect(rounds).toBeLessThanOrEqual(2);
    expect(within(get(scene, "n"), get(scene, "g"))).toBe(true);
    expect({ x: get(scene, "g").width, y: get(scene, "g").height }).toEqual({ x: g.width, y: g.height });
  });

  it("is never landed on by a new agent of the group: its cell is clear of the members' notes", () => {
    nodesStore.setState({ nodes: {} });
    const grid = groupGrid(1);
    const g = group("g", { x: 0, y: 0, width: grid.width + NOTE_GAP + NOTE.width, height: grid.height });
    const thor = terminal("thor", PADDING, PADDING_TOP, "g");
    // A note under Thor, where the grid's next cell is.
    const n = note("n", thor, { x: PADDING, y: PADDING_TOP + H + 40 });
    const after = placeTerminal([thor, g, n], terminal("new", 0, 0), "g");
    expect(overlap(get(after, "new"), get(after, "n"))).toBe(0);
    expect(get(after, "new").frameId).toBe("g");
  });
});
