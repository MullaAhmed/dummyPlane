import { expect, it } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { changesOf, sendable, drawingOf } from "./canvasEdits";
import { PIECE_POINTS, PIECES_MOST } from "./editWire";

const element = (id: string, more: object = {}) =>
  ({ id, type: "rectangle", x: 0, y: 0, width: 10, height: 10, frameId: null, angle: 0, strokeColor: "#000000", backgroundColor: "transparent", fillStyle: "solid", strokeWidth: 1, strokeStyle: "solid", roughness: 0, opacity: 100, roundness: null, seed: 1, groupIds: [], boundElements: null, isDeleted: false, version: 1, ...more }) as unknown as ExcalidrawElement;
const node = (id: string, more: object = {}) => element(id, { type: "embeddable", customData: { kind: "terminal" }, ...more });
const wire = (id: string, more: object = {}) => element(id, { type: "arrow", points: [[0, 0], [5, 5]], customData: { dummyplane: { kind: "wire" } }, startBinding: { elementId: "a" }, endBinding: { elementId: "b" }, ...more });
const given = (...elements: ExcalidrawElement[]) => new Map(elements.map((e) => [e.id, e]));
const none = { spots: [], drawings: [], erased: [], local: [], back: false };

it("what nobody touched is no change, whatever its version", () => {
  expect(changesOf(given(node("a"), element("d")), [node("a", { version: 9 }), element("d", { seed: 1, version: 4 })])).toEqual(none);
});

it("a node moved is its place alone; one made, deleted or renamed here is put back", () => {
  const moved = changesOf(given(node("a")), [node("a", { x: 50, frameId: "g" })]);
  expect(moved.spots).toEqual([{ id: "a", x: 50, y: 0, width: 10, height: 10, frame: "g" }]);
  expect(moved).toMatchObject({ drawings: [], erased: [], back: false });
  expect(changesOf(given(node("a")), [node("a", { isDeleted: true })])).toEqual({ ...none, back: true });
  expect(changesOf(given(), [node("copy")])).toEqual({ ...none, back: true });
  expect(changesOf(given(node("a")), [])).toEqual({ ...none, back: true });
  expect(changesOf(given(), [element("i", { type: "image" }), element("f", { type: "frame" })])).toEqual({ ...none, back: true });
});

it("a drawing moved is its place; made, restyled or resized it goes whole; erased by its id", () => {
  const was = given(element("d"));
  expect(changesOf(was, [element("d", { y: 9 })])).toMatchObject({ spots: [{ id: "d", y: 9 }], drawings: [] });
  expect(changesOf(was, [element("d", { width: 40 })])).toMatchObject({ spots: [], drawings: [{ id: "d", width: 40 }] });
  expect(changesOf(was, [element("d", { strokeColor: "#c2603f" })]).drawings).toHaveLength(1);
  expect(changesOf(was, [element("d", { isDeleted: true })])).toEqual({ ...none, erased: ["d"] });
  expect(changesOf(given(), [element("n", { isDeleted: true })])).toEqual(none);
});

it("a wire that follows its node is shown so meanwhile, and never sent; one deleted is put back", () => {
  const followed = changesOf(given(node("a"), wire("w")), [node("a", { x: 9 }), wire("w", { x: 9 })]);
  expect(followed.spots.map(({ id }) => id)).toEqual(["a"]);
  expect(followed.drawings).toEqual([]);
  expect(followed.local.map(({ id }) => id)).toEqual(["a", "w"]);
  expect(changesOf(given(wire("w")), [wire("w", { isDeleted: true })])).toEqual({ ...none, back: true });
});

it("many drawings go in as few edits as fit, a long one in pieces alone, and one past all pieces in none", () => {
  const stroke = (id: string, count: number) => drawingOf(element(id, { type: "freedraw", points: Array.from({ length: count }, (_, n) => [n, n]), pressures: [], simulatePressure: true }));
  expect(sendable([stroke("a", 3), stroke("b", 3)])).toMatchObject([{ drawings: [{ id: "a" }, { id: "b" }], parts: [] }]);
  const long = sendable([stroke("a", 3), stroke("long", PIECE_POINTS * 2 + 1)])!;
  const one = long.find(({ parts }) => parts.length > 0)!;
  expect(one.drawings).toEqual([expect.objectContaining({ id: "long", pieces: 3 })]);
  expect(one.drawings[0].points).toBeUndefined();
  expect(one.parts.map(({ piece, points }) => [piece, points.length])).toEqual([[0, PIECE_POINTS], [1, PIECE_POINTS], [2, 1]]);
  expect(sendable([stroke("endless", PIECE_POINTS * PIECES_MOST + 1)])).toBeNull();
  const heavy = sendable(Array.from({ length: 12 }, (_, n) => stroke(`s${n}`, 900)))!;
  expect(heavy.length).toBeGreaterThan(1);
  for (const { drawings } of heavy) expect(new TextEncoder().encode(JSON.stringify(drawings)).length).toBeLessThan(60_000);
});
