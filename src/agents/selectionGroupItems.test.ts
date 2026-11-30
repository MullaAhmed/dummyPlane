// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { canvasStore } from "@/canvas/canvasStore";
import { withFoldedDrawingsShown } from "@/canvas/groups";
import { createNodeElement } from "@/canvas/nodeElement";
import { linkFor, withNoteLink } from "@/nodes/note/link";
import { uiStore } from "@/store/ui";
import { workspacesStore } from "@/store/workspaces";
import { arrangedElements } from "./arrange";
import { boxOf } from "./arrangeDrawings";
import { anchorsOf } from "./attachments";
import { overlap } from "./groupLayout";
import { closeGroup, setGroupFolded, ungroup } from "./groups";
import { canGroup, groupingOf, groupSelection } from "./selectionGroup";

vi.mock("@excalidraw/excalidraw", () => ({ CaptureUpdateAction: { IMMEDIATELY: "i" }, newElementWith: (e: object, patch: object) => ({ ...e, ...patch }) }));

/** Texts, drawings and other items join a group with the agents they are selected with (./selectionGroup.ts). */

const terminal = (id: string, x: number, y: number, fields: Record<string, unknown> = {}) => ({ ...createNodeElement("terminal", { x: 0, y: 0 }), id, x, y, ...fields }) as ExcalidrawElement;
const node = (kind: "fleet" | "kanban" | "note", id: string, x: number, y: number) => ({ ...createNodeElement(kind, { x: 0, y: 0 }), id, x, y }) as ExcalidrawElement;
const drawn = (id: string, type: string, x: number, y: number, width: number, height: number, fields: Record<string, unknown> = {}) =>
  ({ id, type, x, y, width, height, angle: 0, isDeleted: false, frameId: null, groupIds: [], opacity: 100, locked: false, version: 1, ...fields }) as unknown as ExcalidrawElement;
const text = (id: string, x: number, y: number, fields: Record<string, unknown> = {}) => drawn(id, "text", x, y, 120, 30, { text: id, containerId: null, ...fields });
/** An agent's drawing (./canvas/drawings.ts): two shapes sharing the drawing's group, the first labelled. */
const agentDrawing = (x: number, y: number) => {
  const mark = (ref: string) => ({ customData: { dummyplane: { kind: "drawing", drawing: "d1", drawnBy: "a", ref } }, groupIds: ["d1"] });
  return [
    drawn("box1", "rectangle", x, y, 200, 100, mark("box1")),
    drawn("box1-label", "text", x + 20, y + 30, 160, 30, { containerId: "box1", text: "plan" }),
    drawn("box2", "ellipse", x + 260, y, 120, 100, mark("box2")),
  ];
};
const ids = (elements: readonly ExcalidrawElement[]) => elements.map((e) => e.id);
const get = (elements: readonly ExcalidrawElement[], id: string) => elements.find((e) => e.id === id)!;

let scene: ExcalidrawElement[];
const view = { scrollX: 0, scrollY: 0, zoom: 1, width: 1600, height: 900, offsetLeft: 0, offsetTop: 0, tool: "selection", selectedIds: [], editingFrame: null, mode: null };
const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

beforeEach(async () => {
  await nextFrame();
  scene = [];
  const api = {
    getSceneElements: () => scene.filter((e) => !e.isDeleted),
    getSceneElementsIncludingDeleted: () => scene,
    updateScene: (args: { elements: ExcalidrawElement[] }) => {
      scene = args.elements;
    },
    scrollToContent: vi.fn(),
  };
  mockIPC(() => undefined);
  canvasStore.setState({ api: api as unknown as ExcalidrawImperativeAPI, frames: [], view });
  workspacesStore.setState({ activeId: "w1", workspaces: [] } as never);
  uiStore.getState().setRenamingGroup(null);
});

describe("Group with texts and canvas items", () => {
  it("takes a text, a shape and an arrow selected with the terminals into the group, children of its frame, inside it", () => {
    scene = [terminal("a", 0, 0), terminal("b", 800, 0), text("note", 0, 600), drawn("shape", "rectangle", 900, 600, 200, 120), drawn("arrow", "arrow", 300, 600, 300, 0, { points: [[0, 0], [300, 0]] })];
    const id = groupSelection(["a", "b", "note", "shape", "arrow"], "keyboard")!;
    expect(id).not.toBeNull();
    const frame = get(scene, id);
    for (const member of ["a", "b", "note", "shape", "arrow"]) {
      const e = get(scene, member);
      expect(e.frameId, member).toBe(id);
      const box = boxOf(e);
      expect(box.x >= frame.x && box.y >= frame.y && box.x + box.width <= frame.x + frame.width && box.y + box.height <= frame.y + frame.height, member).toBe(true);
    }
  });

  it("takes an agent's drawing whole when one of its shapes is selected, the label typed in it too", () => {
    const elements = [terminal("a", 0, 0), terminal("b", 800, 0), ...agentDrawing(0, 2000)];
    const grouping = groupingOf(elements, ["a", "b", "box2"]);
    expect(ids(grouping.members)).toEqual(["a", "b", "box1", "box1-label", "box2"]);
    // A label picked alone takes its shape, and the shape its drawing.
    expect(ids(groupingOf(elements, ["a", "box1-label"]).members)).toEqual(["a", "box1", "box1-label", "box2"]);
  });

  it("takes in a drawing standing wholly in the group's box, unselected; one across its edge stays out and in nobody's way", () => {
    const between = text("between", 740, 100);
    const across = drawn("across", "rectangle", 1400, 100, 900, 100);
    const grouping = groupingOf([terminal("a", 0, 0), between, across, terminal("b", 800, 0)], ["a", "b"]);
    expect(grouping.blocked).toBeNull();
    expect(ids(grouping.members)).toEqual(["a", "between", "b"]);
  });

  it("leaves a Fleet and a quick note out, as before: a Fleet is wired to its group, a note kept beside its host", () => {
    const a = terminal("a", 0, 0);
    const base = node("note", "n", 740, 0);
    const quick = { ...base, customData: withNoteLink(base.customData, linkFor("a", base, a)) } as ExcalidrawElement;
    const grouping = groupingOf([a, quick, terminal("b", 1100, 0), node("fleet", "chef", 4000, 0)], ["a", "b", "n", "chef"]);
    expect(grouping.blocked).toBeNull();
    expect(ids(grouping.members)).toEqual(["a", "b"]);
  });

  it("refuses an item already in a frame, a group's or one drawn by hand, and still a node in the way", () => {
    const plain = drawn("plain", "frame", 0, 900, 400, 300);
    expect(groupingOf([terminal("a", 0, 0), terminal("b", 800, 0), plain, text("t", 20, 950, { frameId: "plain" })], ["a", "b", "t"]).blocked).toBe("alreadyGrouped");
    expect(groupingOf([terminal("a", 0, 0), terminal("mid", 400, 0), terminal("b", 800, 0)], ["a", "b"]).blocked).toBe("inTheWay");
  });

  it("groups a terminal with a text, a board with a text; leaves drawings alone to Excalidraw's own grouping (Ctrl+G)", () => {
    const elements = [terminal("a", 0, 0), node("kanban", "k", 2000, 0), text("t", 0, 600), drawn("r", "rectangle", 300, 600, 100, 100)];
    expect(canGroup(groupingOf(elements, ["a", "t"]))).toBe(true);
    expect(canGroup(groupingOf(elements, ["k", "t"]))).toBe(true);
    expect(canGroup(groupingOf(elements, ["t", "r"]))).toBe(false);
    expect(canGroup(groupingOf(elements, ["a"]))).toBe(false);
  });

  it("shows a drawing a fold hid again once its group is no longer folded, however it was unfolded or removed", () => {
    const hidden = { ...text("t", 0, 0, { frameId: "gone" }), opacity: 0, locked: true, customData: { foldedAway: { opacity: 80, locked: false } } } as ExcalidrawElement;
    const elements = [hidden];
    const shown = withFoldedDrawingsShown(elements);
    expect([shown[0].opacity, shown[0].locked, shown[0].customData?.foldedAway]).toEqual([80, false, undefined]);
    expect(withFoldedDrawingsShown(shown)).toBe(shown);
  });

  it("hides its drawings when it folds and shows them again as they were when it unfolds, is ungrouped or closes", () => {
    scene = [terminal("a", 0, 0), terminal("b", 800, 0), text("note", 0, 600, { opacity: 60 }), drawn("pinned", "rectangle", 300, 600, 100, 100, { locked: true })];
    const id = groupSelection(["a", "b", "note", "pinned"], "keyboard")!;
    const kept = (e: ExcalidrawElement) => ({ opacity: e.opacity, locked: e.locked });
    setGroupFolded(id, true);
    for (const member of ["note", "pinned"]) expect(kept(get(scene, member)), member).toEqual({ opacity: 0, locked: true });
    setGroupFolded(id, false);
    expect(kept(get(scene, "note"))).toEqual({ opacity: 60, locked: false });
    expect(kept(get(scene, "pinned"))).toEqual({ opacity: 100, locked: true });
    expect(get(scene, "note").customData?.foldedAway).toBeUndefined();
    setGroupFolded(id, true);
    ungroup(id);
    expect([kept(get(scene, "note")), get(scene, "note").frameId]).toEqual([{ opacity: 60, locked: false }, null]);
  });

  it("leaves its texts, drawings and files on the canvas when it closes, in no frame, as it leaves its outputs; a sub-agent's card goes with its agent", () => {
    const card = { ...createNodeElement("subagent", { x: 0, y: 0 }), id: "card", x: 1000, y: 300 } as ExcalidrawElement;
    const file = { ...createNodeElement("file", { x: 0, y: 0 }), id: "file", x: 1200, y: 600 } as ExcalidrawElement;
    scene = [terminal("a", 0, 0), terminal("b", 800, 0), text("note", 0, 600), card, file, ...agentDrawing(0, 700)];
    const id = groupSelection(["a", "b", "note", "box1", "card", "file"], "keyboard")!;
    expect(get(scene, "card").frameId).toBe(id);
    setGroupFolded(id, true);
    closeGroup(id);
    for (const member of ["a", "b", "card", id]) expect(get(scene, member).isDeleted, member).toBe(true);
    expect([get(scene, "file").isDeleted, get(scene, "file").frameId]).toEqual([false, null]);
    for (const member of ["note", "box1", "box1-label", "box2"]) {
      const e = get(scene, member);
      expect([e.isDeleted, e.frameId, e.opacity], member).toEqual([false, null, 100]);
    }
  });

  it("lays its items out with its agents when it is arranged, an agent's drawing whole, its label in its shape", () => {
    scene = [terminal("a", 0, 0), terminal("b", 800, 0), text("note", 3000, 0), ...agentDrawing(0, 3000)];
    const id = groupSelection(["a", "b", "note", "box2"], "keyboard")!;
    const before = scene;
    const result = arrangedElements({ elements: before, parentOf: () => null, isMinimized: () => false, attachedTo: anchorsOf(before), only: [id], layout: "row", clearTreeMarks: true });
    expect(result).not.toBeNull();
    const after = result!.elements;
    const offset = (elements: readonly ExcalidrawElement[], from: string, to: string) => ({ x: get(elements, to).x - get(elements, from).x, y: get(elements, to).y - get(elements, from).y });
    for (const other of ["box1-label", "box2"]) expect(offset(after, "box1", other), other).toEqual(offset(before, "box1", other));
    const frame = get(after, id);
    const pieces = ["a", "b", "note", "box1"].map((member) => (member === "box1" ? { ...boxOf(get(after, "box1")), width: get(after, "box2").x + 120 - get(after, "box1").x } : boxOf(get(after, member))));
    pieces.forEach((p, i) => {
      expect(p.x >= frame.x && p.y >= frame.y && p.x + p.width <= frame.x + frame.width && p.y + p.height <= frame.y + frame.height, String(i)).toBe(true);
      pieces.slice(i + 1).forEach((q) => expect(overlap(p, q)).toBe(0));
    });
  });
});
