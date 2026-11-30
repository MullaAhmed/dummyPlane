import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState } from "@excalidraw/excalidraw/types";
import { canvasStore } from "@/canvas/canvasStore";
import type { Rect } from "@/canvas/groups";
import { nestPlaces, withNestsFollowed, withNestsKept } from "./nests";

type Gesture = Pick<AppState, "selectedElementsAreBeingDragged" | "isResizing" | "isRotating">;
const busy = (appState: Gesture) => appState.selectedElementsAreBeingDragged || appState.isResizing || appState.isRotating;

/**
 * Watches the scene on screen, from its onChange, and keeps its nests (`withNestsFollowed`, then `withNestsKept`):
 * decided between gestures (a drag ends, then its groups follow), applied a frame later outside the undo history, as
 * the note watch does: an undo of a nest's move takes the nest back, and its groups follow again.
 */
export function createNestWatch() {
  let seen = new Map<string, Rect>();
  let frame: number | null = null;
  let lastVersion = -1;
  const kept = <T extends ExcalidrawElement>(elements: readonly T[]) => withNestsKept(withNestsFollowed(elements, seen));

  const apply = () => {
    frame = null;
    const api = canvasStore.getState().api;
    if (!api || busy(api.getAppState())) return;
    const current = api.getSceneElementsIncludingDeleted();
    const next = kept(current);
    seen = nestPlaces(next);
    if (next !== current) api.updateScene({ elements: [...next], captureUpdate: CaptureUpdateAction.NEVER });
  };

  return (elements: readonly ExcalidrawElement[], appState: Gesture, version: number) => {
    if (busy(appState)) {
      lastVersion = -1;
      return;
    }
    if (version === lastVersion) return;
    lastVersion = version;
    if (kept(elements) === elements) {
      seen = nestPlaces(elements);
      return;
    }
    frame ??= requestAnimationFrame(apply);
  };
}

