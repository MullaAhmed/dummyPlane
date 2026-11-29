import { describe, expect, it } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { createNodeElement } from "@/canvas/nodeElement";
import { frameAround, NODE_GAP, overlap } from "./groupLayout";
import { drawingSpot } from "./placeDrawing";

const terminal = (id: string, x: number, y: number, fields: Record<string, unknown> = {}) =>
  ({ ...createNodeElement("terminal", { x: 0, y: 0 }), id, x, y, ...fields }) as unknown as ExcalidrawElement;
const frame = (id: string, rect: { x: number; y: number; width: number; height: number }) =>
  ({ id, type: "frame", ...rect, angle: 0, groupIds: [], frameId: null, isDeleted: false, customData: { dummyplane: { kind: "group", role: "general", pantheon: "norse" } } }) as unknown as ExcalidrawElement;
const shape = (id: string, x: number, y: number, fields: Record<string, unknown> = {}) =>
  ({ id, type: "rectangle", x, y, width: 200, height: 100, angle: 0, groupIds: [], frameId: null, isDeleted: false, ...fields }) as unknown as ExcalidrawElement;

const SIZE = { width: 400, height: 300 };
const boxAt = (spot: { x: number; y: number } | null) => ({ ...spot!, ...SIZE });

describe("drawingSpot", () => {
  it("puts a drawing right of its agent, tops level, when nothing stands there", () => {
    const batman = terminal("batman", 0, 0);
    expect(drawingSpot([batman], SIZE, "batman")).toMatchObject({ x: batman.width + NODE_GAP, y: 0 });
  });

  it("puts it right of the agent's group frame, never in a frame", () => {
    const batman = terminal("batman", 0, 0, { frameId: "g" });
    const group = frame("g", frameAround([batman]));
    const spot = drawingSpot([group, batman], SIZE, "batman")!;
    expect(spot.x).toBeGreaterThanOrEqual(group.x + group.width + NODE_GAP);
    expect(overlap(boxAt(spot), group)).toBe(0);
  });

  it("keeps clear of a node, of the drawings already there (an agent's as one box) and of what it must avoid", () => {
    const batman = terminal("batman", 0, 0);
    const neighbour = terminal("robin", batman.width + NODE_GAP, 0);
    const blocked = drawingSpot([batman, neighbour], SIZE, "batman")!;
    expect(overlap(boxAt(blocked), neighbour)).toBe(0);

    // An agent's drawing in two pieces far apart: the room between them is its too.
    const mark = { groupIds: ["d1"], customData: { dummyplane: { kind: "drawing", drawing: "d1", drawnBy: "batman" } } };
    const left = shape("a", batman.width + NODE_GAP, 0, mark);
    const right = shape("b", batman.width + NODE_GAP + 600, 200, mark);
    const spot = drawingSpot([batman, left, right], SIZE, "batman")!;
    expect(overlap(boxAt(spot), { x: left.x, y: 0, width: 800, height: 300 })).toBe(0);

    const lane = { x: batman.width, y: -5000, width: 2000, height: 10_000 };
    const clear = drawingSpot([batman], SIZE, "batman", [lane])!;
    expect(overlap(boxAt(clear), lane)).toBe(0);
  });

  it("has no spot for an agent no longer on the scene", () => {
    expect(drawingSpot([terminal("batman", 0, 0, { isDeleted: true })], SIZE, "batman")).toBeNull();
  });
});
