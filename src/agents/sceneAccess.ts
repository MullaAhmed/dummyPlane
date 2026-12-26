import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { canvasStore } from "@/canvas/canvasStore";
import { keptActive } from "@/canvas/keptActive";
import { cachedElements, editStoredScene } from "@/canvas/sceneCache";
import { isOnScreen } from "@/store/screen";

/** A workspace's scene, on screen or stored: a mission must not depend on which. */
export interface SceneAccess {
  /** On screen: the view can move, and a terminal starts when shown. */
  shown: boolean;
  /** Deleted elements included. */
  elements: () => readonly ExcalidrawElement[];
  /** `undoable` false: no step of its own in the undo history of the person at the PC, who did not do it. */
  write: (elements: readonly ExcalidrawElement[], how?: { undoable?: boolean }) => void;
}

/** The canvas of `workspaceId` while it is the one on screen: asked each time, so that an access kept (an Undo's) holds no canvas that left. */
const apiOf = (workspaceId: string) => (isOnScreen(workspaceId) ? canvasStore.getState().api : null);

/** Null when the workspace's scene was never read. */
export function sceneAccess(workspaceId: string): SceneAccess | null {
  const { api } = canvasStore.getState();
  if (api && isOnScreen(workspaceId)) {
    return {
      shown: true,
      elements: () => apiOf(workspaceId)?.getSceneElementsIncludingDeleted() ?? cachedElements(workspaceId) ?? [],
      write: (elements, { undoable = true } = {}) => {
        const now = apiOf(workspaceId);
        if (now) now.updateScene({ elements, ...keptActive(now.getAppState?.(), elements), captureUpdate: undoable ? CaptureUpdateAction.IMMEDIATELY : CaptureUpdateAction.NEVER });
        else editStoredScene(workspaceId, elements);
      },
    };
  }
  if (!cachedElements(workspaceId)) return null;
  return {
    shown: false,
    elements: () => cachedElements(workspaceId) ?? [],
    write: (elements) => editStoredScene(workspaceId, elements),
  };
}
