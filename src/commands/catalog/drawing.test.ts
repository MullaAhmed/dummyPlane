// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { canvasStore } from "@/canvas/canvasStore";
import { CANVAS_KEYS, copyCanvasSelection, openNativeMenuAt, pasteOnCanvasAt, pressCanvasKey, startTextAt, ungroupDrawings } from "@/radial/bridges";
import { arrangeWorkspace } from "@/agents/arrangeCanvas";
import { clientOf } from "@/agents/placement";
import { ungroup } from "@/agents/groups";
import { groupSelection } from "@/agents/selectionGroup";
import { exportCurrentPng, exportCurrentScene, importIntoScene } from "@/shell/sceneActions";
import { labelOf, sectionOf, type CommandContext } from "../command";
import { pendingUiRequest } from "../uiRequests";
import { DRAWING, SCENE } from "./drawing";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/agents/selectionGroup", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/agents/selectionGroup")>()), groupSelection: vi.fn() }));
vi.mock("@/agents/arrangeCanvas", () => ({ arrangeWorkspace: vi.fn() }));
vi.mock("@/shell/sceneActions", () => ({ exportCurrentScene: vi.fn(), importIntoScene: vi.fn(), exportCurrentPng: vi.fn() }));
vi.mock("@/radial/bridges", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/radial/bridges")>()),
  pressCanvasKey: vi.fn(),
  copyCanvasSelection: vi.fn(),
  pasteOnCanvasAt: vi.fn(() => Promise.resolve()),
  startTextAt: vi.fn(),
  openNativeMenuAt: vi.fn(),
  ungroupDrawings: vi.fn(),
}));
vi.mock("@/agents/groups", () => ({ ungroup: vi.fn() }));

const busy: CommandContext = { project: true, workspaceId: "w1", terminalCount: 0, terminalId: null };
const setActiveTool = vi.fn();
const updateScene = vi.fn();
let container: HTMLDivElement;
const keys: KeyboardEvent[] = [];

beforeEach(() => {
  setActiveTool.mockClear();
  keys.length = 0;
  canvasStore.setState({ api: { setActiveTool, updateScene, getAppState: () => ({ selectedElementIds: {} }), getSceneElements: () => [] } as unknown as ExcalidrawImperativeAPI });
  document.body.innerHTML = '<div class="excalidraw excalidraw-container" tabindex="0"></div><textarea></textarea>';
  container = document.querySelector<HTMLDivElement>(".excalidraw-container")!;
  container.addEventListener("keydown", (e) => keys.push(e));
});
afterEach(() => document.body.replaceChildren());

describe("Dessin", () => {
  it("lists the tools, the hand included, with Excalidraw's keys, then Annuler and Rétablir", () => {
    expect(DRAWING.map((c) => [labelOf(c, busy), c.keys ?? null])).toEqual([
      ["Selection", "V"],
      ["Hand", "H"],
      ["Rectangle", "R"],
      ["Ellipse", "O"],
      ["Diamond", "D"],
      ["Line", "L"],
      ["Arrow", "A"],
      ["Frame", "F"],
      ["Text", "T"],
      ["Pen", "P"],
      ["Eraser", "E"],
      ["Image", null],
      ["Undo", "Ctrl+Z"],
      ["Redo", "Ctrl+Y"],
      ["Copy", "Ctrl+C"],
      ["Paste", "Ctrl+V"],
      ["Duplicate", "Ctrl+D"],
      ["Group selection", null],
      ["Ungroup selection", null],
      ["Bring to front", "Ctrl+Shift+]"],
      ["Send to back", "Ctrl+Shift+["],
      ["Lock", "Ctrl+Shift+L"],
      ["Delete", "Delete"],
      ["More drawing options…", null],
    ]);
  });

  it("picks a tool and gives the keyboard to the canvas", async () => {
    document.querySelector("textarea")!.focus();
    await DRAWING.find((c) => c.id === "tool.rectangle")!.run(busy);
    expect(setActiveTool).toHaveBeenCalledWith({ type: "rectangle" });
    expect(document.activeElement).toBe(container);
  });

  it("undoes and redoes with Excalidraw's own keys, sent to its container", async () => {
    await DRAWING.find((c) => c.id === "edit.undo")!.run(busy);
    await DRAWING.find((c) => c.id === "edit.redo")!.run(busy);
    expect(keys.map((k) => [k.key, k.ctrlKey])).toEqual([
      ["z", true],
      ["y", true],
    ]);
  });

  it("sends the key before giving the keyboard back, so Excalidraw's undo cannot overwrite the release", async () => {
    // Excalidraw computes an undo from the state of the moment: a release still
    // pending would be overwritten, leaving the terminal active and selected.
    const order: string[] = [];
    container.addEventListener("keydown", (e) => order.push(`key ${e.key}`));
    updateScene.mockImplementation(() => order.push("release"));
    await DRAWING.find((c) => c.id === "edit.undo")!.run(busy);
    await DRAWING.find((c) => c.id === "edit.redo")!.run(busy);
    expect(order).toEqual(["key z", "release", "key y", "release"]);
    expect(document.activeElement).toBe(container);
    updateScene.mockReset();
  });
});

describe("Dessin, sur la sélection", () => {
  const view = { scrollX: 0, scrollY: 0, zoom: 2, width: 800, height: 600, offsetLeft: 5, offsetTop: 7, tool: "selection", selectedIds: [], editingFrame: null, mode: null };
  const mixed = (selected: Record<string, boolean>) =>
    canvasStore.setState({
      view,
      api: { getAppState: () => ({ selectedElementIds: selected }), getSceneElements: () => [{ id: "r1", locked: true }, { id: "r2", locked: false }] } as unknown as ExcalidrawImperativeAPI,
    });
  const scene = (selected: Record<string, boolean>, locked = false) =>
    canvasStore.setState({
      view,
      api: {
        setActiveTool,
        updateScene,
        getAppState: () => ({ selectedElementIds: selected }),
        getSceneElements: () => [{ id: "r1", locked }],
      } as unknown as ExcalidrawImperativeAPI,
    });
  const run = (id: string, ctx: CommandContext = busy) => DRAWING.find((c) => c.id === id)!.run(ctx);

  it("acts on the selection with Excalidraw's own keys, offered only with a selection", async () => {
    scene({});
    expect(DRAWING.filter((c) => c.id.startsWith("drawing.") && c.available(busy)).map((c) => c.id)).toEqual(["drawing.paste"]);
    scene({ r1: true });
    await run("drawing.duplicate");
    expect(pressCanvasKey).toHaveBeenLastCalledWith(CANVAS_KEYS.duplicate);
    await run("drawing.front");
    expect(pressCanvasKey).toHaveBeenLastCalledWith(CANVAS_KEYS.front);
    await run("drawing.back");
    expect(pressCanvasKey).toHaveBeenLastCalledWith(CANVAS_KEYS.back);
    await run("drawing.delete");
    expect(pressCanvasKey).toHaveBeenLastCalledWith(CANVAS_KEYS.delete);
    await run("drawing.copy");
    expect(copyCanvasSelection).toHaveBeenCalled();
  });

  it("names the lock after the selection's state", () => {
    scene({ r1: true });
    expect(labelOf(DRAWING.find((c) => c.id === "drawing.lock")!, busy)).toBe("Lock");
    scene({ r1: true }, true);
    expect(labelOf(DRAWING.find((c) => c.id === "drawing.lock")!, busy)).toBe("Unlock");
  });

  it("offers Unlock on a mixed selection: Excalidraw's lock unlocks it whole", () => {
    mixed({ r1: true, r2: true });
    expect(labelOf(DRAWING.find((c) => c.id === "drawing.lock")!, busy)).toBe("Unlock");
  });

  it("pastes and starts a text where the radial menu was opened, else at the middle of the canvas", async () => {
    scene({});
    await run("drawing.paste", { ...busy, at: { x: 10, y: 20 } });
    expect(pasteOnCanvasAt).toHaveBeenLastCalledWith({ x: 25, y: 47 });
    await run("drawing.paste");
    expect(pasteOnCanvasAt).toHaveBeenLastCalledWith({ x: 405, y: 307 });
    await run("tool.text", { ...busy, at: { x: 10, y: 20 } });
    expect(startTextAt).toHaveBeenLastCalledWith({ x: 25, y: 47 });
    await run("tool.text");
    expect(setActiveTool).toHaveBeenLastCalledWith({ type: "text" });
  });

  describe("Group selection", () => {
    const group = DRAWING.find((c) => c.id === "selection.group")!;
    const terminals = [
      { id: "a", type: "embeddable", isDeleted: false, frameId: null, x: 0, y: 0, width: 720, height: 440, customData: { kind: "terminal" } },
      { id: "b", type: "embeddable", isDeleted: false, frameId: null, x: 800, y: 0, width: 720, height: 440, customData: { kind: "terminal" } },
      { id: "c", type: "embeddable", isDeleted: false, frameId: "g1", x: 5000, y: 0, width: 720, height: 440, customData: { kind: "terminal" } },
      { id: "g1", type: "frame", isDeleted: false, frameId: null, x: 4900, y: -50, width: 1000, height: 600 },
    ];
    const selecting = (selected: Record<string, boolean>) =>
      canvasStore.setState({ view, api: { getAppState: () => ({ selectedElementIds: selected }), getSceneElements: () => terminals } as unknown as ExcalidrawImperativeAPI });

    it("shows in the palette's Drawing section once two terminals are selected, and not before", () => {
      expect([sectionOf(group, busy), labelOf(group, busy)]).toEqual(["Drawing", "Group selection"]);
      selecting({});
      expect(group.available(busy)).toBe(false);
      selecting({ a: true });
      expect(group.available(busy)).toBe(false);
      selecting({ a: true, b: true });
      expect([group.available(busy), group.disabled?.(busy)]).toEqual([true, null]);
      expect(group.available({ ...busy, project: false })).toBe(false);
    });

    it("is greyed, with its reason, when a terminal is already in a group or a group is selected", () => {
      selecting({ a: true, b: true, c: true });
      expect([group.available(busy), group.disabled?.(busy)]).toEqual([true, "something selected is already in a group or a frame"]);
      selecting({ a: true, b: true, g1: true });
      expect(group.disabled?.(busy)).toBe("a group is selected");
    });

    it("is greyed when a node stands between the terminals: the frame would show it in the group", () => {
      terminals.push({ id: "mid", type: "embeddable", isDeleted: false, frameId: null, x: 400, y: 0, width: 720, height: 440, customData: { kind: "terminal" } });
      try {
        selecting({ a: true, b: true });
        expect([group.available(busy), group.disabled?.(busy)]).toEqual([true, "something is in the way"]);
        selecting({ a: true, b: true, mid: true });
        expect(group.disabled?.(busy)).toBeNull();
      } finally {
        terminals.pop();
      }
    });

    it("reads the ring's selection rather than Excalidraw's, which has not committed the press yet", async () => {
      selecting({});
      // The ring's context carries its press point: the pointer asked, the view may glide to the label.
      const ring = { ...busy, selectionIds: ["a", "b"], at: { x: 10, y: 20 } };
      expect(group.available(ring)).toBe(true);
      await group.run(ring);
      expect(groupSelection).toHaveBeenLastCalledWith(["a", "b"], "pointer");
      selecting({ a: true, b: true });
      await group.run(busy);
      expect(groupSelection).toHaveBeenLastCalledWith(["a", "b"], "keyboard");
    });
  });

  describe("Ungroup selection", () => {
    const ungroupCommand = DRAWING.find((c) => c.id === "selection.ungroup")!;
    const info = { kind: "group", role: "general", pantheon: "egyptian" };
    const node = (id: string, frameId: string | null) => ({ id, type: "embeddable", isDeleted: false, frameId, groupIds: [], customData: { kind: "terminal" } });
    const shape = (id: string, groupIds: string[], frameId: string | null = null) => ({ id, type: "rectangle", isDeleted: false, frameId, groupIds });
    const elements = [
      { id: "g1", type: "frame", isDeleted: false, frameId: null, groupIds: [], customData: { dummyplane: info } },
      node("a", "g1"),
      node("b", "g1"),
      { id: "g2", type: "frame", isDeleted: false, frameId: null, groupIds: [], customData: { dummyplane: info } },
      node("c", "g2"),
      node("loose", null),
      shape("r1", ["inner", "s1"]),
      shape("r2", ["inner", "s1"]),
      shape("r4", ["s1"]),
      shape("r3", []),
      shape("in-frame-1", ["s2"], "g1"),
      shape("in-frame-2", ["s2"], "g1"),
      { ...node("note", "g1"), customData: { kind: "note" } },
    ];
    let editingGroupId: string | null = null;
    const selecting = (...ids: string[]) =>
      canvasStore.setState({
        view,
        api: {
          getAppState: () => ({ selectedElementIds: Object.fromEntries(ids.map((id) => [id, true])), editingGroupId }),
          getSceneElements: () => elements,
        } as unknown as ExcalidrawImperativeAPI,
      });
    const state = () => [ungroupCommand.available(busy), ungroupCommand.disabled?.(busy) ?? null];

    it("is named in the palette's Drawing section, with Ctrl+Shift+G", () => {
      expect([sectionOf(ungroupCommand, busy), labelOf(ungroupCommand, busy), ungroupCommand.shortcut]).toEqual(["Drawing", "Ungroup selection", "Ctrl+Shift+G"]);
    });

    it("ungroups a dummyPlane group from its frame, its members, or a single member", async () => {
      for (const ids of [["g1"], ["a", "b"], ["g1", "a", "b"], ["a"]]) {
        selecting(...ids);
        expect(state(), ids.join()).toEqual([true, null]);
        vi.mocked(ungroup).mockClear();
        await ungroupCommand.run(busy);
        expect(ungroup, ids.join()).toHaveBeenCalledWith("g1");
      }
      expect(ungroupDrawings).not.toHaveBeenCalled();
    });

    it("is greyed, with its reason, over two groups or something outside the group, and then does nothing", async () => {
      selecting("a", "c");
      expect(state()).toEqual([true, "the selection spans several groups"]);
      selecting("a", "loose");
      expect(state()).toEqual([true, "something outside the group is selected"]);
      selecting("g1", "r3");
      expect(state()).toEqual([true, "something outside the group is selected"]);
      vi.mocked(ungroup).mockClear();
      await ungroupCommand.run(busy);
      expect(ungroup).not.toHaveBeenCalled();
    });

    it("takes Excalidraw's groups of drawings apart, the outermost of each, with Excalidraw's own Ungroup", async () => {
      selecting("r1", "r2");
      expect(state()).toEqual([true, null]);
      await ungroupCommand.run(busy);
      expect(ungroupDrawings).toHaveBeenLastCalledWith(["s1"]);
      // Inside the group entered by a double-click, the group under it.
      editingGroupId = "s1";
      try {
        selecting("r1");
        await ungroupCommand.run(busy);
        expect(ungroupDrawings).toHaveBeenLastCalledWith(["inner"]);
      } finally {
        editingGroupId = null;
      }
      // Drawings in a group's frame are drawings, not its members.
      selecting("in-frame-1", "in-frame-2");
      await ungroupCommand.run(busy);
      expect(ungroupDrawings).toHaveBeenLastCalledWith(["s2"]);
    });

    it("is not offered with nothing to ungroup, nor for drawings selected with a terminal: the key goes on to Excalidraw", () => {
      selecting();
      expect(ungroupCommand.available(busy)).toBe(false);
      // A quick note in a group's frame is not a member: alone, it never dissolves the group.
      selecting("note");
      expect(ungroupCommand.available(busy)).toBe(false);
      selecting("r3");
      expect(ungroupCommand.available(busy)).toBe(false);
      selecting("r1", "r2", "loose");
      expect(ungroupCommand.available(busy)).toBe(false);
      selecting("loose");
      expect(ungroupCommand.available(busy)).toBe(false);
      selecting("g1");
      expect(ungroupCommand.available({ ...busy, project: false })).toBe(false);
    });

    it("reads the ring's selection rather than Excalidraw's", async () => {
      selecting();
      const ring = { ...busy, selectionIds: ["a", "b"] };
      expect(ungroupCommand.available(ring)).toBe(true);
      vi.mocked(ungroup).mockClear();
      await ungroupCommand.run(ring);
      expect(ungroup).toHaveBeenCalledWith("g1");
    });
  });

  it("offers More… in the radial menu only: Excalidraw's menu at its point", async () => {
    scene({ r1: true });
    const more = DRAWING.find((c) => c.id === "drawing.more")!;
    expect(more.available(busy)).toBe(false);
    expect(more.available({ ...busy, at: { x: 10, y: 20 } })).toBe(true);
    await more.run({ ...busy, at: { x: 10, y: 20 } });
    expect(openNativeMenuAt).toHaveBeenCalledWith({ x: 25, y: 47 });
  });
});

describe("Scene", () => {
  it("exports, imports and saves a PNG as the settings menu does", async () => {
    expect(SCENE.map((c) => labelOf(c, busy))).toEqual(["Export the workspace…", "Import a workspace…", "Export as image…", "Arrange", "Arrange as…", "Arrange the whole canvas", "Arrange the selection", "Arrange the selection as a tree"]);
    for (const command of SCENE.slice(0, 3)) await command.run(busy);
    expect([exportCurrentScene, importIntoScene, exportCurrentPng].every((f) => vi.mocked(f).mock.calls.length === 1)).toBe(true);
  });

  it("arranges the workspace's terminals, the ring's selection or else Excalidraw's, as one undoable step", async () => {
    const arrange = SCENE.find((c) => c.id === "scene.arrange")!;
    await arrange.run({ ...busy, selectionIds: ["a", "b"] });
    expect(arrangeWorkspace).toHaveBeenLastCalledWith("w1", { only: ["a", "b"], undoable: true });
    expect(arrange.available({ ...busy, project: false })).toBe(false);
  });

  it("asks which layout to arrange in, for the ring's selection, at the ring's point or else the middle of the canvas, and arranges nothing until one is picked", async () => {
    const as = SCENE.find((c) => c.id === "scene.arrangeAs")!;
    vi.mocked(arrangeWorkspace).mockClear();
    const view = { ...canvasStore.getState().view, width: 1000, height: 600, offsetLeft: 40, offsetTop: 30, scrollX: 5, scrollY: 7, zoom: 2 };
    canvasStore.setState({ view });
    expect([as.available(busy), as.available({ ...busy, project: false })]).toEqual([true, false]);
    await as.run({ ...busy, selectionIds: ["a", "b"], at: { x: 10, y: 20 } });
    expect(pendingUiRequest()).toEqual({ kind: "arrangeMenu", workspaceId: "w1", target: { kind: "scene", only: ["a", "b"] }, at: clientOf({ x: 10, y: 20 }, view) });
    // From the palette: Excalidraw's own selection (none here), at the middle of the canvas.
    await as.run(busy);
    expect(pendingUiRequest()).toEqual({ kind: "arrangeMenu", workspaceId: "w1", target: { kind: "scene", only: [] }, at: { x: 540, y: 330 } });
    expect(arrangeWorkspace).not.toHaveBeenCalled();
  });

  it("lists Arrange the whole canvas and Arrange the selection in the Scene section, next to Arrange", () => {
    const ids = SCENE.map((c) => c.id);
    expect(ids.slice(ids.indexOf("scene.arrange"))).toEqual(["scene.arrange", "scene.arrangeAs", "scene.arrangeCanvas", "scene.arrangeSelection", "scene.arrangeSelectionTree"]);
    for (const id of ["scene.arrangeAs", "scene.arrangeCanvas", "scene.arrangeSelection", "scene.arrangeSelectionTree"]) {
      const command = SCENE.find((c) => c.id === id)!;
      expect(sectionOf(command, busy)).toBe("Scene");
      expect(command.keywords).toContain("arrange");
      expect(command.available({ ...busy, project: false })).toBe(false);
    }
  });

  it("arranges the whole canvas, whatever is selected, as one undoable step", async () => {
    const whole = SCENE.find((c) => c.id === "scene.arrangeCanvas")!;
    expect([whole.available(busy), whole.disabled?.(busy) ?? null]).toEqual([true, null]);
    await whole.run({ ...busy, selectionIds: ["a", "b"] });
    expect(arrangeWorkspace).toHaveBeenLastCalledWith("w1", { scope: "canvas", undoable: true });
  });

  it("greys Arrange the selection, with its reason, while nothing is selected, and then does nothing", async () => {
    const selection = SCENE.find((c) => c.id === "scene.arrangeSelection")!;
    vi.mocked(arrangeWorkspace).mockClear();
    expect([selection.available(busy), selection.disabled?.(busy)]).toEqual([true, "nothing selected"]);
    expect(selection.disabled?.({ ...busy, selectionIds: [] })).toBe("nothing selected");
    await selection.run(busy);
    expect(arrangeWorkspace).not.toHaveBeenCalled();
  });

  it("arranges the selection alone, the ring's or else Excalidraw's, as one undoable step", async () => {
    const selection = SCENE.find((c) => c.id === "scene.arrangeSelection")!;
    const ring = { ...busy, selectionIds: ["a", "b"] };
    expect(selection.disabled?.(ring)).toBeNull();
    await selection.run(ring);
    expect(arrangeWorkspace).toHaveBeenLastCalledWith("w1", { only: ["a", "b"], scope: "selection", undoable: true });
    canvasStore.setState({ api: { getAppState: () => ({ selectedElementIds: { c: true, d: false } }), getSceneElements: () => [] } as unknown as ExcalidrawImperativeAPI });
    expect(selection.disabled?.(busy)).toBeNull();
    await selection.run(busy);
    expect(arrangeWorkspace).toHaveBeenLastCalledWith("w1", { only: ["c"], scope: "selection", undoable: true });
  });

  it("arranges the selection alone as a tree, whatever the setting holds, greyed with nothing selected; one undo", async () => {
    const tree = SCENE.find((c) => c.id === "scene.arrangeSelectionTree")!;
    vi.mocked(arrangeWorkspace).mockClear();
    expect(tree.disabled?.({ ...busy, selectionIds: [] })).toBe("nothing selected");
    await tree.run({ ...busy, selectionIds: [] });
    expect(arrangeWorkspace).not.toHaveBeenCalled();
    const ring = { ...busy, selectionIds: ["a", "b"] };
    expect(tree.disabled?.(ring)).toBeNull();
    await tree.run(ring);
    expect(arrangeWorkspace).toHaveBeenLastCalledWith("w1", { only: ["a", "b"], scope: "selection", layout: "tree", undoable: true });
  });
});
