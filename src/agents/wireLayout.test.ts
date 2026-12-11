import { describe, expect, it } from "vitest";
import type { ExcalidrawArrowElement, ExcalidrawElbowArrowElement, ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { createNodeElement, NODE_SIZE } from "@/canvas/nodeElement";
import { createWire, faceWires, framedWires, misfacedWires, rerouteWires, wireForms, withWire, withWireForms } from "./wires";

/**
 * The wires of a scene laid out together (./wires.ts `wireForms`): in the user's "Throne of Glass" every wire left a
 * node from one point per side, the runs lay on one another and went through other terminals.
 */

const { width: W, height: H } = NODE_SIZE.terminal;
type Point = { x: number; y: number };
const terminal = (id: string, x: number, y: number) => ({ ...(createNodeElement("terminal", { x: 0, y: 0 }) as unknown as ExcalidrawElement), id, x, y }) as ExcalidrawElement;
const board = (id: string, x: number, y: number) => ({ ...(createNodeElement("kanban", { x: 0, y: 0 }) as unknown as ExcalidrawElement), id, x, y }) as ExcalidrawElement;
const get = (elements: readonly ExcalidrawElement[], id: string) => elements.find((e) => e.id === id)!;
const wireOf = (elements: readonly ExcalidrawElement[], from: string, to: string) =>
  elements.find((e) => e.type === "arrow" && (e as ExcalidrawArrowElement).startBinding?.elementId === from && (e as ExcalidrawArrowElement).endBinding?.elementId === to) as ExcalidrawElbowArrowElement;
/** A wire's corners on the scene. */
const corners = (wire: ExcalidrawArrowElement): Point[] => wire.points.map(([x, y]) => ({ x: wire.x + x, y: wire.y + y }));
const crosses = (a: Point, b: Point, box: ExcalidrawElement) =>
  Math.min(a.x, b.x) < box.x + box.width && Math.max(a.x, b.x) > box.x && Math.min(a.y, b.y) < box.y + box.height && Math.max(a.y, b.y) > box.y;
const through = (wire: ExcalidrawArrowElement, box: ExcalidrawElement) => corners(wire).some((c, i, all) => i > 0 && crosses(all[i - 1], c, box));
/** Whether two axis-aligned runs meet (cross or lie on one another). */
function runsMeet(a1: Point, a2: Point, b1: Point, b2: Point): boolean {
  const ax = [Math.min(a1.x, a2.x), Math.max(a1.x, a2.x)];
  const ay = [Math.min(a1.y, a2.y), Math.max(a1.y, a2.y)];
  const bx = [Math.min(b1.x, b2.x), Math.max(b1.x, b2.x)];
  const by = [Math.min(b1.y, b2.y), Math.max(b1.y, b2.y)];
  return ax[0] <= bx[1] && bx[0] <= ax[1] && ay[0] <= by[1] && by[0] <= ay[1];
}
/** Whether two wires meet anywhere but at a shared end. */
function wiresMeet(a: ExcalidrawArrowElement, b: ExcalidrawArrowElement): boolean {
  const ca = corners(a);
  const cb = corners(b);
  for (let i = 1; i < ca.length; i++) for (let j = 1; j < cb.length; j++) if (runsMeet(ca[i - 1], ca[i], cb[j - 1], cb[j])) return true;
  return false;
}
const wired = (scene: ExcalidrawElement[], pairs: [string, string][]) => pairs.reduce((acc, [a, b]) => withWire(acc, a, b), scene);

describe("wireForms: a side's wires fan out", () => {
  it("keeps the middle of a side that holds one wire, as before", () => {
    const scene = wired([terminal("a", 0, 0), terminal("b", 2000, 0)], [["a", "b"]]);
    const wire = wireOf(scene, "a", "b");
    expect(wire.startBinding!.fixedPoint).toEqual([1 + 5 / W, 0.5001]);
    expect(wire.endBinding!.fixedPoint).toEqual([-5 / W, 0.5001]);
    expect(wire.points).toEqual(createWire(get(scene, "a"), get(scene, "b")).points);
  });

  it("spreads three wires out of one side SLOT apart, in the order of their far ends, none from one point", () => {
    // Created in a scrambled order: the layout orders them by where their far ends stand.
    const scene = wired([terminal("a", 0, 0), terminal("low", 2000, 1200), terminal("mid", 2000, 0), terminal("high", 2000, -1200)], [
      ["a", "low"],
      ["a", "high"],
      ["a", "mid"],
    ]);
    const ratio = (to: string) => wireOf(scene, "a", to).startBinding!.fixedPoint[1];
    expect(ratio("high")).toBeLessThan(ratio("mid"));
    expect(ratio("mid")).toBe(0.5001);
    expect(ratio("low")).toBeGreaterThan(ratio("mid"));
    expect((ratio("mid") - ratio("high")) * H).toBeCloseTo(24, 0);
    // No two of them meet past their node.
    const all = ["low", "mid", "high"].map((to) => wireOf(scene, "a", to));
    for (const [i, a] of all.entries()) for (const b of all.slice(i + 1)) expect(wiresMeet(a, b)).toBe(false);
  });

  it("brings six agents' wires into a board's side at six points, in the order of the agents", () => {
    const agents = [0, 1, 2, 3, 4, 5].map((i) => terminal(`t${i}`, 0, i * (H + 56)));
    const scene = wired([...agents, board("k", 2400, 1000)], agents.map((a) => [a.id, "k"] as [string, string]));
    const ends = agents.map((a) => wireOf(scene, a.id, "k").endBinding!.fixedPoint[1]);
    expect(new Set(ends).size).toBe(6);
    expect([...ends].sort((x, y) => x - y)).toEqual(ends);
  });
});

describe("wireForms: routes go round the nodes in their way", () => {
  it("joins two terminals of one column round the one between them, by their right sides", () => {
    const scene = wired([terminal("top", 0, 0), terminal("between", 0, H + 56), terminal("bottom", 0, 2 * (H + 56))], [["top", "bottom"]]);
    const wire = wireOf(scene, "top", "bottom");
    expect(through(wire, get(scene, "between"))).toBe(false);
    expect(wire.startBinding!.fixedPoint[0]).toBeGreaterThan(1);
    expect(wire.endBinding!.fixedPoint[0]).toBeGreaterThan(1);
  });

  it("takes the channel nearest the middle that crosses none: round a node standing on the middle one", () => {
    const blocker = terminal("x", 1300, 500);
    const scene = wired([terminal("a", 0, 0), terminal("b", 2600, 1400), blocker], [["a", "b"]]);
    const wire = wireOf(scene, "a", "b");
    expect(through(wire, blocker)).toBe(false);
    // Plain Z without the blocker: the middle channel.
    const plain = wired([terminal("a", 0, 0), terminal("b", 2600, 1400)], [["a", "b"]]);
    expect(through(wireOf(plain, "a", "b"), blocker)).toBe(true);
  });

  it("draws two runs that would lie on one another in one channel apart, without crossing", () => {
    const scene = wired([terminal("a", 0, 0), terminal("b1", 1800, 600), terminal("b2", 1800, 1200)], [
      ["a", "b1"],
      ["a", "b2"],
    ]);
    const one = wireOf(scene, "a", "b1");
    const two = wireOf(scene, "a", "b2");
    const channel = (w: ExcalidrawArrowElement) => corners(w)[1].x;
    expect(Math.abs(channel(one) - channel(two))).toBeCloseTo(10, 5);
    expect(wiresMeet(one, two)).toBe(false);
  });
});

describe("wireForms: laid out once is laid out", () => {
  it("changes nothing when laid out again, and lists no wire as out of its form", () => {
    const scene = wired([terminal("a", 0, 0), terminal("b", 0, H + 56), terminal("c", 0, 2 * (H + 56)), terminal("d", 2000, 300), board("k", 2000, 1400)], [
      ["a", "c"],
      ["a", "d"],
      ["b", "d"],
      ["a", "k"],
      ["b", "k"],
      ["c", "k"],
    ]);
    expect(withWireForms(scene)).toBe(scene);
    expect(misfacedWires(scene)).toEqual([]);
    expect(faceWires(scene)).toBe(scene);
    expect(wireForms(scene).size).toBe(6);
  });

  it("lays out again the wires beside a moved node, their slots moving with it", () => {
    const scene = wired([terminal("a", 0, 0), terminal("b", 2000, -800), terminal("c", 2000, 800)], [
      ["a", "b"],
      ["a", "c"],
    ]);
    // c moves above b: the two wires swap their slots on a's right side.
    const moved = scene.map((e) => (e.id === "c" ? ({ ...e, y: -1600 } as ExcalidrawElement) : e));
    const next = rerouteWires(moved, new Set(["c"]));
    expect(wireOf(next, "a", "c").startBinding!.fixedPoint[1]).toBeLessThan(wireOf(next, "a", "b").startBinding!.fixedPoint[1]);
    expect(misfacedWires(next)).toEqual([]);
  });

  it("keeps a vertical tree's trunk in the middle of its parent's bottom", () => {
    const parent = terminal("p", 0, 0);
    const kids = [terminal("k1", 0, H + 200), terminal("k2", W + 32, H + 200)];
    const scene: ExcalidrawElement[] = [parent, ...kids, ...kids.map((k) => createWire(parent, k, undefined, { spawn: true, down: true }) as unknown as ExcalidrawElement)];
    const laid = withWireForms(scene);
    for (const k of kids) expect(wireOf(laid, "p", k.id).startBinding!.fixedPoint).toEqual([0.5001, 1 + 5 / H]);
  });
});

describe("framedWires", () => {
  it("lists the wires a frame took in (its resize), which it would clip at its edge", () => {
    const scene = wired([terminal("a", 0, 0), terminal("b", 2000, 0)], [["a", "b"]]);
    const wire = wireOf(scene, "a", "b");
    expect(framedWires(scene)).toEqual([]);
    expect(framedWires(scene.map((e) => (e === (wire as unknown as ExcalidrawElement) ? ({ ...e, frameId: "g" } as ExcalidrawElement) : e)))).toEqual([wire.id]);
  });
});

describe("a wire the user shaped by hand", () => {
  // Excalidraw keeps a dragged elbow segment in `fixedSegments`; the layout's forms have none.
  const shaped = (scene: readonly ExcalidrawElement[], from: string, to: string) => {
    const wire = wireOf(scene, from, to) as ExcalidrawElbowArrowElement;
    const segment = { start: wire.points[1], end: wire.points[2], index: 2 } as unknown as NonNullable<ExcalidrawElbowArrowElement["fixedSegments"]>[number];
    const bent = { ...wire, points: wire.points.map(([x, y], i) => [x, i === 1 || i === 2 ? y + 60 : y]), fixedSegments: [segment] } as unknown as ExcalidrawElement;
    return scene.map((e) => (e.id === wire.id ? bent : e));
  };

  it("keeps its shape through the upkeep, a wire added beside it included", () => {
    const scene = shaped(withWireForms(wired([terminal("a", 0, 0), terminal("b", 2000, 900)], [["a", "b"]])), "a", "b");
    expect(misfacedWires(scene)).toEqual([]);
    expect(faceWires(scene)).toBe(scene);
    const added = withWire([...scene, terminal("c", 2000, -900)], "a", "c");
    expect(wireOf(added, "a", "b")).toBe(wireOf(scene, "a", "b"));
  });

  it("is laid out again when the app moves one of its ends, and not when it moves another node", () => {
    const scene = shaped(withWireForms(wired([terminal("a", 0, 0), terminal("b", 2000, 900), terminal("c", 0, 2000)], [["a", "b"]])), "a", "b");
    const kept = scene.map((e) => (e.id === "c" ? ({ ...e, x: 300 } as ExcalidrawElement) : e));
    expect(wireOf(rerouteWires(kept, new Set(["c"])), "a", "b")).toBe(wireOf(scene, "a", "b"));
    const moved = scene.map((e) => (e.id === "b" ? ({ ...e, y: 1200 } as ExcalidrawElement) : e));
    const rerouted = wireOf(rerouteWires(moved, new Set(["b"])), "a", "b") as ExcalidrawElbowArrowElement;
    expect(rerouted.fixedSegments).toBeNull();
  });
});
