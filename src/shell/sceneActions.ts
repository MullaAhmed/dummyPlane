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
 * Runs a scene action on the canvas on screen, at once. From a code, notes or settings tab (the Settings tab's Canvas
 * section holds these actions), the last canvas shown is brought back first, and the action runs once it is drawn.
 */
function run(action: (api: ExcalidrawImperativeAPI) => Promise<boolean>, failure: "exportFailed" | "importFailed") {
  const act = (api: ExcalidrawImperativeAPI) => action(api).catch((error: unknown) => toastError(messages(shellMessages).scene[failure], { error }));
  const api = canvasStore.getState().api;
  if (api) void act(api);
  else void canvasOnScreen().then((shown) => shown && act(shown));
}

/** The file name of the scene on screen: its workspace's. */
function sceneName(): string {
  const { workspaces, activeId } = workspacesStore.getState();
  return workspaces.find((w) => w.id === activeId)?.name ?? "scene";
}

/** "Export the scene…" of the settings menu and the palette. */
export const exportCurrentScene = () => run((api) => exportScene(api, sceneName()), "exportFailed");

/** "Import a scene…". */
export const importIntoScene = () => run(importScene, "importFailed");

/** "Export as PNG…", in the app's theme. */
export const exportCurrentPng = () => run((api) => exportPng(api, sceneName(), currentPalette()), "exportFailed");
