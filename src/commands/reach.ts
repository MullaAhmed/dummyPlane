import { arrive } from "@/canvas/arrive";
import { focusGroup } from "@/canvas/canvasFocus";

export type ReachKind = "terminal" | "group" | "fleet";

/**
 * Reaches a node or a group of the workspace on screen (Go to, a keyboard surface: at once); false when it is gone.
 * `keepZoom`: the view pans to a node at the zoom the person has instead of bringing it to 100 % (Show on a notice).
 */
export function reach(kind: ReachKind, id: string, keepZoom = false): boolean {
  if (kind === "group") return focusGroup(id, "keyboard");
  return keepZoom ? arrive(id, { keepZoom }) : arrive(id);
}
