import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState } from "@excalidraw/excalidraw/types";
import { canvasStore } from "@/canvas/canvasStore";
import { groupInfoOf } from "@/canvas/groups";
import { nodeKindOf } from "@/canvas/nodeElement";
import { anchorsOf, strandedItems, withKeptOutMarked } from "./attachments";
import { placeBeside } from "./placeBeside";

type Gesture = Pick<AppState, "selectedElementsAreBeingDragged" | "isResizing" | "isRotating">;
const busy = (appState: Gesture) => appState.selectedElementsAreBeingDragged || appState.isResizing || appState.isRotating;

/**
 * `after`, a change of `before` the user made with a drag, with what it says about the outputs and boards of the agents in
 * a group (src/agents/attachments.ts `isGroupItem`):
 * - one taken out of its agent's frame is marked kept out, so no regrouping pulls it back (`withKeptOutMarked`);
 * - an agent that came into a group frame (dropped in it) brings in what it showed and opened before, which stood in no
 *   frame, each beside it in the group, the frame grown to hold it (./placeBeside.ts), as when the agent joins by a link.
 * `after` itself when nothing changed.
 */
export function withGroupItemsKept(before: readonly ExcalidrawElement[], after: readonly ExcalidrawElement[]): readonly ExcalidrawElement[] {
  const marked = withKeptOutMarked(before, after);
  const was = new Map(before.filter((e) => !e.isDeleted).map((e) => [e.id, e]));
  const frames = new Set(marked.filter((e) => !e.isDeleted && groupInfoOf(e) !== null).map((e) => e.id));
  const arrived = new Set(
    marked.filter((e) => !e.isDeleted && nodeKindOf(e) === "terminal" && e.frameId !== null && frames.has(e.frameId) && was.has(e.id) && was.get(e.id)!.frameId !== e.frameId).map((e) => e.id),
  );
  const stranded = arrived.size > 0 ? strandedItems(marked, arrived) : [];
  if (stranded.length === 0) return marked;
  const anchorOf = anchorsOf(marked);
  let next = marked;
  for (const item of stranded) {
    next = placeBeside(
      next.filter((e) => e.id !== item.id),
      item,
      anchorOf(item)!.anchor,
    );
  }
  return next;
}

/**
 * Watches the scene on screen, from its onChange, and keeps what a drag says about the outputs and boards in groups
 * (`withGroupItemsKept`): decided between gestures (a drag ends), applied a frame later outside the undo history, as the
 * nest and note watches do: an undo of the drag takes the item back into its frame, and the next change settles it again.
 */
export function createGroupItemsWatch() {
  let previous: readonly ExcalidrawElement[] | null = null;
  let since: readonly ExcalidrawElement[] | null = null;
  let frame: number | null = null;
  let lastVersion = -1;

  const apply = () => {
    frame = null;
    const api = canvasStore.getState().api;
    const before = since;
    since = null;
    if (!api || !before || busy(api.getAppState())) return;
    const current = api.getSceneElementsIncludingDeleted();
    const next = withGroupItemsKept(before, current);
    previous = next;
    if (next !== current) api.updateScene({ elements: [...next], captureUpdate: CaptureUpdateAction.NEVER });
  };

  return (elements: readonly ExcalidrawElement[], appState: Gesture, version: number) => {
    if (busy(appState)) {
      lastVersion = -1;
      return;
    }
    if (version === lastVersion) return;
    lastVersion = version;
    const before = previous;
    previous = elements;
    if (!before || withGroupItemsKept(before, elements) === elements) return;
    since ??= before;
    frame ??= requestAnimationFrame(apply);
  };
}
