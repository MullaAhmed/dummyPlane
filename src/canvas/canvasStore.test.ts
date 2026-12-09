import { describe, expect, it, vi } from "vitest";
import type { AppState } from "@excalidraw/excalidraw/types";
import { canvasStore, EMPTY_VIEW, fullSizeView, sameView, viewFrom } from "./canvasStore";

const appState = (overrides: Record<string, unknown> = {}) =>
  ({
    scrollX: 10,
    scrollY: -5,
    zoom: { value: 0.5 },
    width: 800,
    height: 600,
    offsetLeft: 0,
    offsetTop: 0,
    activeTool: { type: "rectangle" },
    selectedElementIds: { b: true, a: true },
    ...overrides,
  }) as unknown as AppState;

describe("viewFrom", () => {
  it("keeps what the shell shows, with sorted selected ids", () => {
    expect(viewFrom(appState())).toEqual({
      scrollX: 10,
      scrollY: -5,
      zoom: 0.5,
      width: 800,
      height: 600,
      offsetLeft: 0,
      offsetTop: 0,
      tool: "rectangle",
      selectedIds: ["a", "b"],
      editingFrame: null,
      mode: null,
    });
  });

  it("tells the zen and reading modes (Alt+Z, Alt+R), which hide the tools", () => {
    expect(viewFrom(appState({ zenModeEnabled: true })).mode).toBe("zen");
    expect(viewFrom(appState({ viewModeEnabled: true })).mode).toBe("reading");
    expect(sameView(viewFrom(appState()), viewFrom(appState({ zenModeEnabled: true })))).toBe(false);
  });
});

describe("canvasStore", () => {
  it("only notifies when the view really changes", () => {
    const listener = vi.fn();
    const unsubscribe = canvasStore.subscribe(listener);
    canvasStore.getState().setView(viewFrom(appState()));
    canvasStore.getState().setView(viewFrom(appState({ selectedElementIds: { a: true, b: true } })));
    expect(listener).toHaveBeenCalledTimes(1);
    expect(sameView(EMPTY_VIEW, canvasStore.getState().view)).toBe(false);
    unsubscribe();
  });
});

describe("frames", () => {
  it("keeps the same frames object when the scene's frames did not change", () => {
    const frames = [{ id: "g", name: "G", x: 0, y: 0, width: 1, height: 1, group: null, memberIds: [] }];
    canvasStore.getState().setFrames(frames);
    canvasStore.getState().setFrames(frames.map((f) => ({ ...f })));
    expect(canvasStore.getState().frames).toBe(frames);
    canvasStore.getState().setFrames([]);
    expect(canvasStore.getState().frames).toEqual([]);
  });
});

describe("nodeIds", () => {
  it("keeps the same list when the scene's nodes did not change", () => {
    const ids = ["a", "b"];
    canvasStore.getState().setNodeIds(ids);
    canvasStore.getState().setNodeIds(["a", "b"]);
    expect(canvasStore.getState().nodeIds).toBe(ids);
    canvasStore.getState().setNodeIds([]);
  });
});

describe("fullSizeView", () => {
  it("centers the element in the viewport at 100 %", () => {
    const view = fullSizeView({ x: 1000, y: 500, width: 800, height: 400 }, { width: 1400, height: 900 });
    expect(view).toEqual({ zoom: { value: 1 }, scrollX: -700, scrollY: -250 });
  });

  it("keeps the top edge of an element taller than the room on the area's, so a header is never cut by the bars (audit 3 F-20)", () => {
    const area = { top: 72, right: 0, bottom: 62, left: 0 };
    // 900 - 72 - 62 = 766 of room: a 800-high Fleet starts at the area's top, its foot runs on under the command bar.
    expect(fullSizeView({ x: 1000, y: 500, width: 800, height: 800 }, { width: 1400, height: 900 }, area).scrollY).toBe(72 - 500);
    // One that fits is centred as before, and one exactly as tall as the room lands on the same scroll either way.
    expect(fullSizeView({ x: 1000, y: 500, width: 800, height: 766 }, { width: 1400, height: 900 }, area).scrollY).toBe(72 - 500);
    expect(fullSizeView({ x: 1000, y: 500, width: 800, height: 400 }, { width: 1400, height: 900 }, area).scrollY).toBe((72 + 900 - 62) / 2 - 700);
  });
});

describe("links", () => {
  it("keeps the same map when the wires did not change", () => {
    const links = { o1: { groupIds: ["g1"], nodeIds: [] } };
    canvasStore.getState().setLinks(links);
    canvasStore.getState().setLinks({ o1: { groupIds: ["g1"], nodeIds: [] } });
    expect(canvasStore.getState().links).toBe(links);
    canvasStore.getState().setLinks({});
  });
});

describe("the drawn selection last cleared", () => {
  const drawn = (id: string, version = 1) => ({ id, version }) as never;

  it("is kept with its time when the selection is cleared, as a click into a terminal clears it", () => {
    canvasStore.setState({ drawnSelection: [], lastDrawnSelection: null });
    canvasStore.getState().setDrawnSelection([drawn("a"), drawn("b")]);
    expect(canvasStore.getState().lastDrawnSelection).toBeNull();
    // Another selection is no clearing.
    canvasStore.getState().setDrawnSelection([drawn("c")]);
    expect(canvasStore.getState().lastDrawnSelection).toBeNull();
    const before = Date.now();
    canvasStore.getState().setDrawnSelection([]);
    const kept = canvasStore.getState().lastDrawnSelection!;
    expect(kept.ids).toEqual(["c"]);
    expect(kept.at).toBeGreaterThanOrEqual(before);
    // A new selection leaves it: it is replaced when that one is cleared in turn.
    canvasStore.getState().setDrawnSelection([drawn("d")]);
    expect(canvasStore.getState().lastDrawnSelection).toBe(kept);
    canvasStore.getState().setDrawnSelection([]);
    expect(canvasStore.getState().lastDrawnSelection!.ids).toEqual(["d"]);
  });
});
