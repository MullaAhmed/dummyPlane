// @vitest-environment happy-dom
import { act, useRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { canvasStore } from "@/canvas/canvasStore";
import { NODE_SIZE } from "@/canvas/nodeElement";
import { nodesStore } from "@/store/nodes";
import { fadeStyle, useEdges } from "@/lib/scrollEdges";
import { BODY_PADDING, fitNode, OUTPUT_CEILING, OUTPUT_CELL, OUTPUT_CHROME, OUTPUT_FLOOR, planFit, SETTLE_MS, useFitHeight } from "./fitHeight";

vi.mock("@excalidraw/excalidraw", () => ({ newElementWith: (e: object, patch: object) => ({ ...e, ...patch }), CaptureUpdateAction: { NEVER: "NEVER", IMMEDIATELY: "IMMEDIATELY" } }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

/** What Excalidraw's app state says: the node being worked in, when one is. */
let appState: { activeEmbeddable: { element: { id: string }; state: string } | null; selectedElementIds?: Record<string, boolean> } = { activeEmbeddable: null };

describe("the height an output node should have", () => {
  it("is the header, the frame's hairline, the body's padding and the content, between 200 and 640", () => {
    expect(OUTPUT_CHROME).toBe(36 + 2 + BODY_PADDING);
    expect(OUTPUT_FLOOR).toBe(200);
    expect(OUTPUT_CEILING).toBe(640);
    expect(planFit({ height: 520 }, 520, 300)).toBe(OUTPUT_CHROME + 300);
    expect(planFit({ height: 520 }, 520, 300.2)).toBe(OUTPUT_CHROME + 301);
  });

  it("never goes under the floor, a short answer included, nor over the ceiling, a long one included", () => {
    expect(planFit({ height: 520 }, 520, 20)).toBe(OUTPUT_FLOOR);
    expect(planFit({ height: 520 }, 520, 0)).toBe(OUTPUT_FLOOR);
    expect(planFit({ height: 520 }, 520, 5000)).toBe(OUTPUT_CEILING);
    expect(planFit({ height: 640 }, 640, 5000)).toBeNull();
  });

  it("keeps to its cell inside a group: the frame was sized for it", () => {
    expect(OUTPUT_CELL).toBe(NODE_SIZE.output.height);
    expect(planFit({ height: 400, frameId: "g" }, 400, 5000)).toBe(OUTPUT_CELL);
    expect(planFit({ height: 400, frameId: "g" }, 400, 100)).toBe(OUTPUT_FLOOR);
    expect(planFit({ height: 520, frameId: null }, 520, 5000)).toBe(OUTPUT_CEILING);
  });

  it("is none when it fits already, when no height was ever set by the app, and when a person sized the node", () => {
    expect(planFit({ height: OUTPUT_CHROME + 300 }, OUTPUT_CHROME + 300, 300)).toBeNull();
    // An output from before: no autoHeight.
    expect(planFit({ height: 520 }, undefined, 300)).toBeNull();
    // The element is another height than the app last set: a person dragged its edge.
    expect(planFit({ height: 433 }, 520, 300)).toBeNull();
  });
});

describe("fitting a node on the canvas", () => {
  const scene = (height: number, extra: object = {}) => [{ id: "o1", type: "embeddable", x: 10, y: 20, width: 560, height, isDeleted: false, frameId: null, ...extra }, { id: "other", height: 100, isDeleted: false }];
  let elements: ReturnType<typeof scene>;
  const updateScene = vi.fn((update: { elements: typeof elements }) => void (elements = update.elements));

  const give = (autoHeight: number | undefined) =>
    nodesStore.setState({ nodes: { o1: { workspaceId: "w1", kind: "output", payload: { title: "T", source: "a", ui: "root = Stack([])", updatedAt: 1, ...(autoHeight === undefined ? {} : { autoHeight }) } } } });

  beforeEach(() => {
    updateScene.mockClear();
    appState = { activeEmbeddable: null };
    elements = scene(520);
    canvasStore.setState({ api: { getSceneElements: () => elements.filter((e) => !e.isDeleted), getSceneElementsIncludingDeleted: () => elements, getAppState: () => appState, updateScene } as never });
    give(520);
  });
  afterEach(() => canvasStore.setState({ api: null }));

  it("sets the element's height, outside the undo history, leaves the rest of the scene, and remembers the height it set", () => {
    expect(fitNode("o1", 300)).toBe(true);
    const [call] = updateScene.mock.calls;
    expect(call[0]).toMatchObject({ captureUpdate: "NEVER" });
    expect(elements.map((e) => [e.id, e.height])).toEqual([["o1", OUTPUT_CHROME + 300], ["other", 100]]);
    expect(elements[0]).toMatchObject({ x: 10, y: 20, width: 560 });
    const payload = nodesStore.getState().nodes.o1.payload as { autoHeight?: number };
    expect(payload.autoHeight).toBe(OUTPUT_CHROME + 300);
    // Again for the same content: nothing to do. For more: it follows.
    expect(fitNode("o1", 300)).toBe(false);
    expect(fitNode("o1", 400)).toBe(true);
    expect(elements[0].height).toBe(OUTPUT_CHROME + 400);
  });

  it("keeps the node active that it resizes: Excalidraw knows its active node by the element object, and a stale one would send the next click to the canvas", () => {
    const before = elements[0];
    appState = { activeEmbeddable: { element: before, state: "active" }, selectedElementIds: { o1: true } };
    expect(fitNode("o1", 300)).toBe(true);
    const update = updateScene.mock.calls[0][0] as { elements: typeof elements; appState?: typeof appState };
    const resized = update.elements.find((e) => e.id === "o1")!;
    // A new element object: the one Excalidraw held is stale.
    expect(resized).not.toBe(before);
    expect(update.appState?.activeEmbeddable?.element).toBe(resized);
    expect(update.appState?.activeEmbeddable?.state).toBe("active");
    expect((update.appState?.activeEmbeddable?.element as unknown as { height: number }).height).toBe(OUTPUT_CHROME + 300);
    // Only the activation is passed: the selection, being by id, stays as it is.
    expect(Object.keys(update.appState ?? {})).toEqual(["activeEmbeddable"]);
  });

  it("leaves the activation alone when another node is the active one, or none is", () => {
    appState = { activeEmbeddable: { element: elements.find((e) => e.id === "other")!, state: "active" } };
    expect(fitNode("o1", 300)).toBe(true);
    expect(updateScene.mock.calls[0][0]).not.toHaveProperty("appState");
    updateScene.mockClear();
    appState = { activeEmbeddable: null };
    expect(fitNode("o1", 400)).toBe(true);
    expect(updateScene.mock.calls[0][0]).not.toHaveProperty("appState");
  });

  it("leaves a node a person sized, however the content changes, and an output from before the feature", () => {
    elements = scene(433);
    expect(fitNode("o1", 300)).toBe(false);
    elements = scene(520);
    give(undefined);
    expect(fitNode("o1", 300)).toBe(false);
    expect(updateScene).not.toHaveBeenCalled();
  });

  it("leaves a node whose agent gave it a height", () => {
    give(520);
    nodesStore.getState().update("o1", { heightFixed: true });
    expect(fitNode("o1", 300)).toBe(false);
    expect(updateScene).not.toHaveBeenCalled();
    // Given back to the content: it follows it again.
    nodesStore.getState().update("o1", { heightFixed: false });
    expect(fitNode("o1", 300)).toBe(true);
  });

  it("does nothing without the canvas, the element, or an output record", () => {
    canvasStore.setState({ api: null });
    expect(fitNode("o1", 300)).toBe(false);
    canvasStore.setState({ api: { getSceneElements: () => [], getSceneElementsIncludingDeleted: () => [], getAppState: () => appState, updateScene } as never });
    expect(fitNode("o1", 300)).toBe(false);
    expect(fitNode("nope", 300)).toBe(false);
  });
});

describe("the fade where the body is cut", () => {
  it("is none when nothing is cut, and 12px at the top, the bottom or both where something is", () => {
    expect(fadeStyle({ top: false, bottom: false })).toBeUndefined();
    expect(fadeStyle({ top: false, bottom: true })?.maskImage).toBe("linear-gradient(to bottom, #000 0, #000 calc(100% - 28px), transparent 100%)");
    expect(fadeStyle({ top: true, bottom: false })?.maskImage).toBe("linear-gradient(to bottom, transparent 0, #000 12px, #000 100%)");
    expect(fadeStyle({ top: true, bottom: true })?.maskImage).toBe("linear-gradient(to bottom, transparent 0, #000 12px, #000 calc(100% - 28px), transparent 100%)");
    expect(fadeStyle({ top: true, bottom: true })?.WebkitMaskImage).toBe(fadeStyle({ top: true, bottom: true })?.maskImage);
  });
});

/** A ResizeObserver the test drives: the callbacks of every observer made. */
const observers: (() => void)[] = [];
class FakeResizeObserver {
  constructor(private callback: () => void) {
    observers.push(() => this.callback());
  }
  observe() {}
  unobserve() {}
  disconnect() {}
}
const mounted: (() => void)[] = [];
afterEach(() => {
  mounted.splice(0).forEach((unmount) => unmount());
  observers.length = 0;
  vi.useRealTimers();
});

function mount(node: React.ReactElement) {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  act(() => root.render(node));
  mounted.push(() => {
    act(() => root.unmount());
    host.remove();
  });
  return host;
}

describe("following the content", () => {
  function Follow({ on }: { on: boolean }) {
    const inner = useRef<HTMLDivElement>(null);
    useFitHeight("o1", inner, on);
    return <div ref={inner} data-testid="inner" />;
  }
  const updateScene = vi.fn();

  beforeEach(() => {
    vi.stubGlobal("ResizeObserver", FakeResizeObserver);
    updateScene.mockClear();
    let height = 520;
    updateScene.mockImplementation((update: { elements: { height: number }[] }) => void (height = update.elements[0].height));
    canvasStore.setState({ api: { getSceneElements: () => [{ id: "o1", height, isDeleted: false }], getSceneElementsIncludingDeleted: () => [{ id: "o1", height, isDeleted: false }], getAppState: () => appState, updateScene } as never });
    nodesStore.setState({ nodes: { o1: { workspaceId: "w1", kind: "output", payload: { title: "T", source: "a", ui: "x", updatedAt: 1, autoHeight: 520 } } } });
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get: () => 300 });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    delete (HTMLElement.prototype as { offsetHeight?: number }).offsetHeight;
    canvasStore.setState({ api: null });
  });

  it("fits once the content has settled, not on each change: a burst of resizes (an accordion opening) is one fit", () => {
    vi.useFakeTimers();
    mount(<Follow on />);
    expect(observers).toHaveLength(1);
    for (let i = 0; i < 5; i++) {
      act(() => observers[0]());
      act(() => void vi.advanceTimersByTime(SETTLE_MS - 20));
    }
    expect(updateScene).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(SETTLE_MS));
    expect(updateScene).toHaveBeenCalledTimes(1);
    expect(updateScene.mock.calls[0][0].elements[0].height).toBe(OUTPUT_CHROME + 300);
  });

  it("keeps its height while nothing is drawn yet (the kit is loading), and fits once something is", () => {
    vi.useFakeTimers();
    let drawn = 0;
    Object.defineProperty(HTMLElement.prototype, "offsetHeight", { configurable: true, get: () => drawn });
    mount(<Follow on />);
    act(() => observers[0]());
    act(() => void vi.advanceTimersByTime(SETTLE_MS * 3));
    expect(updateScene).not.toHaveBeenCalled();
    drawn = 300;
    act(() => observers[0]());
    act(() => void vi.advanceTimersByTime(SETTLE_MS));
    expect(updateScene.mock.calls[0][0].elements[0].height).toBe(OUTPUT_CHROME + 300);
  });

  it("does not watch while it is off (the kit is loading, the node is hidden), and lets go when it is turned off", () => {
    mount(<Follow on={false} />);
    expect(observers).toHaveLength(0);
  });
});

describe("the edges of a scroller", () => {
  function Edges() {
    const body = useRef<HTMLDivElement>(null);
    const inside = useRef<HTMLDivElement>(null);
    const edges = useEdges(body, inside, true);
    return (
      <div ref={body} data-body data-top={edges.top} data-bottom={edges.bottom}>
        <div ref={inside} />
      </div>
    );
  }

  beforeEach(() => void vi.stubGlobal("ResizeObserver", FakeResizeObserver));
  afterEach(() => void vi.unstubAllGlobals());

  it("tells what is cut above and below, as the body scrolls and as what is in it changes size", () => {
    const host = mount(<Edges />);
    const body = host.querySelector<HTMLElement>("[data-body]")!;
    const metrics = (scrollTop: number, scrollHeight: number, clientHeight: number) => {
      Object.defineProperty(body, "scrollTop", { configurable: true, value: scrollTop });
      Object.defineProperty(body, "scrollHeight", { configurable: true, value: scrollHeight });
      Object.defineProperty(body, "clientHeight", { configurable: true, value: clientHeight });
    };
    const flags = () => [body.dataset.top, body.dataset.bottom];
    expect(flags()).toEqual(["false", "false"]);
    // Content taller than the body: cut below.
    metrics(0, 900, 400);
    act(() => void observers[0]());
    expect(flags()).toEqual(["false", "true"]);
    // Scrolled in the middle: cut both sides.
    metrics(200, 900, 400);
    act(() => void body.dispatchEvent(new Event("scroll")));
    expect(flags()).toEqual(["true", "true"]);
    // At the end: only above.
    metrics(500, 900, 400);
    act(() => void body.dispatchEvent(new Event("scroll")));
    expect(flags()).toEqual(["true", "false"]);
    // The content shrank to fit: nothing cut.
    metrics(0, 400, 400);
    act(() => void body.dispatchEvent(new Event("scroll")));
    expect(flags()).toEqual(["false", "false"]);
  });
});
