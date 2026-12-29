// @vitest-environment happy-dom
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { canvasStore } from "@/canvas/canvasStore";
import { agentsStore } from "@/agents/agentsStore";
import { arrangeAs } from "@/agents/arrangeAs";
import { launchAt } from "@/agents/quickActions";
import { requestClose } from "@/agents/terminals";
import { nodesStore } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { workspacesStore } from "@/store/workspaces";
import { openNativeMenuAt } from "./bridges";
import { ICONS } from "@/commands/icons";
import { menuLayoutStore } from "@/menus/menuLayout";
import { installRadial } from "./install";
import { RINGS } from "./rings";
import { radialStore } from "./radialState";
import { ARC_INTENT_MS, lineAt, viewOf } from "./arc";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/agents/arrangeAs", () => ({ arrangeAs: vi.fn() }));
vi.mock("@/agents/quickActions", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/agents/quickActions")>()),
  launchAt: vi.fn(),
}));
vi.mock("@/agents/terminals", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/agents/terminals")>()),
  requestClose: vi.fn(),
}));

const rect = { id: "r1", type: "rectangle", x: 100, y: 100, width: 100, height: 80, angle: 0, strokeWidth: 2, isDeleted: false, frameId: null, groupIds: [], containerId: null } as unknown as ExcalidrawElement;
const updateScene = vi.fn();
let uninstall: () => void;

/** The agents a look finds on this machine. */
const FOUND = [
  { id: "claude", available: true },
  { id: "codex", available: true },
  { id: "shell", available: true },
];

beforeAll(async () => {
  mockIPC((cmd) => {
    if (cmd === "list_agents") return FOUND;
    if (cmd === "list_shells") return [];
  });
  await nodesStore.getState().create("batman", {
    workspaceId: "w1",
    kind: "terminal",
    payload: { title: "Batman", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "" },
  });
});
beforeEach(() => {
  document.body.innerHTML =
    '<div class="excalidraw"><div class="excalidraw-container" tabindex="0"><canvas class="excalidraw__canvas interactive"></canvas><div id="ex-frame-name-g1"><span id="dot"></span></div><div class="excalidraw__embeddable-container"><div data-terminal="batman"><div class="xterm"><span id="text">PS C:\\&gt;</span></div><input id="name" /></div></div></div></div>';
  updateScene.mockClear();
  canvasStore.setState({
    api: { getSceneElements: () => [rect], getAppState: () => ({ selectedElementIds: {} }), updateScene } as unknown as ExcalidrawImperativeAPI,
    view: { scrollX: 0, scrollY: 0, zoom: 1, width: 1000, height: 800, offsetLeft: 0, offsetTop: 0, tool: "selection", selectedIds: [], editingFrame: null, mode: null },
    frames: [],
    nodeIds: ["batman"],
  });
  projectsStore.setState({ view: "project" } as never);
  workspacesStore.setState({ status: "ready", activeId: "w1" } as never);
  radialStore.setState({ ring: null });
  uninstall = installRadial(window);
});
afterEach(() => uninstall());

const pointer = (target: Element, type: string, x: number, y: number, button = 2) => {
  const event = new PointerEvent(type, { clientX: x, clientY: y, button, bubbles: true, cancelable: true });
  target.dispatchEvent(event);
  return event;
};
const canvas = () => document.querySelector("canvas")!;
const text = () => document.getElementById("text")!;
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

describe("opening the ring", () => {
  it("opens the terminal's ring on a right press in its text, the press kept from xterm", () => {
    const xterm = vi.fn();
    text().addEventListener("pointerdown", xterm);
    const press = pointer(text(), "pointerdown", 300, 300);
    expect(xterm).not.toHaveBeenCalled();
    expect(press.defaultPrevented).toBe(true);
    expect(radialStore.getState().ring).toMatchObject({ kind: "terminal", client: { x: 300, y: 300 }, context: { terminalId: "batman", at: { x: 300, y: 300 } } });
  });

  describe("a terminal of a multi-selection", () => {
    const selecting = (selected: Record<string, boolean>) =>
      canvasStore.setState({ api: { getSceneElements: () => [rect], getAppState: () => ({ selectedElementIds: selected }), updateScene } as unknown as ExcalidrawImperativeAPI });

    it("opens the selection's ring, not its own, and keeps the selection (so Group takes them all)", () => {
      selecting({ batman: true, r1: true });
      pointer(text(), "pointerdown", 300, 300);
      expect(radialStore.getState().ring).toMatchObject({ kind: "selection", context: { selectionIds: ["batman", "r1"], at: { x: 300, y: 300 } } });
      expect(updateScene).toHaveBeenCalledTimes(2);
      expect(updateScene).toHaveBeenCalledWith({ appState: { activeEmbeddable: null } });
      expect(updateScene).not.toHaveBeenCalledWith(expect.objectContaining({ appState: expect.objectContaining({ selectedElementIds: expect.anything() }) }));
    });

    it("keeps the terminal's own ring when it is the only one selected, or is not in the selection", () => {
      selecting({ batman: true });
      pointer(text(), "pointerdown", 300, 300);
      expect(radialStore.getState().ring).toMatchObject({ kind: "terminal", context: { terminalId: "batman" } });
      radialStore.setState({ ring: null });
      selecting({ r1: true, other: true });
      pointer(text(), "pointerdown", 300, 300);
      expect(radialStore.getState().ring).toMatchObject({ kind: "terminal", context: { terminalId: "batman" } });
    });
  });

  it("closes Excalidraw's own menu and the open dropdowns when the ring opens", () => {
    document.body.insertAdjacentHTML("beforeend", '<div role="menu" data-state="open"></div>');
    const escapes: string[] = [];
    document.addEventListener("keydown", (e) => escapes.push(e.key), { once: true });
    pointer(canvas(), "pointerdown", 500, 400);
    expect(escapes).toEqual(["Escape"]);
    expect(updateScene).toHaveBeenCalledWith({ appState: { contextMenu: null } });
    expect(radialStore.getState().ring).not.toBeNull();
    document.querySelector('[role="menu"]')!.remove();
  });

  it("opens the canvas ring on the empty canvas, at the scene point of the click", () => {
    pointer(canvas(), "pointerdown", 500, 400);
    expect(radialStore.getState().ring).toMatchObject({ kind: "canvas", context: { at: { x: 500, y: 400 } } });
  });

  it("selects a drawing alone before opening its ring", () => {
    pointer(canvas(), "pointerdown", 150, 140);
    expect(radialStore.getState().ring!.kind).toBe("selection");
    expect(updateScene).toHaveBeenCalledWith({ appState: { selectedElementIds: { r1: true }, selectedGroupIds: {}, activeEmbeddable: null } });
  });

  it("selects a group of drawings whole, as Excalidraw does (final review)", () => {
    const a = { ...rect, id: "a", groupIds: ["g"] };
    const b = { ...rect, id: "b", x: 400, groupIds: ["g"] };
    canvasStore.setState({ api: { getSceneElements: () => [a, b], getAppState: () => ({ selectedElementIds: {} }), updateScene } as unknown as ExcalidrawImperativeAPI });
    pointer(canvas(), "pointerdown", 150, 140);
    expect(updateScene).toHaveBeenCalledWith({ appState: { selectedElementIds: { a: true, b: true }, selectedGroupIds: { g: true }, activeEmbeddable: null } });
  });

  it("opens a group's ring on Excalidraw's name of its frame, whose own menu never opens (final review)", () => {
    canvasStore.setState({ frames: [{ id: "g1", name: "Serveurs", x: 0, y: 0, width: 10, height: 10, group: { role: "backend", pantheon: "egypt" }, memberIds: [] }] });
    pointer(document.getElementById("dot")!, "pointerdown", 20, 20);
    expect(radialStore.getState().ring).toMatchObject({ kind: "group", context: { groupId: "g1" } });
    radialStore.setState({ ring: null });
    const menu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    document.getElementById("dot")!.dispatchEvent(menu);
    expect(menu.defaultPrevented).toBe(true);
  });

  it("keeps the native behavior in a text field", () => {
    const name = document.getElementById("name")!;
    pointer(name, "pointerdown", 10, 10);
    expect(radialStore.getState().ring).toBeNull();
    const menu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    name.dispatchEvent(menu);
    expect(menu.defaultPrevented).toBe(false);
  });

  it("blocks the native menu on the canvas, lets More… through", () => {
    const excalidraw = vi.fn();
    canvas().addEventListener("contextmenu", excalidraw);
    const blocked = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    canvas().dispatchEvent(blocked);
    expect(blocked.defaultPrevented).toBe(true);
    expect(excalidraw).not.toHaveBeenCalled();
    openNativeMenuAt({ x: 1, y: 1 });
    expect(excalidraw).toHaveBeenCalledTimes(1);
  });
});

describe("choosing in the ring", () => {
  it("runs the slot a slide points at when the right button comes up, a frame after the ring left (Fermer, below)", async () => {
    pointer(text(), "pointerdown", 300, 300);
    pointer(text(), "pointermove", 300, 380);
    expect(radialStore.getState().ring!.hovered).toBe(4);
    pointer(text(), "pointerup", 300, 380);
    expect(radialStore.getState().ring).toBeNull();
    expect(requestClose).not.toHaveBeenCalled();
    await nextFrame();
    expect(requestClose).toHaveBeenCalledWith("batman");
  });

  it("points at nothing for a jitter when the ring moved off the window's edge (final review)", () => {
    pointer(canvas(), "pointerdown", window.innerWidth - 14, 400);
    pointer(canvas(), "pointermove", window.innerWidth - 14, 412);
    expect(radialStore.getState().ring).toMatchObject({ sliding: true, hovered: null });
  });

  it("swallows the one contextmenu that follows a slide, wherever the slide ends (final review)", async () => {
    const outside = document.createElement("div");
    document.body.append(outside);
    pointer(text(), "pointerdown", 300, 300);
    pointer(text(), "pointermove", 300, 380);
    pointer(text(), "pointerup", 300, 380);
    const menu = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    outside.dispatchEvent(menu);
    expect(menu.defaultPrevented).toBe(true);
    const later = new MouseEvent("contextmenu", { bubbles: true, cancelable: true });
    outside.dispatchEvent(later);
    expect(later.defaultPrevented).toBe(false);
    await nextFrame();
  });

  it("chooses nothing when a slide comes back over the hub", () => {
    pointer(text(), "pointerdown", 300, 300);
    pointer(text(), "pointermove", 300, 380);
    pointer(text(), "pointermove", 300, 340);
    expect(radialStore.getState().ring).toMatchObject({ sliding: true, hovered: null });
    pointer(text(), "pointerup", 300, 340);
    expect(radialStore.getState().ring).toBeNull();
  });

  it("turns the wedge pointed at with the arrows, runs it on Enter, the keys kept from the terminal (Tangerine's keys)", async () => {
    vi.mocked(requestClose).mockClear();
    pointer(text(), "pointerdown", 300, 300);
    pointer(text(), "pointerup", 300, 300);
    const xterm = vi.fn();
    text().addEventListener("keydown", xterm);
    const key = (name: string) => {
      const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true });
      text().dispatchEvent(event);
      return event;
    };
    expect(key("ArrowRight").defaultPrevented).toBe(true);
    expect(radialStore.getState().ring!.hovered).toBe(0);
    key("ArrowLeft");
    expect(radialStore.getState().ring!.hovered).toBe(7);
    key("ArrowLeft");
    key("ArrowLeft");
    key("ArrowUp");
    key("ArrowDown");
    expect(radialStore.getState().ring!.hovered).toBe(5);
    key("ArrowLeft");
    // « Close », clockwise at the bottom.
    expect(radialStore.getState().ring!.hovered).toBe(4);
    expect(xterm).not.toHaveBeenCalled();
    key("Enter");
    expect(radialStore.getState().ring).toBeNull();
    await nextFrame();
    expect(requestClose).toHaveBeenCalledWith("batman");
    // Closed, the ring lets the keys go by again.
    expect(key("ArrowRight").defaultPrevented).toBe(false);
    expect(xterm).toHaveBeenCalledTimes(1);
  });

  it("keeps every key of its model from the terminal while it is open, acting or not: Enter and Space with nothing pointed at, or on a greyed chip", () => {
    pointer(text(), "pointerdown", 300, 300);
    pointer(text(), "pointerup", 300, 300);
    const press = (name: string) => {
      const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true });
      text().dispatchEvent(event);
      return event.defaultPrevented;
    };
    for (const name of ["Enter", " ", "Home", "Backspace", "ArrowUp", "Escape"]) {
      pointer(text(), "pointerdown", 300, 300);
      pointer(text(), "pointerup", 300, 300);
      expect(press(name), name).toBe(true);
      radialStore.setState({ ring: null });
    }
    pointer(text(), "pointerdown", 300, 300);
    pointer(text(), "pointerup", 300, 300);
    // Nothing pointed at: Enter and Space do nothing, and the ring stays.
    expect(press("Enter")).toBe(true);
    expect(press(" ")).toBe(true);
    expect(radialStore.getState().ring).not.toBeNull();
    // More opens its level, and « Copy », first in it, is pointed: nothing is selected in the terminal.
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft" }));
    expect(press("Enter")).toBe(true);
    expect(radialStore.getState().ring).toMatchObject({ hovered: 7, item: 0 });
    expect(press("Enter")).toBe(true);
    expect(press(" ")).toBe(true);
    expect(radialStore.getState().ring).toMatchObject({ hovered: 7, item: 0 });
    // A key outside its model goes on to the terminal.
    expect(press("a")).toBe(false);
  });

  it("closes on Tab, and does nothing else: the rail behind never takes the focus", () => {
    pointer(text(), "pointerdown", 300, 300);
    pointer(text(), "pointerup", 300, 300);
    for (const shiftKey of [false, true]) {
      const event = new KeyboardEvent("keydown", { key: "Tab", shiftKey, bubbles: true, cancelable: true });
      text().dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
      expect(radialStore.getState().ring).toBeNull();
      pointer(text(), "pointerdown", 300, 300);
      pointer(text(), "pointerup", 300, 300);
    }
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    // Closed, Tab goes by again.
    const event = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    text().dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  it("stays open after a short right click; Escape, the wheel or a press outside close it", () => {
    const open = () => {
      pointer(canvas(), "pointerdown", 500, 400);
      pointer(canvas(), "pointerup", 502, 401);
    };
    open();
    expect(radialStore.getState().ring).toMatchObject({ pressed: false, sliding: false });
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    expect(radialStore.getState().ring).toBeNull();
    open();
    window.dispatchEvent(new WheelEvent("wheel"));
    expect(radialStore.getState().ring).toBeNull();
    open();
    pointer(canvas(), "pointerdown", 700, 100, 0);
    expect(radialStore.getState().ring).toBeNull();
  });

  it("marks the wheel as turned by the keyboard when the arrows turn it, so its wedges move at once", () => {
    pointer(text(), "pointerdown", 300, 300);
    pointer(text(), "pointerup", 300, 300);
    expect(radialStore.getState().ring!.keyboard).toBeFalsy();
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    expect(radialStore.getState().ring).toMatchObject({ hovered: 0, keyboard: true });
  });

  it("ends a press whose pointer capture was lost, and one whose release never came: the next mouse move with the button up lets go", () => {
    pointer(canvas(), "pointerdown", 500, 400);
    pointer(canvas(), "pointermove", 560, 400);
    expect(radialStore.getState().ring).toMatchObject({ pressed: true, sliding: true });
    canvas().dispatchEvent(new PointerEvent("lostpointercapture", { bubbles: true }));
    expect(radialStore.getState().ring).toMatchObject({ pressed: false, sliding: false });
    // The release was lost with no cancel and no blur: the button is up on the next mouse move.
    pointer(canvas(), "pointerdown", 500, 400);
    const move = (buttons: number) => canvas().dispatchEvent(new PointerEvent("pointermove", { clientX: 560, clientY: 400, buttons, pointerType: "mouse", bubbles: true, cancelable: true }));
    move(2);
    expect(radialStore.getState().ring).toMatchObject({ pressed: true, sliding: true });
    move(0);
    expect(radialStore.getState().ring).toMatchObject({ pressed: false, sliding: false });
  });

  it("opens no level by hover after a release was lost: the rest that follows is no slide's", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    pointer(text(), "pointerdown", 300, 300);
    pointer(text(), "pointermove", MORE.x, MORE.y);
    text().dispatchEvent(new PointerEvent("pointermove", { clientX: MORE.x + 1, clientY: MORE.y, buttons: 0, pointerType: "mouse", bubbles: true }));
    vi.advanceTimersByTime(2000);
    expect(radialStore.getState().ring!.arc ?? null).toBeNull();
    vi.useRealTimers();
  });

  it("ends a press the system took away (pointercancel, the window losing focus): the ring stays, as after a click", () => {
    pointer(canvas(), "pointerdown", 500, 400);
    pointer(canvas(), "pointermove", 560, 400);
    expect(radialStore.getState().ring).toMatchObject({ pressed: true, sliding: true });
    pointer(canvas(), "pointercancel", 560, 400);
    expect(radialStore.getState().ring).toMatchObject({ pressed: false, sliding: false });
    pointer(canvas(), "pointerdown", 500, 400);
    expect(radialStore.getState().ring).toMatchObject({ pressed: true });
    // An element's blur reaches the window's capture listener too: only the window's own counts.
    document.getElementById("name")!.dispatchEvent(new FocusEvent("blur"));
    expect(radialStore.getState().ring).toMatchObject({ pressed: true });
    window.dispatchEvent(new FocusEvent("blur"));
    expect(radialStore.getState().ring).toMatchObject({ pressed: false, sliding: false });
  });
});

/** A point `radius` from the terminal ring's center (300, 300), toward `degrees` (0 at the right, clockwise). */
const toward = (degrees: number, radius: number) => ({ x: 300 + radius * Math.cos((degrees * Math.PI) / 180), y: 300 + radius * Math.sin((degrees * Math.PI) / 180) });
/** The middle of place `place` of a dial of `count`, clockwise from the top. */
const placeOf = (place: number, count: number, radius = 100) => toward(-90 + (place * 360) / count, radius);
const key = (name: string, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...init });
  text().dispatchEvent(event);
  return event;
};
const ring = () => radialStore.getState().ring!;
const openByClick = (target: Element = text()) => {
  pointer(target, "pointerdown", 300, 300);
  pointer(target, "pointerup", 300, 300);
};
/** More, the terminal ring's last wedge: ↖. Its five entries put Arrange in the same place. */
const MORE = placeOf(7, 8);

/**
 * The terminal ring with "Add to a chat" hidden: More's other five entries, which put Arrange in More's own place. What
 * happens under a pointer that has not moved is tested on that.
 */
const fiveInMore = () =>
  menuLayoutStore.setState({
    layouts: {
      "ring.terminal": {
        ring: ["terminal.review", "terminal.paste", "terminal.rename", "terminal.relaunch", "terminal.close", "terminal.note", "terminal.pauseResume"],
        more: ["terminal.copy", "terminal.stop", "terminal.duplicate", "terminal.leaveGroup", "terminal.arrange"],
        hidden: ["terminal.addToChat"],
      },
    },
  } as never);

describe("More as it ships, with six entries", () => {
  afterEach(() => vi.useRealTimers());

  it("runs nothing when a slide that rests on More is let go there, whichever entry came under it", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    pointer(text(), "pointerdown", 300, 300);
    pointer(text(), "pointermove", MORE.x, MORE.y);
    vi.advanceTimersByTime(ARC_INTENT_MS);
    expect(ring().arc!.slots).toHaveLength(6);
    expect(ring().item).toBeNull();
    pointer(text(), "pointerup", MORE.x, MORE.y);
    expect(ring().arc).not.toBeNull();
    expect(ring()).toMatchObject({ pressed: false, sliding: false });
    vi.useRealTimers();
    await nextFrame();
    expect(arrangeAs).not.toHaveBeenCalled();
  });
});

describe("the More level, from the keyboard and by a slide", () => {
  beforeEach(fiveInMore);
  afterEach(() => {
    vi.useRealTimers();
    menuLayoutStore.setState({ layouts: {} });
  });

  it("opens on Enter on More, its first place pointed; the arrows turn it, Escape and Backspace go back", () => {
    openByClick();
    key("ArrowLeft");
    expect(ring().hovered).toBe(7);
    expect(key("Enter").defaultPrevented).toBe(true);
    expect([ring().arc?.slots.length, ring().item, ring().keyboard]).toEqual([5, 0, true]);
    key("ArrowRight");
    key("ArrowDown");
    expect(ring().item).toBe(2);
    key("ArrowUp");
    expect(ring().item).toBe(1);
    key("ArrowUp");
    key("ArrowUp");
    // Round from the first to the last.
    expect(ring().item).toBe(4);
    // Left turns, as it does on the ring: it no longer goes back.
    key("ArrowLeft");
    expect([ring().arc?.label, ring().item]).toEqual(["More", 3]);
    key("Home");
    expect(ring().item).toBe(0);
    expect(key("Escape").defaultPrevented).toBe(true);
    expect([ring().arc, ring().item, ring().hovered]).toEqual([null, null, 7]);
    key("Enter");
    expect(key("Backspace").defaultPrevented).toBe(true);
    expect([ring().arc, ring().hovered]).toEqual([null, 7]);
    // Backspace never closes the ring.
    expect(key("Backspace").defaultPrevented).toBe(true);
    expect(radialStore.getState().ring).not.toBeNull();
    key("Home");
    expect(ring().hovered).toBe(0);
    key("Escape");
    expect(radialStore.getState().ring).toBeNull();
  });

  it("goes back one step for a key held down, never out of the ring", () => {
    openByClick();
    key("ArrowLeft");
    key("Enter");
    expect(ring().arc).not.toBeNull();
    expect(key("Escape").defaultPrevented).toBe(true);
    expect(ring().arc).toBeNull();
    // Its repeats are consumed and do nothing: the ring is still open.
    expect(key("Escape", { repeat: true }).defaultPrevented).toBe(true);
    expect(key("Backspace", { repeat: true }).defaultPrevented).toBe(true);
    expect(radialStore.getState().ring).not.toBeNull();
    key("Escape");
    expect(radialStore.getState().ring).toBeNull();
  });

  it("runs the chip on Enter or Space, once the menu has gone; a greyed one keeps the key and does nothing", async () => {
    openByClick();
    key("ArrowLeft");
    key("Enter");
    // « Copy »: nothing is selected, nothing runs.
    expect(key("Enter").defaultPrevented).toBe(true);
    expect(radialStore.getState().ring).not.toBeNull();
    // « Duplicate » runs: the ring goes at once, the command on the next frame.
    key("ArrowRight");
    key("ArrowRight");
    key(" ");
    expect(radialStore.getState().ring).toBeNull();
    await nextFrame();
  });

  it("opens under a held slide that rests on More, then runs the chip the slide is released on", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    pointer(text(), "pointerdown", 300, 300);
    pointer(text(), "pointermove", MORE.x, MORE.y);
    expect([ring().hovered, ring().arc ?? null]).toEqual([7, null]);
    vi.advanceTimersByTime(ARC_INTENT_MS);
    expect(ring().arc!.slots).toHaveLength(5);
    // Its places lie under the pointer: nothing is pointed at, and a release there chooses nothing.
    expect([ring().item, ring().arc!.under]).toEqual([null, expect.objectContaining({ x: MORE.x })]);
    // On to « Duplicate »: the slide goes on into the level.
    const duplicate = placeOf(2, 5);
    pointer(text(), "pointermove", duplicate.x, duplicate.y);
    expect([ring().item, ring().hovered]).toEqual([2, 7]);
    pointer(text(), "pointerup", duplicate.x, duplicate.y);
    expect(radialStore.getState().ring).toBeNull();
    vi.useRealTimers();
    await nextFrame();
  });

  it("never opens by hover: a pointer resting on More after a click opens nothing, however long", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    openByClick();
    pointer(text(), "pointermove", MORE.x, MORE.y);
    vi.advanceTimersByTime(2000);
    expect(ring().arc ?? null).toBeNull();
    // Nor does a slide the system took away (a pointercancel) open it afterwards.
    pointer(text(), "pointerdown", 300, 300);
    pointer(text(), "pointermove", MORE.x, MORE.y);
    pointer(text(), "pointercancel", MORE.x, MORE.y);
    vi.advanceTimersByTime(2000);
    expect(ring().arc ?? null).toBeNull();
  });

  it("opens by rest once: a 7 px drift on the place that came under the pointer opens no second level", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    pointer(text(), "pointerdown", 300, 300);
    pointer(text(), "pointermove", MORE.x, MORE.y);
    vi.advanceTimersByTime(ARC_INTENT_MS);
    expect(ring().arc!.label).toBe("More");
    // More's five entries put Arrange in More's own place: lit now, but it does not open by rest.
    const drift = toward(-135, 107);
    pointer(text(), "pointermove", drift.x, drift.y);
    expect(ring().item).toBe(4);
    vi.advanceTimersByTime(400);
    expect([ring().arc!.label, ring().arc!.parent ?? null]).toEqual(["More", null]);
    // Pointed at another place and back, it may.
    const other = placeOf(1, 5);
    pointer(text(), "pointermove", other.x, other.y);
    pointer(text(), "pointermove", MORE.x, MORE.y);
    vi.advanceTimersByTime(ARC_INTENT_MS);
    expect([ring().arc!.label, ring().arc!.parent?.item]).toEqual(["Arrange", 4]);
  });

  it("opens at once when a slide is released on More, unarmed under the pointer, and stays for a click", () => {
    pointer(text(), "pointerdown", 300, 300);
    pointer(text(), "pointermove", MORE.x, MORE.y);
    pointer(text(), "pointerup", MORE.x, MORE.y);
    expect(ring()).toMatchObject({ pressed: false, sliding: false, hovered: 7 });
    expect(ring().arc).not.toBeNull();
    // Its places came under the pointer: released there, nothing is chosen, and the level stays as it opened.
    expect(ring().arc!.under).toEqual(MORE);
    expect(ring().item ?? null).toBeNull();
  });

  it("closes when a slide is released past the dial, from a level", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    pointer(text(), "pointerdown", 300, 300);
    pointer(text(), "pointermove", MORE.x, MORE.y);
    vi.advanceTimersByTime(ARC_INTENT_MS);
    expect(ring().arc).not.toBeNull();
    pointer(text(), "pointermove", 300, 300 + 260);
    pointer(text(), "pointerup", 300, 300 + 260);
    expect(radialStore.getState().ring).toBeNull();
  });

  it("leaves the ring open for a slide released on a greyed chip, at the top and in a level: the hub says why", () => {
    // Top: « Pause », the ring's place 6: nothing runs in this terminal.
    pointer(text(), "pointerdown", 300, 300);
    const pause = placeOf(6, 8);
    pointer(text(), "pointermove", pause.x, pause.y);
    pointer(text(), "pointerup", pause.x, pause.y);
    expect(ring()).toMatchObject({ pressed: false, sliding: false });
    radialStore.setState({ ring: null });
    // In a level: « Copy », first in More, nothing selected.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    pointer(text(), "pointerdown", 300, 300);
    pointer(text(), "pointermove", MORE.x, MORE.y);
    vi.advanceTimersByTime(ARC_INTENT_MS);
    const copy = placeOf(0, 5);
    pointer(text(), "pointermove", copy.x, copy.y);
    expect(ring().item).toBe(0);
    pointer(text(), "pointerup", copy.x, copy.y);
    expect(ring()).toMatchObject({ pressed: false, sliding: false, item: 0 });
    expect(ring().arc).not.toBeNull();
  });

  it("closes from any level on a press outside the dial", () => {
    openByClick();
    key("ArrowLeft");
    key("Enter");
    key("ArrowUp");
    key("Enter");
    expect([ring().arc?.label, ring().arc?.parent?.item]).toEqual(["Arrange", 4]);
    pointer(canvas(), "pointerdown", 700, 100, 0);
    expect(radialStore.getState().ring).toBeNull();
  });

  it("leaves no timer behind when the ring closes under a held slide's rest", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    pointer(text(), "pointerdown", 300, 300);
    pointer(text(), "pointermove", MORE.x, MORE.y);
    expect(vi.getTimerCount()).toBe(1);
    key("Tab");
    expect(radialStore.getState().ring).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("goes back when a slide is released on the hub of a level, the ring staying open", () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    pointer(text(), "pointerdown", 300, 300);
    pointer(text(), "pointermove", MORE.x, MORE.y);
    vi.advanceTimersByTime(ARC_INTENT_MS);
    expect(ring().arc).not.toBeNull();
    pointer(text(), "pointermove", 300, 330);
    pointer(text(), "pointerup", 300, 330);
    expect(radialStore.getState().ring).toMatchObject({ arc: null, pressed: false, sliding: false });
  });
});

describe("the levels of Arrange and Other agent, from the keyboard and by a slide", () => {
  beforeEach(fiveInMore);
  afterEach(() => menuLayoutStore.setState({ layouts: {} }));
  const click = (target: Element, x: number, y: number) => {
    pointer(target, "pointerdown", x, y);
    pointer(target, "pointerup", x, y);
  };
  beforeEach(() => {
    vi.mocked(arrangeAs).mockClear();
    vi.mocked(launchAt).mockClear();
    agentsStore.setState({ agents: FOUND, loaded: true } as never);
  });
  afterEach(() => vi.useRealTimers());

  it("opens the canvas ring's Arrange on Enter, its first layout pointed; the arrows turn along it; Enter arranges once the menu has gone", async () => {
    click(canvas(), 300, 300);
    expect(ring().kind).toBe("canvas");
    key("ArrowLeft");
    key("ArrowLeft");
    key("ArrowLeft");
    expect(ring().hovered).toBe(5);
    expect(key("Enter").defaultPrevented).toBe(true);
    expect([ring().arc?.label, ring().arc?.slots.length, ring().item, ring().arcInstant]).toEqual(["Arrange", 7, 0, true]);
    key("ArrowDown");
    key("ArrowDown");
    key("ArrowUp");
    expect(ring().item).toBe(1);
    expect(key("Enter").defaultPrevented).toBe(true);
    expect(radialStore.getState().ring).toBeNull();
    expect(arrangeAs).not.toHaveBeenCalled();
    await nextFrame();
    expect(arrangeAs).toHaveBeenLastCalledWith("w1", { kind: "scene", only: [] }, "row");
  });

  it("goes back one step on each Escape: from a terminal's layouts to More's level at Arrange, to the ring at More, then closes", () => {
    click(text(), 300, 300);
    key("ArrowLeft");
    key("Enter");
    // From « Copy », round to « Arrange », More's last.
    key("ArrowUp");
    expect([ring().arc?.label, ring().item]).toEqual(["More", 4]);
    key("Enter");
    expect([ring().arc?.label, ring().arc?.slots.length, ring().item, ring().arc?.parent?.item, ring().hovered]).toEqual(["Arrange", 7, 0, 4, 7]);
    expect(key("Escape").defaultPrevented).toBe(true);
    expect([ring().arc?.label, ring().item, ring().hovered]).toEqual(["More", 4, 7]);
    key("Escape");
    expect([ring().arc ?? null, ring().item ?? null, ring().hovered]).toEqual([null, null, 7]);
    key("Escape");
    expect(radialStore.getState().ring).toBeNull();
    expect(arrangeAs).not.toHaveBeenCalled();
  });

  it("keeps Enter on the selection's greyed Arrange: no level of layouts opens for drawings alone", () => {
    click(canvas(), 150, 140);
    expect(ring().kind).toBe("selection");
    key("ArrowLeft");
    key("ArrowLeft");
    expect(ring().hovered).toBe(6);
    expect(key("Enter").defaultPrevented).toBe(true);
    expect([radialStore.getState().ring !== null, ring().arc ?? null]).toEqual([true, null]);
  });

  it("opens Other agent's level on Enter and starts the agent picked at the ring's press point", async () => {
    click(canvas(), 300, 300);
    const at = ring().context.at;
    key("ArrowLeft");
    key("ArrowLeft");
    expect(ring().hovered).toBe(6);
    key("Enter");
    expect([ring().arc?.label, ring().arc?.slots.length, ring().item]).toEqual(["Start another agent", 2, 0]);
    key("ArrowRight");
    key("Enter");
    await nextFrame();
    expect(launchAt).toHaveBeenCalledTimes(1);
    expect(launchAt).toHaveBeenLastCalledWith("codex", at);
  });

  it("acts once on Enter or Space held down: the repeats of the key that opened Arrange's level never run its first layout", async () => {
    click(canvas(), 300, 300);
    key("ArrowLeft");
    key("ArrowLeft");
    key("ArrowLeft");
    key("Enter");
    expect([ring().arc?.label, ring().item]).toEqual(["Arrange", 0]);
    expect(key("Enter", { repeat: true }).defaultPrevented).toBe(true);
    expect(key(" ", { repeat: true }).defaultPrevented).toBe(true);
    expect(ring().arc?.label).toBe("Arrange");
    await nextFrame();
    expect(arrangeAs).not.toHaveBeenCalled();
  });

  it("runs the layout a slide is released on, within 24 px of the press, when the ring was pushed off the window's edge", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    // Pressed at x 20: the ring's center is moved to x 152, and the press lies over its left side.
    pointer(canvas(), "pointerdown", 20, 400);
    const center = ring().center;
    expect(center.x).toBeGreaterThan(140);
    const at = (degrees: number, radius: number) => ({ x: center.x + radius * Math.cos((degrees * Math.PI) / 180), y: center.y + radius * Math.sin((degrees * Math.PI) / 180) });
    const arrange = at(-90 + 5 * 45, 100);
    pointer(canvas(), "pointermove", arrange.x, arrange.y);
    vi.advanceTimersByTime(ARC_INTENT_MS);
    expect(ring().arc?.label).toBe("Arrange");
    // On to « 3 columns » and lit, then to the layout at the press itself (7 places: « 4 columns », the left one).
    const columns = at(-90 + 4 * (360 / 7), 100);
    pointer(canvas(), "pointermove", columns.x + 25, columns.y);
    pointer(canvas(), "pointermove", columns.x, columns.y);
    expect(ring().item).toBe(4);
    pointer(canvas(), "pointermove", 30, 400);
    expect(ring().item).toBe(5);
    pointer(canvas(), "pointerup", 30, 400);
    expect(radialStore.getState().ring).toBeNull();
    vi.useRealTimers();
    await nextFrame();
    expect(arrangeAs).toHaveBeenLastCalledWith("w1", { kind: "scene", only: [] }, "columns-4");
  });

  it("goes on into a terminal's layouts under a slide, chooses nothing released where they came under it, and arranges in the one the slide moves on to", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const slideToLayouts = () => {
      pointer(text(), "pointerdown", 300, 300);
      pointer(text(), "pointermove", MORE.x, MORE.y);
      vi.advanceTimersByTime(ARC_INTENT_MS);
      // Round another place of More's level and back to Arrange: the rest opens its layouts once.
      const other = placeOf(1, 5);
      pointer(text(), "pointermove", other.x, other.y);
      pointer(text(), "pointermove", MORE.x, MORE.y);
      vi.advanceTimersByTime(ARC_INTENT_MS);
      expect([ring().arc?.label, ring().arc?.parent?.item, ring().item ?? null]).toEqual(["Arrange", 4, null]);
    };
    slideToLayouts();
    // Released where the layouts came under it: nothing chosen, the ring stays for a click.
    pointer(text(), "pointerup", MORE.x + 1, MORE.y);
    expect(ring()).toMatchObject({ pressed: false, sliding: false });
    expect(ring().arc?.label).toBe("Arrange");
    expect(arrangeAs).not.toHaveBeenCalled();
    // A new slide, on to « Tree », the last layout: it arranges.
    radialStore.setState({ ring: null });
    pointer(text(), "pointerdown", 300, 300);
    pointer(text(), "pointermove", MORE.x, MORE.y);
    vi.advanceTimersByTime(ARC_INTENT_MS);
    pointer(text(), "pointermove", placeOf(1, 5).x, placeOf(1, 5).y);
    pointer(text(), "pointermove", MORE.x, MORE.y);
    vi.advanceTimersByTime(ARC_INTENT_MS);
    const tree = placeOf(6, 7);
    pointer(text(), "pointermove", tree.x, tree.y);
    expect(ring().item).toBe(6);
    pointer(text(), "pointerup", tree.x, tree.y);
    expect(radialStore.getState().ring).toBeNull();
    vi.useRealTimers();
    await nextFrame();
    expect(arrangeAs).toHaveBeenLastCalledWith("w1", { kind: "scene", only: [] }, "tree");
  });
});

describe("a level of more than eight, from the keyboard and by a slide", () => {
  const click = (target: Element, x: number, y: number) => {
    pointer(target, "pointerdown", x, y);
    pointer(target, "pointerup", x, y);
  };
  /** The canvas ring's Other agent (place 6), made to hold nine agents. */
  const nineAgents = () => {
    agentsStore.setState({ agents: FOUND, loaded: true } as never);
    const entries = Array.from({ length: 9 }, (_, i) => ({ command: { id: `n${i}`, label: `Agent ${i}`, section: "", keywords: [], available: () => true, run: () => undefined }, short: () => `A${i}`, icon: ICONS.more }));
    vi.spyOn(RINGS.canvas[6]!, "arc").mockReturnValue(entries);
  };
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("turns the pages with Enter on More and skips the empty places of a short last page", () => {
    nineAgents();
    click(canvas(), 300, 300);
    key("ArrowLeft");
    key("ArrowLeft");
    key("Enter");
    expect([ring().arc!.slots.length, ring().item]).toEqual([9, 0]);
    // Round from the first to the last place: More (2).
    key("ArrowLeft");
    expect(ring().item).toBe(7);
    key("Enter");
    expect([ring().arc!.page, ring().item]).toEqual([1, 7]);
    // Page 2 holds two agents: the arrows go 7, 0, 1, 7 and never stop on an empty place.
    key("ArrowRight");
    key("ArrowRight");
    expect(ring().item).toBe(1);
    key("ArrowRight");
    expect(ring().item).toBe(7);
    key("ArrowLeft");
    expect(ring().item).toBe(1);
    key("Home");
    expect(ring().item).toBe(0);
    // More again from the keyboard: back to the first page, More still pointed.
    key("ArrowLeft");
    key("Enter");
    expect([ring().arc!.page, ring().item]).toEqual([0, 7]);
  });

  it("turns one page when a held slide rests on More, not a page every rest", () => {
    nineAgents();
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    pointer(canvas(), "pointerdown", 300, 300);
    const other = placeOf(6, 8);
    pointer(canvas(), "pointermove", other.x, other.y);
    vi.advanceTimersByTime(ARC_INTENT_MS);
    expect(ring().arc!.slots).toHaveLength(9);
    const more = placeOf(7, 8);
    pointer(canvas(), "pointermove", more.x, more.y);
    expect(ring().item).toBe(7);
    vi.advanceTimersByTime(ARC_INTENT_MS);
    expect(ring().arc!.page).toBe(1);
    vi.advanceTimersByTime(600);
    expect(ring().arc!.page).toBe(1);
    // Pointed at another place and back, it turns again.
    const first = placeOf(0, 8);
    pointer(canvas(), "pointermove", first.x, first.y);
    pointer(canvas(), "pointermove", more.x, more.y);
    vi.advanceTimersByTime(ARC_INTENT_MS);
    expect(ring().arc!.page).toBe(0);
  });
});

describe("a ring the person arranged, from the keyboard", () => {
  afterEach(() => menuLayoutStore.setState({ layouts: {} }));

  it("turns over the chips that are there: a hidden one is skipped, and Enter runs the one the arrows reach", async () => {
    menuLayoutStore.setState({
      layouts: { "ring.terminal": { ring: ["terminal.review", "terminal.rename", "terminal.relaunch", "terminal.close", "terminal.note", "terminal.pauseResume"], more: [], hidden: ["terminal.paste", "terminal.copy", "terminal.stop", "terminal.duplicate", "terminal.leaveGroup", "terminal.arrange", "terminal.addToChat"] } },
    } as never);
    pointer(text(), "pointerdown", 300, 300);
    pointer(text(), "pointerup", 300, 300);
    // Six chips, no More: the arrows go round the six.
    key("ArrowRight");
    key("ArrowRight");
    expect(ring().hovered).toBe(1);
    expect(lineAt(viewOf(ring()), 1)?.label).toBe("Rename");
    key("ArrowLeft");
    key("ArrowLeft");
    expect(ring().hovered).toBe(5);
    expect(lineAt(viewOf(ring()), 5)?.label).toBe("Pause");
    key("Home");
    expect(ring().hovered).toBe(0);
    key("ArrowLeft");
    expect(ring().hovered).toBe(5);
    expect(viewOf(ring()).count).toBe(6);
  });
});
