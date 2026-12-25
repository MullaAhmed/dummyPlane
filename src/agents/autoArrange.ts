import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState } from "@excalidraw/excalidraw/types";
import { autoArrangeStore } from "@/app/autoArrangeSetting";
import { nodeKindOf } from "@/canvas/nodeElement";
import { sameInputs, sceneStamp, type SceneStamp } from "@/canvas/sceneChanges";
import { nodesStore, type NodeRecord } from "@/store/nodes";

/** How long the canvas stays still before it is tidied: a launch places its node and starts it first. */
export const AUTO_ARRANGE_DELAY_MS = 350;

/** What the user is in the middle of: nothing moves under the pointer. */
type Gesture = Pick<AppState, "selectedElementsAreBeingDragged" | "isResizing" | "isRotating" | "newElement" | "editingFrame">;

const busy = (appState: Gesture) =>
  appState.selectedElementsAreBeingDragged || appState.isResizing || appState.isRotating || appState.newElement !== null || appState.editingFrame !== null;

/**
 * What Auto-arrange answers to: which nodes (quick notes aside) stand on the canvas, and which of
 * them are minimized. A move, a resize or a drawing changes nothing here, so
 * the user can still place things by hand between two openings.
 */
export function layoutSignature(elements: readonly ExcalidrawElement[], isMinimized: (nodeId: string) => boolean): string {
  return elements
    // A quick note opened or closed leaves the canvas as it is: it only joins its terminal.
    .filter((e) => !e.isDeleted && nodeKindOf(e) !== null && nodeKindOf(e) !== "note")
    .map((e) => `${e.id}${isMinimized(e.id) ? ":m" : ""}`)
    .sort()
    .join(",");
}

/**
 * Watches one workspace's canvas, from its onChange: when Auto-arrange is on
 * and a node opened or closed, or a terminal was minimized or expanded, the
 * canvas is arranged AUTO_ARRANGE_DELAY_MS after the last such change (a
 * second one restarts the wait), never during a drag, a resize or a drawing. The first look at a canvas only takes
 * note: opening a workspace moves nothing. The canvas's own moves (the
 * arrangement itself) change no signature, so they do not call it again. The
 * signature is worked out again only when the scene or the nodes (where a
 * terminal keeps `minimized`, which isMinimized reads) changed: a pan's frames
 * hand both again. `version` is the scene's (Canvas has it), summed here when not given.
 */
export function createAutoArrangeWatch(options: {
  isMinimized: (nodeId: string) => boolean;
  arrange: () => void;
  enabled?: () => boolean;
  schedule?: (run: () => void, ms: number) => () => void;
}) {
  const enabled = options.enabled ?? (() => autoArrangeStore.getState().enabled);
  const schedule =
    options.schedule ??
    ((run: () => void, ms: number) => {
      const timer = setTimeout(run, ms);
      return () => clearTimeout(timer);
    });
  let seen: string | null = null;
  let pending = false;
  let gesture: Gesture | null = null;
  let cancel: (() => void) | null = null;
  let last: (SceneStamp & { nodes: Record<string, NodeRecord> }) | null = null;

  const fire = () => {
    cancel = null;
    if (!pending) return;
    // Still in a gesture: try again once it may be over.
    if (gesture && busy(gesture)) {
      cancel = schedule(fire, AUTO_ARRANGE_DELAY_MS);
      return;
    }
    pending = false;
    if (enabled()) options.arrange();
  };

  const watch = (elements: readonly ExcalidrawElement[], appState: Gesture, version?: number) => {
    gesture = appState;
    const inputs = { ...sceneStamp(elements, version), nodes: nodesStore.getState().nodes };
    // The signature of the same scene and nodes, the one `seen` holds.
    if (sameInputs(last, inputs)) return;
    last = inputs;
    const signature = layoutSignature(elements, options.isMinimized);
    // onChange also fires as the pointer moves: only a new signature starts the wait, a gesture only holds it.
    if (seen === null || signature === seen) {
      seen ??= signature;
      return;
    }
    seen = signature;
    if (!enabled()) return;
    pending = true;
    cancel?.();
    cancel = schedule(fire, AUTO_ARRANGE_DELAY_MS);
  };
  watch.dispose = () => {
    cancel?.();
    cancel = null;
    pending = false;
    // Used again (a canvas kept under another tab comes back), its first look only takes note, as on a canvas just opened.
    seen = null;
    last = null;
  };
  return watch;
}
