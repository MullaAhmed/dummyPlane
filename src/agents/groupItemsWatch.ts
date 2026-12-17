import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState } from "@excalidraw/excalidraw/types";
import { canvasStore } from "@/canvas/canvasStore";
import { groupInfoOf, type Rect } from "@/canvas/groups";
import { nodeKindOf } from "@/canvas/nodeElement";
import { isManagerNode, nodesStore } from "@/store/nodes";
import { anchorsOf, strandedItems, withKeptOutMarked } from "./attachments";
import { droppedInto, standingInside, withJoined } from "./groupGather";
import { withGroupsFitted } from "./groupFit";
import { withFramesHolding, withGroupsApart } from "./groupRoom";
import { placeBeside } from "./placeBeside";
import { viewBox } from "./sceneView";

/** Who spawned a terminal, as its node keeps it. */
function spawnerOf(nodeId: string): string | null {
  const record = nodesStore.getState().nodes[nodeId];
  return record?.kind === "terminal" ? (record.payload.spawnedBy ?? null) : null;
}

type Gesture = Pick<AppState, "selectedElementsAreBeingDragged" | "isResizing" | "isRotating"> & Partial<Pick<AppState, "scrollX" | "scrollY" | "width" | "height" | "zoom">>;
const busy = (appState: Gesture) => appState.selectedElementsAreBeingDragged || appState.isResizing || appState.isRotating;

/** The scene box the canvas shows; null before it is measured. */
function viewOf({ scrollX, scrollY, width, height, zoom }: Gesture): Rect | null {
  if (scrollX === undefined || scrollY === undefined || !width || !height || !zoom) return null;
  return viewBox({ scrollX, scrollY, width, height, zoom: zoom.value });
}

/**
 * `after`, a change of `before` the user made with a drag, with what it says about the outputs and boards of the agents in
 * a group (src/agents/attachments.ts `isGroupItem`), and about the groups' members:
 * - a node let go with its middle inside a group's frame, in no frame, joins that group (`droppedInto`): Excalidraw
 *   decides by the pointer, and left a terminal dropped by its header above the frame's top line under the label as
 *   no member;
 * - a sub-agent or spawner of one of a group's agents, or an output or a board of theirs, that stands in no frame with its
 *   middle inside the group's frame joins it (`standingInside`): in the group to the eye, nothing moves it out of the way;
 * - one taken out of its agent's frame is marked kept out, so no regrouping pulls it back (`withKeptOutMarked`);
 * - an agent that came into a group frame (dropped in it) brings in what it showed and opened before, which stood in no
 *   frame, each beside it in the group, the frame grown to hold it (./placeBeside.ts), as when the agent joins by a link;
 * - a group's frame grows to hold a member that crosses one of its edges (dragged there, grown, placed above or left
 *   of it), what it then covers moved out of its way (./groupRoom.ts `withFramesHolding`): its label stands above its top
 *   edge, over a member that crosses it, and the frame clips its children;
 * - a group a member left (closed, dragged out, moved to another group) is laid out again where it stands, its frame
 *   fitted to what remains, and an undo that brings the member back brings the group back as it stood (./groupFit.ts);
 * - two groups never stand on each other (./groupRoom.ts `withGroupsApart`): a group dragged onto another, a frame resized
 *   over one, a canvas opened with two on each other; the one out of `view` (the scene box the canvas shows) moves out
 *   of the other's way, whole, else the one the drag did not move.
 * `after` itself when nothing changed.
 */
export function withGroupItemsKept(before: readonly ExcalidrawElement[], after: readonly ExcalidrawElement[], view: Rect | null = null): readonly ExcalidrawElement[] {
  const kept = withKeptOutMarked(before, after);
  // A node let go with its body in a group's frame joins it, whatever the pointer was over (./groupGather.ts).
  const landed = droppedInto(before, kept, isManagerNode);
  const dropped = landed.size > 0 ? withJoined(kept, landed) : kept;
  // What stands in a group's frame and is its own (a sub-agent of one of its agents, their outputs and boards) joins it.
  const inside = standingInside(dropped, spawnerOf, anchorsOf(dropped));
  const marked = inside.size > 0 ? withJoined(dropped, inside) : dropped;
  const was = new Map(before.filter((e) => !e.isDeleted).map((e) => [e.id, e]));
  const frames = new Set(marked.filter((e) => !e.isDeleted && groupInfoOf(e) !== null).map((e) => e.id));
  const arrived = new Set(
    marked.filter((e) => !e.isDeleted && nodeKindOf(e) === "terminal" && e.frameId !== null && frames.has(e.frameId) && was.has(e.id) && was.get(e.id)!.frameId !== e.frameId).map((e) => e.id),
  );
  const stranded = arrived.size > 0 ? strandedItems(marked, arrived) : [];
  const anchorOf = anchorsOf(marked);
  let next = marked;
  for (const item of stranded) {
    next = placeBeside(
      next.filter((e) => e.id !== item.id),
      item,
      anchorOf(item)!.anchor,
    );
  }
  // A group a member left (closed, dragged out) is laid out again and fits what remains; one it came back to (an undo)
  // stands as it was (./groupFit.ts).
  next = withGroupsFitted(before, next, view) ?? next;
  // Every group's frame holds its members: one dragged across an edge (or grown, or placed there) grows it (./frameFit.ts).
  const held = withFramesHolding(next, view) ?? next;
  // And no two groups stand on each other: what the user moved and what they look at stays (./groupRoom.ts).
  return withGroupsApart(before, held, view) ?? held;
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
    const next = withGroupItemsKept(before, current, viewOf(api.getAppState()));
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
    // The first scene it sees (a canvas opened) is checked against itself: no drag to read, but a frame that does not
    // hold its members is grown all the same.
    const before = previous ?? elements;
    previous = elements;
    if (withGroupItemsKept(before, elements, viewOf(appState)) === elements) return;
    since ??= before;
    frame ??= requestAnimationFrame(apply);
  };
}
