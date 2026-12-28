// @vitest-environment happy-dom
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { boardAt } from "@/agents/wires";
import { sceneTarget } from "@/radial/target";
import { nodesStore } from "@/store/nodes";
import { canvasStore } from "./canvasStore";
import { drawnOrder, installGrownOnTop, topHit } from "./grownOnTop";
import { findAnyNodeAt } from "./hitTest";
import { createNodeElement } from "./nodeElement";
import { topmostAt } from "./selectInCard";

const node = (id: string, x = 360, y = 220) => ({ ...createNodeElement("terminal", { x, y }), id }) as unknown as ExcalidrawElement;
const box = { x: 0, y: 0, width: 1, height: 1 };
const record = (grown: boolean) => ({ workspaceId: "w", kind: "terminal", payload: { title: "", agent: "claude", cwd: "/", ...(grown ? { askRoom: { from: box, to: box, moved: [] } } : {}) } });

/** `grown` comes first in the scene, and the card it covers after it. */
const scene = [node("grown"), node("under")];
beforeEach(() => nodesStore.setState({ nodes: { grown: record(true), under: record(false) } } as never));
afterEach(() => {
  nodesStore.setState({ nodes: {} });
  canvasStore.setState({ api: null });
  document.body.replaceChildren();
});

describe("what the canvas finds under the pointer", () => {
  it("is the grown card alone, whatever the order of the scene, with the wires and cards under it left out", () => {
    const wire = { id: "wire" } as ExcalidrawElement;
    expect(topHit([...scene, wire]).map((e) => e.id)).toEqual(["grown"]);
    const others = [scene[1], wire];
    expect(topHit(others)).toBe(others);
  });

  it("is the same for the app's own searches: a Ctrl+click, a drop, a press on words", () => {
    expect(findAnyNodeAt(scene, 100, 100)?.id).toBe("grown");
    const app = { zoom: { value: 1 }, scrollX: 0, scrollY: 0, offsetLeft: 0, offsetTop: 0 };
    expect(topmostAt({ getAppState: () => app, getSceneElements: () => scene } as never, 100, 100)).toBe("grown");
    // A right click's menu, and what "Link" takes.
    const board = { ...createNodeElement("kanban", { x: 360, y: 220 }), id: "board" } as unknown as ExcalidrawElement;
    const pick = { point: { x: 100, y: 100 }, zoom: 1, selectedIds: [], groupIds: new Set<string>() };
    expect(sceneTarget({ ...pick, elements: scene })).toEqual({ kind: "terminal", id: "grown" });
    expect(boardAt([...scene, board], pick.point)).toBeNull();
    nodesStore.setState({ nodes: { grown: record(false), under: record(false) } } as never);
    expect(sceneTarget({ ...pick, elements: scene })).toEqual({ kind: "terminal", id: "under" });
    expect(boardAt([...scene, board], pick.point)).toBe("board");
    expect(findAnyNodeAt(scene, 100, 100)?.id).toBe("under");
    expect(drawnOrder(scene)).toBe(scene);
  });
});

it("Excalidraw's hit test asks it for the canvas's life", () => {
  const stop = installGrownOnTop();
  expect((globalThis as { dpTopHit?: unknown }).dpTopHit).toBe(topHit);
  stop();
  expect("dpTopHit" in globalThis).toBe(false);
});
