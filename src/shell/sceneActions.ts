import { toastError } from "@/lib/errorToast";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { currentPalette } from "@/app/theme";
import { messages } from "@/i18n";
import { canvasOnScreen } from "@/canvas/canvasOnScreen";
import { canvasStore } from "@/canvas/canvasStore";
import { workspacesStore } from "@/store/workspaces";
import { shellMessages } from "./messages";
import { exportPng, exportScene, importScene } from "./sceneFiles";

/**
 * Runs a scene action on the canvas on screen, at once. From a code, notes or settings tab (the palette offers these
 * actions everywhere), the last canvas shown is brought back first, and the action runs once it is drawn. `workspaceId`
 * (a canvas tab's menu) names the canvas: that tab is shown first when it is not, and the action runs on its scene.
 */
function run(action: (api: ExcalidrawImperativeAPI) => Promise<boolean>, failure: "exportFailed" | "importFailed", workspaceId?: string) {
  const act = (api: ExcalidrawImperativeAPI) => action(api).catch((error: unknown) => toastError(messages(shellMessages).scene[failure], { error }));
  const api = canvasStore.getState().api;
  const here = workspaceId === undefined || workspaceId === workspacesStore.getState().activeId;
  if (api && here) void act(api);
  else void canvasOnScreen(undefined, workspaceId).then((shown) => shown && act(shown));
}

/** The file name of the scene on screen: its workspace's. */
function sceneName(): string {
  const { workspaces, activeId } = workspacesStore.getState();
  return workspaces.find((w) => w.id === activeId)?.name ?? "scene";
}

/** "Export the scene…" of the palette, and of a canvas tab's menu for that tab (`workspaceId`). */
export const exportCurrentScene = (workspaceId?: string) => run((api) => exportScene(api, sceneName()), "exportFailed", workspaceId);

/** "Import a scene…". */
export const importIntoScene = (workspaceId?: string) => run(importScene, "importFailed", workspaceId);

/** "Export as PNG…", in the app's theme. */
export const exportCurrentPng = (workspaceId?: string) => run((api) => exportPng(api, sceneName(), currentPalette()), "exportFailed", workspaceId);
