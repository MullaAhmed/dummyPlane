import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { sceneUndo } from "./sceneUndo";

/** The scene of each workspace, as `sceneAccess` reads and writes it; a workspace without one has none loaded. */
let scenes: Record<string, ExcalidrawElement[]> = {};
const write = vi.fn((workspaceId: string, elements: readonly ExcalidrawElement[]) => (scenes[workspaceId] = [...elements]));
vi.mock("@/agents/sceneAccess", () => ({
  sceneAccess: vi.fn((workspaceId: string) => (scenes[workspaceId] ? { shown: false, elements: () => scenes[workspaceId], write: (elements: readonly ExcalidrawElement[]) => write(workspaceId, elements) } : null)),
}));

const el = (id: string, patch: Record<string, unknown> = {}) => ({ id, type: "rectangle", x: 0, y: 0, isDeleted: false, version: 1, versionNonce: 1, ...patch }) as unknown as ExcalidrawElement;
/** What a tool's write makes of an element: a newer version of it, as `newElementWith` does. */
const changed = (e: ExcalidrawElement, patch: Record<string, unknown>) => ({ ...e, ...patch, version: e.version + 1, versionNonce: e.versionNonce + 100 }) as ExcalidrawElement;
const at = (id: string, workspaceId = "w1") => scenes[workspaceId].find((e) => e.id === id)!;

/** An agent's write: the scene becomes `after`; the undo is made right after it. */
function written(before: ExcalidrawElement[], after: ExcalidrawElement[]) {
  scenes.w1 = after;
  return sceneUndo("w1", before, after);
}

beforeEach(() => {
  scenes = { w1: [] };
  write.mockClear();
});

describe("sceneUndo", () => {
  it("puts back what a write changed, deletes what it added, and writes once", () => {
    const a = el("a", { x: 10 });
    const b = el("b", { x: 20 });
    const added = el("new");
    const undo = written([a, b], [changed(a, { x: 99 }), b, added]);
    expect(undo()).toEqual({ done: true });
    expect(write).toHaveBeenCalledTimes(1);
    expect(at("a")).toMatchObject({ x: 10, isDeleted: false });
    expect(at("new").isDeleted).toBe(true);
    expect(at("b")).toBe(b);
    // A revised element is a newer version of itself: the scene and its renderer take it for a change.
    expect(at("a").version).toBeGreaterThan(changed(a, {}).version);
  });

  it("brings back an element the write deleted, and one it took out of the array", () => {
    const a = el("a");
    const b = el("b");
    const undo = written([a, b], [changed(a, { isDeleted: true })]);
    expect(undo()).toEqual({ done: true });
    expect(at("a").isDeleted).toBe(false);
    expect(at("b").isDeleted).toBe(false);
  });

  it("keeps an element changed since, says so, and still puts back the others", () => {
    const a = el("a", { x: 1 });
    const b = el("b", { x: 2 });
    const undo = written([a, b], [changed(a, { x: 11 }), changed(b, { x: 22 })]);
    // The user drags b after the agent's write.
    scenes.w1 = scenes.w1.map((e) => (e.id === "b" ? changed(e, { x: 500 }) : e));
    const outcome = undo();
    expect(outcome).toEqual({ done: false, why: "1 element was changed again since, so it stays as it is" });
    expect(at("a").x).toBe(1);
    expect(at("b").x).toBe(500);
  });

  it("keeps an added element the user changed since, and deletes it when untouched", () => {
    const first = el("first");
    const second = el("second");
    const undo = written([], [first, second]);
    scenes.w1 = scenes.w1.map((e) => (e.id === "second" ? changed(e, { x: 7 }) : e));
    const outcome = undo();
    expect(outcome.done).toBe(false);
    expect(at("first").isDeleted).toBe(true);
    expect(at("second").isDeleted).toBe(false);
  });

  it("undoes a patch that left the version alone, as it tells it from the element it replaced by its fields", () => {
    const a = el("a", { x: 1 });
    const undo = written([a], [{ ...a, x: 9 } as ExcalidrawElement]);
    expect(undo()).toEqual({ done: true });
    expect(at("a").x).toBe(1);
  });

  it("takes the versions of what the scene holds, so an element changed in place later still counts as changed", () => {
    const a = el("a", { x: 1 });
    const after = [changed(a, { x: 5 })];
    const undo = written([a], after);
    // Excalidraw changes elements in place: the object the agent handed over is the one the scene holds.
    Object.assign(after[0], { x: 300, version: after[0].version + 1, versionNonce: 4242 });
    expect(undo()).toMatchObject({ done: false });
    expect(at("a").x).toBe(300);
    expect(write).not.toHaveBeenCalled();
  });

  it("leaves elements the write passed through alone, even when they changed since", () => {
    const quiet = el("quiet");
    const a = el("a");
    const undo = written([quiet, a], [quiet, changed(a, { x: 3 })]);
    scenes.w1 = scenes.w1.map((e) => (e.id === "quiet" ? changed(e, { x: 80 }) : e));
    expect(undo()).toEqual({ done: true });
    expect(at("quiet").x).toBe(80);
  });

  it("says the canvas is not loaded, and writes nothing, when the workspace's scene is gone", () => {
    const a = el("a");
    const undo = written([a], [changed(a, { x: 3 })]);
    delete scenes.w1;
    expect(undo()).toEqual({ done: false, why: "the canvas is not loaded" });
    expect(write).not.toHaveBeenCalled();
  });

  it("is done at once for a write that changed nothing", () => {
    const a = el("a");
    expect(written([a], [a])()).toEqual({ done: true });
    expect(write).not.toHaveBeenCalled();
  });
});
