import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { screenLastCanvasId, screenTab, screenTabId, screenWorkspaces } from "@/store/screen";
import { isCanvas, workspacesStore } from "@/store/workspaces";
import { canvasStore } from "./canvasStore";

/**
 * The canvas to act on, once its scene is on screen: the one shown; from a code, notes or settings tab, the last canvas
 * shown, brought back first (Code Studio's Insert, the palette's scene files). `workspaceId` names the canvas instead
 * (a canvas tab's menu): shown first when it is not, and acted on once its own scene is drawn, never the one it
 * replaces. Null when the project has no canvas, or when its scene is not drawn within `timeoutMs`.
 */
export function canvasOnScreen(timeoutMs = 5000, workspaceId?: string): Promise<ExcalidrawImperativeAPI | null> {
  const active = screenTab();
  const activeId = screenTabId();
  let target = workspaceId;
  if (target === undefined && active && !isCanvas(active)) {
    target = screenLastCanvasId() ?? screenWorkspaces().find(isCanvas)?.id;
    if (!target) return Promise.resolve(null);
  }
  // A canvas tab replacing another: the one going keeps the store's api until it unmounts, and is not the one asked for.
  const before = target !== undefined && target !== activeId ? canvasStore.getState().api : null;
  if (target !== undefined && target !== activeId) workspacesStore.getState().select(target);
  const now = canvasStore.getState().api;
  if (now && now !== before) return Promise.resolve(now);
  return new Promise((resolve) => {
    const done = (api: ExcalidrawImperativeAPI | null) => {
      unsubscribe();
      clearTimeout(timer);
      resolve(api);
    };
    const unsubscribe = canvasStore.subscribe((s) => s.api && s.api !== before && done(s.api));
    const timer = setTimeout(() => done(null), timeoutMs);
  });
}
