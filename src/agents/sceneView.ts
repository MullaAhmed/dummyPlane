import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { canvasStore, type CanvasView } from "@/canvas/canvasStore";
import type { Rect } from "@/canvas/groups";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";

/** The scene box a canvas shows; null before it is measured. */
export function viewBox({ scrollX, scrollY, width, height, zoom }: Pick<CanvasView, "scrollX" | "scrollY" | "width" | "height" | "zoom">): Rect | null {
  if (!(width > 0) || !(height > 0) || !(zoom > 0)) return null;
  return { x: -scrollX, y: -scrollY, width: width / zoom, height: height / zoom };
}

/**
 * The scene box the user is looking at in the canvas `elements` are the scene of; null when that canvas is not the one
 * on screen. Read from the scene itself, its nodes' records naming their workspace, rather than handed down by every
 * write that grows a group (./groupRoom.ts): they reach the room-making through many layers, and one that forgot to
 * say would push what the user is looking at.
 */
export function viewOfScene(elements: readonly ExcalidrawElement[]): Rect | null {
  const { api, view } = canvasStore.getState();
  if (!api) return null;
  const { nodes } = nodesStore.getState();
  const node = elements.find((e) => !e.isDeleted && nodes[e.id] !== undefined);
  return node && nodes[node.id].workspaceId === workspacesStore.getState().activeId ? viewBox(view) : null;
}
