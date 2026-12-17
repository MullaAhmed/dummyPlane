import { afterEach, describe, expect, it, vi } from "vitest";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { sceneAccess } from "@/agents/sceneAccess";
import { workspacesStore } from "@/store/workspaces";
import { canvasStore } from "./canvasStore";
import { keptActive } from "./keptActive";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { NEVER: "never", IMMEDIATELY: "immediately" }, newElementWith: (e: object, patch: object) => ({ ...e, ...patch }) }));

const node = (id: string, y = 0) => ({ id, type: "embeddable", x: 0, y, isDeleted: false }) as unknown as ExcalidrawElement;
const activeOn = (element: ExcalidrawElement) => ({ activeEmbeddable: { element, state: "active" } }) as never;

describe("the node being worked in", () => {
  afterEach(() => {
    canvasStore.setState({ api: null });
    workspacesStore.setState({ activeId: null } as never);
  });

  it("stays active where a write puts it: Excalidraw knows it by the element object", () => {
    const [was, moved] = [node("a"), node("a", 80)];
    expect(keptActive(activeOn(was), [moved, node("b")])).toEqual({ appState: { activeEmbeddable: { element: moved, state: "active" } } });
    expect(keptActive(activeOn(was), [was, node("b")])).toEqual({});
    expect(keptActive({ activeEmbeddable: null }, [moved])).toEqual({});
    expect(keptActive(undefined, [moved])).toEqual({});
  });

  it("does so when an agent's output or board is written on the canvas on screen", () => {
    const [was, moved] = [node("a"), node("a", 80)];
    const updateScene = vi.fn();
    canvasStore.setState({ api: { getAppState: () => activeOn(was), getSceneElementsIncludingDeleted: () => [was], updateScene } as never });
    workspacesStore.setState({ activeId: "w" } as never);
    sceneAccess("w")!.write([moved]);
    const update = updateScene.mock.calls[0][0] as { appState: { activeEmbeddable: { element: unknown } } };
    expect(update.appState.activeEmbeddable.element).toBe(moved);
  });
});
