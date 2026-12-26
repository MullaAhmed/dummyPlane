// @vitest-environment happy-dom
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { messyFamily, messyRecords, SUBS } from "@/agents/familyFixture";
import { spawnLayoutOf } from "@/agents/spawnTree";
import { canvasStore, EMPTY_VIEW } from "@/canvas/canvasStore";
import { createGroupFrame } from "@/canvas/groups";
import { createNodeElement } from "@/canvas/nodeElement";
import { readTerminalPayload, type TerminalPayload } from "@/nodes/types";
import { nodesStore, terminalOf } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { ASK_LIMIT, askBox, askClosed, askGrown, closeAskRoom, growForAsk } from "./askRoom";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { NEVER: "NEVER", IMMEDIATELY: "IMMEDIATELY" }, newElementWith: (e: object, more: object) => ({ ...e, ...more }) }));

const BARS = { top: 60, right: 60, bottom: 70, left: 60 };
const view = { ...EMPTY_VIEW, scrollX: 0, scrollY: 0, width: 1440, height: 900, zoom: 1 };
const own = { x: 200, y: 100, width: 720, height: 440 };

describe("the box of a card that asks", () => {
  it("is as tall as what it asks needs, its top left corner kept", () => {
    expect(askBox(own, 600, view, BARS)).toEqual({ ...own, height: 600 });
  });
  it("is never smaller than its own", () => {
    expect(askBox(own, 200, view, BARS)).toBe(own);
  });
  it("ends where the screen does, and at its limit on a tall one", () => {
    expect(askBox(own, 5000, view, BARS).height).toBe(900 - 60 - 70 - 24);
    expect(askBox(own, 5000, { ...view, height: 2000 }, BARS).height).toBe(ASK_LIMIT);
    // Seen from afar it takes no more than it could show at 100 %; from near, no more than it shows.
    expect(askBox(own, 5000, { ...view, zoom: 0.5 }, BARS).height).toBe(746);
    expect(askBox(own, 5000, { ...view, zoom: 1.5 }, BARS).height).toBe(Math.floor(746 / 1.5));
  });
  it("goes up for its foot to stay in sight, not over the top of its group nor when it is out of sight", () => {
    const low = { ...own, y: 350 };
    expect(askBox(low, 600, view, BARS)).toEqual({ ...low, y: 900 - 70 - 12 - 600, height: 600 });
    expect(askBox(low, 600, view, BARS, 300).y).toBe(300);
    expect(askBox({ ...own, y: 2000 }, 600, view, BARS).y).toBe(2000);
  });
});

const node = (id: string, box: object, frameId: string | null = null) => {
  const element = createNodeElement("terminal", { x: 0, y: 0 });
  return { ...element, id, link: element.link!.replace(element.id, id), ...box, frameId } as unknown as ExcalidrawElement;
};
const boxOf = (elements: readonly ExcalidrawElement[], id: string) => {
  const { x, y, width, height } = elements.find((e) => e.id === id)!;
  return { x, y, width, height };
};
const look = { view, bars: BARS };
const frame = { ...createGroupFrame({ x: 150, y: 40, width: 820, height: 560 }, "Sign-in", { role: "general", pantheon: "dc" }), id: "g" } as unknown as ExcalidrawElement;
const scene = () => [node("a", own, "g"), frame, node("b", { x: 200, y: 640, width: 720, height: 440 })];

describe("a card grown for a question", () => {
  it("grows its group's frame, and all goes back once it is answered", () => {
    const before = scene();
    const grown = askGrown(before, "a", 700, undefined, look)!;
    expect(boxOf(grown.elements, "a").height).toBe(700);
    const held = boxOf(grown.elements, "g");
    expect(held.y + held.height).toBeGreaterThan(boxOf(grown.elements, "a").y + 700);
    const after = askClosed(grown.elements, "a", grown.room);
    for (const id of ["a", "b", "g"]) expect(boxOf(after, id), id).toEqual(boxOf(before, id));
  });

  it("goes back past two growths of one question", () => {
    const before = scene();
    const first = askGrown(before, "a", 560, undefined, look)!;
    const second = askGrown(first.elements, "a", 700, first.room, look)!;
    expect(boxOf(second.elements, "a").height).toBe(700);
    const after = askClosed(second.elements, "a", second.room);
    for (const id of ["a", "b", "g"]) expect(boxOf(after, id), id).toEqual(boxOf(before, id));
    // It never shrinks while the question stands.
    expect(askGrown(second.elements, "a", 500, second.room, look)).toBeNull();
  });

  it("moves no neighbour, in its group or not", () => {
    const before = [...scene(), node("c", { x: 200, y: 560, width: 300, height: 30 }, "g")];
    const grown = askGrown(before, "a", 560, undefined, look)!;
    expect(boxOf(grown.elements, "c")).toEqual(boxOf(before, "c"));
    const after = askClosed(grown.elements, "a", grown.room);
    // Not even touched: no new version of it to save.
    expect(after.find((e) => e.id === "c")).toBe(before.find((e) => e.id === "c"));
  });

  it("leaves a size the person gave it, and grows no more for that question", () => {
    const grown = askGrown(scene(), "a", 700, undefined, look)!;
    const theirs = grown.elements.map((e) => (e.id === "a" ? ({ ...e, height: 500 } as ExcalidrawElement) : e));
    expect(askGrown(theirs, "a", 720, grown.room, look)).toBeNull();
    expect(askClosed(theirs, "a", grown.room)).toBe(theirs);
  });

  it("stays where the person dragged it, and leaves what they placed meanwhile", () => {
    const grown = askGrown([node("a", own), node("b", { x: 1400, y: 0, width: 300, height: 200 })], "a", 700, undefined, look)!;
    const dragged = grown.elements.map((e) => (e.id === "a" ? ({ ...e, x: 900, y: 90 } as ExcalidrawElement) : e.id === "b" ? ({ ...e, x: 2000 } as ExcalidrawElement) : e));
    const after = askClosed(dragged, "a", grown.room);
    expect(boxOf(after, "a")).toEqual({ x: 900, y: 90, width: 720, height: 440 });
    expect(boxOf(after, "b").x).toBe(2000);
  });
});

describe("on the canvas on screen", () => {
  let elements: readonly ExcalidrawElement[];
  let app: Record<string, unknown>;
  const updateScene = vi.fn((next: { elements?: readonly ExcalidrawElement[] }) => void (elements = next.elements ?? elements));
  const payload = () => terminalOf(nodesStore.getState().nodes.a)!;

  beforeEach(() => {
    elements = [node("a", own)];
    app = { activeEmbeddable: null };
    updateScene.mockClear();
    canvasStore.setState({ api: { getSceneElementsIncludingDeleted: () => elements, getSceneElements: () => elements, getAppState: () => app, updateScene } as never, view });
    workspacesStore.setState({ activeId: "w" });
    const chat: TerminalPayload = { title: "", name: "Wanda", agent: "claude", cwd: "/", shell: "default", command: "" };
    nodesStore.setState({ nodes: { a: { workspaceId: "w", kind: "terminal", payload: chat } } } as never);
  });
  afterEach(() => {
    canvasStore.setState({ api: null });
    nodesStore.setState({ nodes: {} });
  });

  it("grows and goes back out of the undo history, the view and the selection left alone", () => {
    expect(growForAsk("a", 600)).toBe(true);
    expect(boxOf(elements, "a").height).toBe(600);
    expect(payload().askRoom?.from).toEqual(own);
    expect(closeAskRoom("a")).toBe(true);
    expect(boxOf(elements, "a")).toEqual(own);
    expect(payload().askRoom).toBeUndefined();
    for (const [change] of updateScene.mock.calls) expect(change).toEqual({ elements: expect.anything(), captureUpdate: "NEVER" });
  });

  it("waits while the person drags or resizes, and while the canvas is not on screen", () => {
    app.isResizing = true;
    expect(growForAsk("a", 600)).toBe(false);
    app.isResizing = false;
    growForAsk("a", 600);
    const { api } = canvasStore.getState();
    canvasStore.setState({ api: null });
    expect(closeAskRoom("a")).toBe(false);
    expect(payload().askRoom).toBeDefined();
    canvasStore.setState({ api });
    expect(closeAskRoom("a")).toBe(true);
    expect(boxOf(elements, "a")).toEqual(own);
  });

  it("minimized while it was grown, opens again at its own size", () => {
    growForAsk("a", 600);
    nodesStore.getState().update("a", { minimized: true, expandedHeight: 600 });
    elements = elements.map((e) => ({ ...e, width: 280, height: 68 }) as ExcalidrawElement);
    closeAskRoom("a");
    expect(payload().expandedHeight).toBe(440);
    expect(boxOf(elements, "a").height).toBe(68);
  });

  it("is still known as grown after a restart, and what cannot be read is dropped", () => {
    growForAsk("a", 600);
    const saved = JSON.parse(JSON.stringify(payload())) as Record<string, unknown>;
    expect(readTerminalPayload(saved)?.askRoom).toEqual(payload().askRoom);
    expect(readTerminalPayload({ ...saved, askRoom: { from: own, to: { x: 1 } } })?.askRoom).toBeUndefined();
  });
});

describe("in a family laid out again while it asks", () => {
  /** The family at rest, k6 grown in it upward by `lift`. */
  const asking = (lift = 0) => {
    nodesStore.setState({ nodes: messyRecords() } as never);
    let rest: readonly ExcalidrawElement[] = messyFamily(SUBS);
    for (let pass = 0; pass < 5; pass++) rest = spawnLayoutOf(rest, "k6") ?? rest;
    const card = boxOf(rest, "k6");
    // The screen ends `lift` over the foot it would have: it goes up by as much.
    const seen = { ...EMPTY_VIEW, scrollX: -card.x + 100, scrollY: 900 - BARS.bottom - 12 - (card.y + 700 - lift), width: 1440, height: 900, zoom: 1 };
    const grown = askGrown(rest, "k6", 700, undefined, { view: seen, bars: BARS })!;
    nodesStore.getState().update("k6", { askRoom: grown.room });
    return { rest, grown };
  };
  afterEach(() => nodesStore.setState({ nodes: {} }));

  it("stays grown and lifted, its family at rest around its own size", () => {
    const { rest, grown } = asking(100);
    expect(grown.room.from.y - grown.room.to.y).toBeGreaterThan(50);
    const tidied = spawnLayoutOf(grown.elements, "k6") ?? grown.elements;
    expect(boxOf(tidied, "k6")).toEqual(grown.room.to);
    for (const id of SUBS.filter((one) => one !== "k6")) expect(boxOf(tidied, id), id).toEqual(boxOf(rest, id));
  });

  it("goes along when the layout moves it, and ends where the layout has it", () => {
    const { rest, grown } = asking();
    // One above it in its column shrank to its card.
    const shrunk = grown.elements.map((e) => (e.id === "k5" ? ({ ...e, width: 280, height: 68 } as ExcalidrawElement) : e));
    const plain = rest.map((e) => (e.id === "k5" ? ({ ...e, width: 280, height: 68 } as ExcalidrawElement) : e));
    const tidied = spawnLayoutOf(shrunk, "k6")!;
    expect(boxOf(tidied, "k6").height).toBe(700);
    nodesStore.getState().update("k6", { askRoom: undefined });
    const expected = spawnLayoutOf(plain, "k6")!;
    const after = askClosed(tidied, "k6", grown.room);
    for (const id of SUBS) expect(boxOf(after, id), id).toEqual(boxOf(expected, id));
  });
});
