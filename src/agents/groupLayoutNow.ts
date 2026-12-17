import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { arrangedLayoutOf } from "@/canvas/groups";
import { nodeKindOf } from "@/canvas/nodeElement";
import { isManagerNode } from "@/store/nodes";
import type { ArrangeTarget } from "./arrangeAs";
import type { ArrangeLayout } from "./arrangeLayout";
import { sceneAccess } from "./sceneAccess";
import { isDownTree, type ParentOf } from "./spawnLayout";
import { spawnedBy } from "./spawnTree";

/**
 * The layout a group stands in, as the scene keeps it: what the Arrange ring and lists tick for a group, and what
 * arrange_group says it left. Never the canvas's setting, which a group does not keep:
 * - `group`: the layout its own Arrange laid its family out in (`arrangedLayoutOf`), which the spawn reflow keeps as its
 *   agents open, close, expand and minimize; or the tree, downward from a root Arrange laid out as a tree or from a
 *   mission's Manager.
 * - `flowchart`: a family that no Arrange of its own laid out, every group spawn_agent makes: who opened whom, the
 *   sub-agents in a column right of their spawner (./familyLayout.ts). The spawn reflow keeps it so whatever the canvas's setting says, and
 *   the canvas's Arrange moves it whole. It is a tree on its side: the tree is the layout ticked for it.
 */
export interface GroupLayout {
  layout: ArrangeLayout;
  whose: "group" | "flowchart";
}

/**
 * The layout of the group `frameId` (see `GroupLayout`); null for a group that keeps none: agents in no family there,
 * which the canvas's Arrange lays out in its setting, the group's own once, and a drag or a new agent unsettles.
 */
export function groupLayoutIn(elements: readonly ExcalidrawElement[], frameId: string, parentOf: ParentOf, isDownRoot: (nodeId: string) => boolean): GroupLayout | null {
  const live = new Map(elements.filter((e) => !e.isDeleted).map((e) => [e.id, e]));
  const frame = live.get(frameId);
  if (!frame) return null;
  const marked = arrangedLayoutOf(frame);
  if (marked) return { layout: marked, whose: "group" };
  const members = new Set([...live.values()].filter((e) => e.frameId === frameId && nodeKindOf(e) !== null).map((e) => e.id));
  // The nearest live node up a member's spawn chain (a closed spawner's children hang from the next one up).
  const liveParent = (id: string): string | null => {
    const seen = new Set([id]);
    for (let up = parentOf(id); up && !seen.has(up); up = parentOf(up)) {
      if (live.has(up)) return up;
      seen.add(up);
    }
    return null;
  };
  const spawners = new Set([...members].map(liveParent).filter((id): id is string => id !== null && members.has(id)));
  if (spawners.size === 0) return null;
  // The roots of its families: spawners whose own spawner is not in the group.
  const roots = [...spawners].filter((id) => !members.has(liveParent(id) ?? ""));
  const down = roots.every((id) => isDownRoot(id) || isDownTree(live.get(id)));
  return { layout: "tree", whose: down ? "group" : "flowchart" };
}

/**
 * What an Arrange ring or list ticks for `target` in `workspaceId`: for a group, its own layout (`groupLayoutIn`), or
 * none (`whose` null) when it keeps none; for the canvas or a selection, the setting `saved`, which their Arrange uses.
 */
export function layoutShown(workspaceId: string, target: ArrangeTarget, saved: ArrangeLayout): { layout: ArrangeLayout | null; whose: "saved" | GroupLayout["whose"] | null } {
  if (target.kind !== "group") return { layout: saved, whose: "saved" };
  const scene = sceneAccess(workspaceId);
  return (scene && groupLayoutIn(scene.elements(), target.id, spawnedBy, isManagerNode)) ?? { layout: null, whose: null };
}
