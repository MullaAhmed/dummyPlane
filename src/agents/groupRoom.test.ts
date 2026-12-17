import { describe, expect, it, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { createGroupFrame, type Rect } from "@/canvas/groups";
import { createNodeElement, NODE_SIZE } from "@/canvas/nodeElement";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { placeBeside } from "./placeBeside";
import { cellAt, frameAround, GROUP_GAP, groupGrid, NODE_GAP, overlap, PADDING, PADDING_TOP } from "./groupLayout";
import { spawnLayoutOf } from "./spawnTree";
import { placeTerminal } from "./terminals";
import { withWire } from "./wires";

vi.mock("@/ipc/db", () => ({ getSetting: vi.fn(), setSetting: vi.fn().mockResolvedValue(undefined), saveNode: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { NEVER: "never", IMMEDIATELY: "immediately" },
  newElementWith: (e: object, patch: object) => ({ ...e, ...patch }),
}));

/** Agents opening in a group grow its frame: what it then covers moves out of its way (./groupRoom.ts). */

const { width: W, height: H } = NODE_SIZE.terminal;

const node = (kind: "terminal" | "output", id: string, x: number, y: number, frameId: string | null = null) =>
  ({ ...(createNodeElement(kind, { x: 0, y: 0 }) as unknown as ExcalidrawElement), id, x, y, frameId }) as ExcalidrawElement;
const group = (id: string, rect: Rect) => ({ ...(createGroupFrame(rect, id, { role: "general", pantheon: "norse" }) as unknown as ExcalidrawElement), id }) as ExcalidrawElement;
const get = (elements: readonly ExcalidrawElement[], id: string) => elements.find((e) => e.id === id)!;
const at = (elements: readonly ExcalidrawElement[], id: string) => ({ x: get(elements, id).x, y: get(elements, id).y });
/** No two of `ids` cover one another. */
const apart = (elements: readonly ExcalidrawElement[], ids: readonly string[]) =>
  ids.forEach((a, i) => ids.slice(i + 1).forEach((b) => expect(overlap(get(elements, a), get(elements, b)), `${a} ${b}`).toBe(0)));

function record(spawnedBy?: string) {
  const payload: TerminalPayload = { title: "", name: "", agent: "claude", cwd: "/", shell: "default", command: "", ...(spawnedBy ? { spawnedBy } : {}) };
  return { workspaceId: "w", kind: "terminal" as const, payload };
}

describe("a group's frame grown by a new agent", () => {
  it("pushes an unrelated terminal right of it out of its way, and the group beyond it in turn, what it never reached staying", () => {
    nodesStore.setState({ nodes: {} });
    // A full column of four: the next agent opens a column to the right, the frame growing over its neighbour.
    const grid = groupGrid(4);
    const frame = group("g", { x: 0, y: 0, width: grid.width, height: grid.height });
    const members = [0, 1, 2, 3].map((row) => node("terminal", `m${row}`, cellAt(frame, 0, row).x, cellAt(frame, 0, row).y, "g"));
    const neighbour = node("terminal", "u", grid.width + GROUP_GAP, 100);
    const other = group("g2", { x: neighbour.x + W + GROUP_GAP, y: 0, width: grid.width, height: grid.height });
    const inOther = node("terminal", "o", other.x + PADDING, PADDING_TOP, "g2");
    const below = node("terminal", "far", 0, grid.height + 4000);
    const scene = [...members, frame, neighbour, inOther, other, below];
    const after = placeTerminal(scene, node("terminal", "new", 0, 0), "g");

    const grown = get(after, "g");
    expect(grown.width).toBeGreaterThan(frame.width);
    expect(at(after, "new")).toEqual({ x: cellAt(frame, 1, 0).x, y: cellAt(frame, 1, 0).y });
    // Right of the frame it stood, right it goes, its height kept, a group's gap clear of the frame.
    expect(at(after, "u")).toEqual({ x: grown.x + grown.width + GROUP_GAP, y: 100 });
    // The group beyond it moves whole, its member with it, as far as the room the terminal now takes asks.
    const dx = get(after, "g2").x - other.x;
    expect(dx).toBeGreaterThan(0);
    expect(at(after, "o")).toEqual({ x: inOther.x + dx, y: inOther.y });
    apart(after, ["g", "u", "g2"]);
    expect(get(after, "far")).toBe(below);
  });

  it("moves nothing when the grown frame covers nothing", () => {
    nodesStore.setState({ nodes: {} });
    const grid = groupGrid(4);
    const frame = group("g", { x: 0, y: 0, width: grid.width, height: grid.height });
    const members = [0, 1, 2, 3].map((row) => node("terminal", `m${row}`, cellAt(frame, 0, row).x, cellAt(frame, 0, row).y, "g"));
    const neighbour = node("terminal", "u", 3 * grid.width, 0);
    const after = placeTerminal([...members, frame, neighbour], node("terminal", "new", 0, 0), "g");
    expect(get(after, "u")).toBe(neighbour);
  });
});

describe("a group's frame grown by its spawn tree's layout", () => {
  it("lays a new sub-agent out at its flowchart's place and pushes the terminal under the frame down, out of its way", () => {
    nodesStore.setState({ nodes: { root: record(), a: record("root"), b: record("root"), u: record() } });
    // "Batman's sub-agents": Batman and his first sub-agent, side by side, the frame fitted around them.
    const root = node("terminal", "root", PADDING, PADDING_TOP, "g");
    const a = node("terminal", "a", root.x + W + GROUP_GAP, root.y, "g");
    const frame = group("g", frameAround([root, a]));
    // An unrelated agent just under the frame, under the column the sub-agents take.
    const under = node("terminal", "u", a.x, frame.y + frame.height + GROUP_GAP);
    const scene = withWire([root, a, frame, under], "root", "a", "calm", true);
    // spawn_agent's placement (the group's next cell, room made), its wire, then the spawn reflow.
    const placed = withWire(placeTerminal(scene, node("terminal", "b", 0, 0), "g"), "root", "b", undefined, true);
    const after = spawnLayoutOf(placed, "b")!;
    expect(after).not.toBeNull();

    // The tree keeps its place: Batman and his first sub-agent where they were, the new one under that one.
    expect(at(after, "root")).toEqual(at(scene, "root"));
    expect(at(after, "a")).toEqual(at(scene, "a"));
    expect(at(after, "b").x).toBe(at(after, "a").x);
    expect(at(after, "b").y).toBeGreaterThan(at(after, "a").y + H);
    const grown = get(after, "g");
    for (const id of ["root", "a", "b"]) {
      const e = get(after, id);
      expect(e.frameId, id).toBe("g");
      expect(e.y + e.height, id).toBeLessThanOrEqual(grown.y + grown.height);
    }
    // Below the frame it stood, below it goes, its column kept.
    expect(at(after, "u").x).toBe(under.x);
    expect(at(after, "u").y).toBeGreaterThanOrEqual(grown.y + grown.height);
    apart(after, ["g", "u"]);
    // Laid out again, nothing moves.
    expect(spawnLayoutOf(after, "b")).toBeNull();
  });
});

describe("what goes with a group, outside its frame", () => {
  it("is never covered by a new sub-agent: a member's board the frame grows over comes into it, beside its agent", () => {
    nodesStore.setState({ nodes: { root: record(), a: record("root"), b: record("root") } });
    const root = node("terminal", "root", PADDING, PADDING_TOP, "g");
    const a = node("terminal", "a", root.x + W + GROUP_GAP, root.y, "g");
    const frame = group("g", frameAround([root, a]));
    // a's board, outside the frame, under a's column: where its next sibling would go.
    const board = {
      ...(createNodeElement("kanban", { x: 0, y: 0 }) as unknown as ExcalidrawElement),
      id: "board",
      x: a.x,
      y: frame.y + frame.height + GROUP_GAP,
      frameId: null,
      customData: { ...createNodeElement("kanban", { x: 0, y: 0 }).customData, attachedTo: "a" },
    } as ExcalidrawElement;
    const scene = withWire([root, a, frame, board], "root", "a", "calm", true);
    const placed = withWire(placeTerminal(scene, node("terminal", "b", 0, 0), "g"), "root", "b", undefined, true);
    const after = spawnLayoutOf(placed, "b") ?? placed;
    for (const id of ["root", "a", "b"]) expect(overlap(get(after, id), get(after, "board")), id).toBe(0);
    expect(get(after, "board").frameId).toBe("g");
    expect(at(after, "board")).toEqual({ x: get(after, "a").x + W + NODE_GAP, y: get(after, "a").y });
    // Its siblings keep the one column, whatever the board's place was.
    expect(at(after, "b").x).toBe(at(after, "a").x);
  });
});

describe("a group's frame grown by an output its agent shows", () => {
  it("puts the output beside its agent and pushes the terminal right of the frame out of its way", () => {
    nodesStore.setState({ nodes: {} });
    const agent = node("terminal", "agent", PADDING, PADDING_TOP, "g");
    const frame = group("g", frameAround([agent]));
    const neighbour = node("terminal", "u", frame.x + frame.width + GROUP_GAP, 0);
    const output = node("output", "out", 0, 0);
    const after = placeBeside([agent, frame, neighbour], output, "agent");
    expect(at(after, "out")).toEqual({ x: agent.x + W + NODE_GAP, y: agent.y });
    expect(get(after, "out").frameId).toBe("g");
    const grown = get(after, "g");
    expect(at(after, "u")).toEqual({ x: grown.x + grown.width + GROUP_GAP, y: 0 });
    apart(after, ["g", "u"]);
  });
});
