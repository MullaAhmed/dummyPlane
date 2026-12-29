import { releaseToCanvas } from "@/canvas/canvasFocus";
import { canvasStore } from "@/canvas/canvasStore";
import { clientOf } from "@/agents/placement";
import { arrangeWorkspace } from "@/agents/arrangeCanvas";
import { ungroup } from "@/agents/groups";
import { canGroup, groupingOf, groupSelection, ungroupingOf } from "@/agents/selectionGroup";
import type { Point } from "@/agents/terminals";
import { CANVAS_KEYS, copyCanvasSelection, openNativeMenuAt, pasteOnCanvasAt, pressCanvasKey, startTextAt, ungroupDrawings } from "@/radial/bridges";
import { exportCurrentPng, exportCurrentScene, importIntoScene } from "@/shell/sceneActions";
import { inputOf, type Command, type CommandContext } from "../command";
import { askArrangeLayout } from "./arrangeMenu";
import { command, derived, sectionNamed } from "./define";
import { catalog } from "./messages";
import { inProject } from "./navigation";

const drawing = sectionNamed((s) => s.drawing);
const scene = sectionNamed((s) => s.scene);

type Tool = "selection" | "hand" | "rectangle" | "ellipse" | "diamond" | "line" | "arrow" | "frame" | "text" | "freedraw" | "eraser" | "image";

/** The tools of the rail and the shapes menu, with the one-letter key Excalidraw gives them. */
const TOOLS: readonly { type: Tool; keys?: string }[] = [
  { type: "selection", keys: "V" },
  { type: "hand", keys: "H" },
  { type: "rectangle", keys: "R" },
  { type: "ellipse", keys: "O" },
  { type: "diamond", keys: "D" },
  { type: "line", keys: "L" },
  { type: "arrow", keys: "A" },
  { type: "frame", keys: "F" },
  { type: "text", keys: "T" },
  { type: "freedraw", keys: "P" },
  { type: "eraser", keys: "E" },
  { type: "image" },
];

/** A drawing tool, then the keyboard to the canvas. */
function pickTool(type: Tool) {
  canvasStore.getState().api?.setActiveTool({ type });
  releaseToCanvas();
}

/**
 * Undo / Redo: Excalidraw's own keys, sent to its container (its API has
 * no undo). The keyboard goes back to the canvas after: Excalidraw computes the
 * undo from the state of the moment, which would overwrite a release still pending.
 */
function pressUndoKey(key: "z" | "y") {
  const container = document.querySelector<HTMLElement>(".excalidraw-container");
  container?.dispatchEvent(new KeyboardEvent("keydown", { key, code: key === "z" ? "KeyZ" : "KeyY", ctrlKey: true, bubbles: true, cancelable: true }));
  releaseToCanvas();
}

/** The ids Excalidraw has selected. */
function selectedIds(): string[] {
  const selection = canvasStore.getState().api?.getAppState().selectedElementIds ?? {};
  return Object.keys(selection).filter((id) => selection[id]);
}

/** Some selected element is locked: Excalidraw's lock then unlocks the whole selection, a mixed one included. */
export function selectionLocked(): boolean {
  const ids = new Set(selectedIds());
  const selected = canvasStore.getState().api?.getSceneElements().filter((e) => ids.has(e.id)) ?? [];
  return selected.some((e) => e.locked);
}

const withSelection = (ctx: CommandContext) => inProject(ctx) && selectedIds().length > 0;

/** The elements to act on: the ring's (Excalidraw has not committed its press yet), else Excalidraw's own. */
export const selectionOf = (ctx: CommandContext): readonly string[] => ctx.selectionIds ?? selectedIds();
const groupingFor = (ctx: CommandContext) => groupingOf(canvasStore.getState().api?.getSceneElements() ?? [], selectionOf(ctx));
function ungroupingFor(ctx: CommandContext) {
  const api = canvasStore.getState().api;
  return ungroupingOf(api?.getSceneElements() ?? [], selectionOf(ctx), api?.getAppState().editingGroupId ?? null);
}

/** The window point of the radial menu's click, else the middle of the canvas. */
function pointOf(ctx: CommandContext): Point {
  const { view } = canvasStore.getState();
  return ctx.at ? clientOf(ctx.at, view) : { x: view.offsetLeft + view.width / 2, y: view.offsetTop + view.height / 2 };
}

export const DRAWING: readonly Command[] = [
  ...TOOLS.map(
    ({ type, keys }): Command =>
      derived(
        {
          id: `tool.${type}`,
          section: drawing,
          keys,
          available: inProject,
          run: (ctx) => (type === "text" && ctx.at ? startTextAt(pointOf(ctx)) : pickTool(type)),
        },
        () => catalog().tools[type],
        () => [...catalog().toolKeywords, catalog().tools[type]],
      ),
  ),
  command("edit.undo", { section: drawing, keys: "Ctrl+Z", available: inProject, run: () => pressUndoKey("z") }),
  command("edit.redo", { section: drawing, keys: "Ctrl+Y", available: inProject, run: () => pressUndoKey("y") }),
  command("drawing.copy", { section: drawing, keys: "Ctrl+C", available: withSelection, run: () => copyCanvasSelection() }),
  command("drawing.paste", { section: drawing, keys: "Ctrl+V", available: inProject, run: (ctx) => pasteOnCanvasAt(pointOf(ctx)) }),
  command("drawing.duplicate", { section: drawing, keys: "Ctrl+D", available: withSelection, run: () => pressCanvasKey(CANVAS_KEYS.duplicate) }),
  // Offered with two members selected, one a node (two terminals, a terminal and a text…; drawings alone are
  // Excalidraw's, Ctrl+G); greyed, with its reason, when they cannot be grouped (see `groupingOf`).
  command("selection.group", {
    section: drawing,
    available: (ctx) => inProject(ctx) && canGroup(groupingFor(ctx)),
    disabled: (ctx) => {
      const { blocked } = groupingFor(ctx);
      return blocked ? catalog().reasons[blocked] : null;
    },
    run: (ctx) => {
      groupSelection(selectionOf(ctx), inputOf(ctx));
    },
  }),
  // A dummyPlane group's frame or members, or Excalidraw's groups of drawings (see `ungroupingOf`). Unavailable
  // otherwise, and its key goes on to Excalidraw, whose own Ctrl+Shift+G then ungroups what it has.
  command("selection.ungroup", {
    section: drawing,
    shortcut: "Ctrl+Shift+G",
    available: (ctx) => inProject(ctx) && ungroupingFor(ctx) !== null,
    disabled: (ctx) => {
      const blocked = ungroupingFor(ctx)?.blocked;
      return blocked ? catalog().reasons[blocked] : null;
    },
    run: (ctx) => {
      const ungrouping = ungroupingFor(ctx);
      if (ungrouping?.kind === "shapes") ungroupDrawings(ungrouping.groupIds);
      else if (ungrouping?.groupId && !ungrouping.blocked) ungroup(ungrouping.groupId);
    },
  }),
  command("drawing.front", { section: drawing, keys: "Ctrl+Shift+]", available: withSelection, run: () => pressCanvasKey(CANVAS_KEYS.front) }),
  command("drawing.back", { section: drawing, keys: "Ctrl+Shift+[", available: withSelection, run: () => pressCanvasKey(CANVAS_KEYS.back) }),
  command("drawing.lock", {
    label: () => (selectionLocked() ? catalog().unlock : catalog().lock),
    section: drawing,
    keys: "Ctrl+Shift+L",
    available: withSelection,
    run: () => pressCanvasKey(CANVAS_KEYS.lock),
  }),
  // Agents in the selection go through the closing guard.
  command("drawing.delete", { section: drawing, keys: "Delete", available: withSelection, run: () => pressCanvasKey(CANVAS_KEYS.delete) }),
  // The radial menu's only: Excalidraw's full menu at its point.
  command("drawing.more", { section: drawing, available: (ctx) => withSelection(ctx) && ctx.at !== undefined, run: (ctx) => openNativeMenuAt(pointOf(ctx)) }),
];

export const SCENE: readonly Command[] = [
  command("scene.export", { section: scene, icon: "exportFile", available: inProject, run: () => exportCurrentScene() }),
  command("scene.import", { section: scene, icon: "importFile", available: inProject, run: () => importIntoScene() }),
  command("scene.png", { section: scene, icon: "exportImage", available: inProject, run: () => exportCurrentPng() }),
  // The selection when it holds several elements, never the whole canvas then (one group: tidied inside); nothing or a single
  // element selected, the whole canvas. One undo takes it back.
  command("scene.arrange", {
    section: scene,
    available: inProject,
    run: (ctx) => {
      if (ctx.workspaceId) arrangeWorkspace(ctx.workspaceId, { only: selectionOf(ctx), undoable: true });
    },
  }),
  // The same, in a layout picked from a list at the ring's point (the canvas's middle from the palette): the selection when it
  // holds several elements or lies in one group, else the canvas; picked for the whole canvas, it is the Arrange layout setting too (src/agents/arrangeAs.ts).
  command("scene.arrangeAs", {
    section: scene,
    available: inProject,
    run: (ctx) => askArrangeLayout(ctx, { kind: "scene", only: selectionOf(ctx) }),
  }),
  // Everything on the canvas, whatever is selected; one undo.
  command("scene.arrangeCanvas", {
    section: scene,
    available: inProject,
    run: (ctx) => {
      if (ctx.workspaceId) arrangeWorkspace(ctx.workspaceId, { scope: "canvas", undoable: true });
    },
  }),
  // The selection alone, never the whole canvas (one group selected: tidied inside); greyed, with its reason, with nothing selected. One undo.
  command("scene.arrangeSelection", {
    section: scene,
    available: inProject,
    disabled: (ctx) => (selectionOf(ctx).length > 0 ? null : catalog().reasons.noSelection),
    run: (ctx) => {
      const only = selectionOf(ctx);
      if (ctx.workspaceId && only.length > 0) arrangeWorkspace(ctx.workspaceId, { only, scope: "selection", undoable: true });
    },
  }),
  // The same as a tree, whatever the "Arrange layout" setting: who opened whom, downward (src/agents/arrangeTree.ts). One undo.
  command("scene.arrangeSelectionTree", {
    section: scene,
    available: inProject,
    disabled: (ctx) => (selectionOf(ctx).length > 0 ? null : catalog().reasons.noSelection),
    run: (ctx) => {
      const only = selectionOf(ctx);
      if (ctx.workspaceId && only.length > 0) arrangeWorkspace(ctx.workspaceId, { only, scope: "selection", layout: "tree", undoable: true });
    },
  }),
];
