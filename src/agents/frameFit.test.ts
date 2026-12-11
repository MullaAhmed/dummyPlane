import { describe, expect, it, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { createGroupFrame, withGroupFolded, type Rect } from "@/canvas/groups";
import { withHeld } from "@/canvas/nests";
import { createNodeElement, NODE_SIZE } from "@/canvas/nodeElement";
import { nodesStore } from "@/store/nodes";
import { frameHolding, framesToHold, topLeftOnly } from "./frameFit";
import { GROUP_GAP, overlap, PADDING, PADDING_BOTTOM, PADDING_TOP } from "./groupLayout";
import { withFramesHolding } from "./groupRoom";
import { withGroupItemsKept } from "./groupItemsWatch";

vi.mock("@/ipc/db", () => ({ getSetting: vi.fn(), setSetting: vi.fn().mockResolvedValue(undefined), saveNode: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@excalidraw/excalidraw", () => ({
  CaptureUpdateAction: { NEVER: "never", IMMEDIATELY: "immediately" },
  newElementWith: (e: object, patch: object) => ({ ...e, ...patch }),
}));

/** A group's frame holds its members (./frameFit.ts): its label stands above its top edge, over a member crossing it. */

const { width: W, height: H } = NODE_SIZE.terminal;
const node = (id: string, x: number, y: number, frameId: string | null = null) =>
  ({ ...(createNodeElement("terminal", { x: 0, y: 0 }) as unknown as ExcalidrawElement), id, x, y, frameId }) as ExcalidrawElement;
const group = (id: string, rect: Rect) => ({ ...(createGroupFrame(rect, id, { role: "general", pantheon: "norse" }) as unknown as ExcalidrawElement), id }) as ExcalidrawElement;
const get = (elements: readonly ExcalidrawElement[], id: string) => elements.find((e) => e.id === id)!;
const rectOf = (e: Rect): Rect => ({ x: e.x, y: e.y, width: e.width, height: e.height });

describe("frameHolding", () => {
  const frame = { x: 0, y: 0, width: 1000, height: 1000 };

  it("is the frame itself while every member stands inside it", () => {
    expect(frameHolding(frame, [{ x: 10, y: 5, width: W, height: H }])).toBe(frame);
    expect(frameHolding(frame, [])).toBe(frame);
  });

  it("grows the side a member crosses, to the grid's padding past it: the label's room above, the steps' under", () => {
    // 53 px above the top line, as Cyborg stood: its header under the label.
    expect(frameHolding(frame, [{ x: 100, y: -53, width: W, height: H }])).toEqual({ x: 0, y: -53 - PADDING_TOP, width: 1000, height: 1000 + 53 + PADDING_TOP });
    expect(frameHolding(frame, [{ x: -40, y: 100, width: W, height: H }])).toEqual({ x: -40 - PADDING, y: 0, width: 1000 + 40 + PADDING, height: 1000 });
    expect(frameHolding(frame, [{ x: 500, y: 700, width: W, height: H }])).toEqual({ x: 0, y: 0, width: 500 + W + PADDING, height: 700 + H + PADDING_BOTTOM });
  });

  it("never shrinks, and with `padded` keeps the grid's padding inside every edge", () => {
    expect(frameHolding(frame, [{ x: 400, y: 400, width: 10, height: 10 }])).toBe(frame);
    const near = { x: 10, y: 20, width: W, height: H };
    expect(frameHolding(frame, [near])).toBe(frame);
    expect(frameHolding(frame, [near], true)).toEqual({ x: 10 - PADDING, y: 20 - PADDING_TOP, width: 1000 - 10 + PADDING, height: 1000 - 20 + PADDING_TOP });
  });
});

describe("framesToHold", () => {
  it("lists the groups a member crosses, not a folded one nor a group of groups, nor for a wire or a drawing", () => {
    const g = group("g", { x: 0, y: 0, width: 1000, height: 1000 });
    const folded = { ...group("f", { x: 3000, y: 0, width: 1000, height: 1000 }), customData: withGroupFolded(group("f", { x: 0, y: 0, width: 1, height: 1 }).customData, true) } as ExcalidrawElement;
    const nest = { ...group("n", { x: 6000, y: 0, width: 1000, height: 1000 }), customData: withHeld(group("n", { x: 0, y: 0, width: 1, height: 1 }).customData, ["x", "y"]) } as ExcalidrawElement;
    const text = { ...node("t", 900, 900), type: "text", customData: undefined, frameId: "g", width: 400 } as unknown as ExcalidrawElement;
    const scene = [node("a", 100, -53, "g"), g, node("b", 3100, -500, "f"), folded, node("c", 6100, -500, "n"), nest, text];
    const rects = framesToHold(scene);
    expect([...rects.keys()]).toEqual(["g"]);
    expect(rects.get("g")!.y).toBe(-53 - PADDING_TOP);
  });

  it("splits a growth up and left from the rest: the frames' right and bottom edges where they stood", () => {
    const g = group("g", { x: 0, y: 0, width: 1000, height: 1000 });
    const grown = new Map([["g", { x: -100, y: -200, width: 1500, height: 1600 }]]);
    expect(topLeftOnly([g], grown).get("g")).toEqual({ x: -100, y: -200, width: 1100, height: 1200 });
    expect(topLeftOnly([g], new Map([["g", { x: 0, y: 0, width: 1500, height: 1600 }]])).size).toBe(0);
  });
});

describe("withFramesHolding", () => {
  it("grows the frame up to hold a member above its top line, and what it grew into above moves up, not across the frame", () => {
    nodesStore.setState({ nodes: {} });
    const g = group("g", { x: 0, y: 0, width: 2000, height: 1200 });
    const member = node("m", 100, -53, "g");
    // A terminal right above the frame, its foot 20 px over the top line: the growth reaches it.
    const above = node("u", 100, -53 - PADDING_TOP - H + 20);
    const far = node("far", 5000, 5000);
    const next = withFramesHolding([member, g, above, far])!;
    const frame = get(next, "g");
    expect(frame.y).toBe(-53 - PADDING_TOP);
    expect(frame.x + frame.width).toBe(2000);
    expect(frame.y + frame.height).toBe(1200);
    const u = get(next, "u");
    // Up, by just the room it takes: its x kept, a group's gap clear of the frame.
    expect(u.x).toBe(100);
    expect(u.y + u.height).toBeLessThanOrEqual(frame.y - GROUP_GAP + 0.5);
    expect(u.y).toBeGreaterThan(above.y - 400);
    expect(overlap(u, frame)).toBe(0);
    expect(rectOf(get(next, "far"))).toEqual(rectOf(far));
    // Laid out again, nothing changes.
    expect(withFramesHolding(next)).toBeNull();
  });

  it("is null when every group holds its members", () => {
    const g = group("g", { x: 0, y: 0, width: 2000, height: 1200 });
    expect(withFramesHolding([node("m", 100, 100, "g"), g])).toBeNull();
  });
});

describe("withGroupItemsKept (the drag watch)", () => {
  it("grows the frame when a drag takes a member across its top line, the label off its header", () => {
    nodesStore.setState({ nodes: {} });
    const g = group("g", { x: 0, y: 0, width: 2000, height: 1200 });
    const before = [node("m", 100, 100, "g"), g];
    const after = [node("m", 100, -53, "g"), g];
    const next = withGroupItemsKept(before, after);
    expect(get(next, "g").y).toBe(-53 - PADDING_TOP);
    expect(get(next, "m").frameId).toBe("g");
  });

  it("takes into a group a terminal let go with its middle inside the frame, which Excalidraw left out (the pointer above the top line)", () => {
    nodesStore.setState({ nodes: {} });
    const g = group("g", { x: 0, y: 0, width: 2000, height: 1200 });
    const before = [node("m", 100, 100, "g"), g, node("c", 3000, 0)];
    // Dropped on the frame's top-right edge, its header across the top line: no member, as Celaena stood.
    const after = [node("m", 100, 100, "g"), g, node("c", 1200, -6)];
    const next = withGroupItemsKept(before, after);
    expect(get(next, "c").frameId).toBe("g");
    // Right under its frame in the order, and the frame grown round its header.
    expect(next.findIndex((e) => e.id === "c")).toBeLessThan(next.findIndex((e) => e.id === "g"));
    expect(get(next, "g").y).toBe(-6 - PADDING_TOP);
  });

  it("leaves out a node dragged clean out of the frame, and one that did not move", () => {
    nodesStore.setState({ nodes: {} });
    const g = group("g", { x: 0, y: 0, width: 2000, height: 1200 });
    const before = [node("m", 100, 100, "g"), g, node("still", 1200, 300)];
    // Its middle outside the frame: the user took it out.
    const after = [node("m", 2100, 100), g, node("still", 1200, 300)];
    const next = withGroupItemsKept(before, after);
    expect(get(next, "m").frameId).toBeNull();
    expect(get(next, "still").frameId).toBeNull();
  });
});
