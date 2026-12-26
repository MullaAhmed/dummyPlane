// @vitest-environment happy-dom
/** A canvas edited: what a hand holds is not pulled away, what it changed goes once it lets go, from the version it took it at. */
import { beforeEach, expect, it, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { createCanvasEditing } from "./editing";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { NEVER: "never" } }));

type Mutable = { -readonly [Key in keyof ExcalidrawElement]: ExcalidrawElement[Key] };
const element = (id: string, more: object = {}) =>
  ({ id, type: "embeddable", x: 0, y: 0, width: 10, height: 10, frameId: null, isDeleted: false, version: 1, customData: { kind: "terminal" }, ...more }) as unknown as ExcalidrawElement;
const drawn = (id: string, more: object = {}) => element(id, { type: "rectangle", groupIds: [], seed: 1, customData: undefined, ...more });

let scene: ExcalidrawElement[];
let app: Record<string, unknown>;
const make = vi.fn(async () => null);
let editing: ReturnType<typeof createCanvasEditing>;
const at = (seq: number, elements: ExcalidrawElement[]) => ({ elements, run: "r", seq });
const x = (id: string) => scene.find((e) => e.id === id)?.x;
const drag = (id: string, to: number) => {
  editing.touch();
  app = { ...app, selectedElementIds: { [id]: true }, selectedElementsAreBeingDragged: true };
  (scene.find((e) => e.id === id) as Mutable).x = to;
  editing.changed();
};
const drop = () => {
  app = { ...app, selectedElementsAreBeingDragged: false };
  editing.changed();
  vi.runAllTimers();
};

beforeEach(() => {
  vi.useFakeTimers();
  make.mockClear();
  scene = [];
  app = { selectedElementIds: {}, activeTool: { type: "selection" }, cursorButton: "up" };
  editing = createCanvasEditing("c", { getAppState: () => app as never, getSceneElementsIncludingDeleted: () => scene as never, updateScene: ({ elements }) => void (scene = [...elements!] as ExcalidrawElement[]) }, make as never);
  editing.show(at(5, [element("a"), element("b"), drawn("d")]));
  editing.turn(true);
});

it("looked at, it asks for nothing, whatever changes in it", () => {
  editing.turn(false);
  drag("a", 40);
  drop();
  expect(make).not.toHaveBeenCalled();
});

it("a drag goes once, when it ends, and what the window told is not changed under it", () => {
  const told = [element("a"), element("b")];
  editing.show(at(6, told));
  drag("a", 20);
  drag("a", 40);
  vi.runAllTimers();
  expect(make).not.toHaveBeenCalled();
  drop();
  expect(make.mock.calls).toEqual([["place", { canvasId: "c", run: "r", seq: 6, spots: [expect.objectContaining({ id: "a", x: 40 })] }, { local: [expect.objectContaining({ id: "a", x: 40 })] }]]);
  expect(told[0].x).toBe(0);
});

it("what the window tells during a drag shows at once, but for what the hand holds, which goes from the version it was taken at", () => {
  drag("a", 20);
  editing.show(at(8, [element("a", { x: 500 }), element("b", { x: 300 }), element("new")]));
  expect([x("a"), x("b"), x("new")]).toEqual([20, 300, 0]);
  drop();
  // The window will refuse it: it was moved there since number 5.
  expect(make).toHaveBeenCalledWith("place", expect.objectContaining({ seq: 5 }), expect.anything());
  // Its own again until the window says so.
  expect(x("a")).toBe(500);
});

it("a node a hand deletes or copies is back at once, and nothing is asked for", () => {
  editing.touch();
  (scene[0] as Mutable).isDeleted = true;
  scene = [...scene, element("copy")];
  editing.changed();
  vi.runAllTimers();
  expect(make).not.toHaveBeenCalled();
  expect(scene.filter((e) => !e.isDeleted).map(({ id }) => id)).toEqual(["a", "b", "d"]);
});

it("an arrow key held moves by steps, and is one edit", () => {
  for (const step of [1, 2, 3]) {
    editing.keyDown("ArrowRight");
    (scene[0] as Mutable).x = step;
    editing.changed();
    vi.runAllTimers();
  }
  expect(make).not.toHaveBeenCalled();
  editing.keyUp("ArrowRight");
  vi.runAllTimers();
  expect(make).toHaveBeenCalledTimes(1);
});

it("with the eraser, only drawings can be erased", () => {
  app = { ...app, activeTool: { type: "eraser" } };
  editing.guard();
  expect(scene.map((e) => [e.id, Boolean(e.locked)])).toEqual([["a", true], ["b", true], ["d", false]]);
  editing.touch();
  (scene[2] as Mutable).isDeleted = true;
  editing.changed();
  vi.runAllTimers();
  expect(make).toHaveBeenCalledWith("erase", expect.objectContaining({ ids: ["d"] }));
});

it("a shape just drawn is read before its tool is put down", () => {
  editing.touch();
  scene = [...scene, drawn("new", { x: 7 })];
  editing.changed();
  editing.guard();
  expect(make).toHaveBeenCalledWith("draw", expect.objectContaining({ drawings: [expect.objectContaining({ id: "new", x: 7 })] }), expect.anything());
});

it("a font that comes, and changes a text by itself, is no edit", () => {
  (scene[2] as Mutable).width = 99;
  editing.changed();
  vi.runAllTimers();
  expect(make).not.toHaveBeenCalled();
});
