import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { isCanvas, workspacesStore } from "@/store/workspaces";
import { canvasStore } from "./canvasStore";

/**
 * The canvas to act on, once its scene is on screen: the one shown; from a code, notes or settings tab, the last canvas
 * shown, brought back first (Code Studio's Insert, the Settings tab's scene files). Null when the project has no canvas,
 * or when its scene is not drawn within `timeoutMs`.
 */
export function canvasOnScreen(timeoutMs = 5000): Promise<ExcalidrawImperativeAPI | null> {
  const workspaces = workspacesStore.getState();
  const active = workspaces.workspaces.find((w) => w.id === workspaces.activeId);
  if (active && !isCanvas(active)) {
    const target = workspaces.lastCanvasId ?? workspaces.workspaces.find(isCanvas)?.id;
    if (!target) return Promise.resolve(null);
    workspaces.select(target);
  }
  const now = canvasStore.getState().api;
  if (now) return Promise.resolve(now);
  return new Promise((resolve) => {
    const done = (api: ExcalidrawImperativeAPI | null) => {
      unsubscribe();
      clearTimeout(timer);
      resolve(api);
    };
    const unsubscribe = canvasStore.subscribe((s) => s.api && done(s.api));
    const timer = setTimeout(() => done(null), timeoutMs);
  });
}
