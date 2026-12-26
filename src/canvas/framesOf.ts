import { isOnScreen } from "@/store/screen";
import { canvasStore } from "./canvasStore";
import { framesFromScene, type SceneFrame } from "./groups";
import { cachedElements } from "./sceneCache";

/** The frames of canvas `workspaceId`, on screen or stored; none for one never read. Without Excalidraw, which `@/agents/sceneAccess` loads. */
export const framesOf = (workspaceId: string): readonly SceneFrame[] =>
  isOnScreen(workspaceId) ? canvasStore.getState().frames : framesFromScene(cachedElements(workspaceId) ?? []);
