import { canvasStore } from "@/canvas/canvasStore";
import { framesOf } from "@/canvas/framesOf";
import { groupOf, isGroup } from "@/canvas/groups";
import { cachedElements } from "@/canvas/sceneCache";
import { nodesStore } from "@/store/nodes";
import { isOnScreen } from "@/store/screen";

/**
 * The group whose frame holds node `nodeId`: a terminal is one of its members (the frames list
 * them), a Fleet dragged into it is a child of its frame (its element's `frameId`). Null when it
 * stands in none. Apart from ./groups.ts: a node's menu reads it without loading Excalidraw's
 * element helpers.
 */
export function groupHolding(nodeId: string): string | null {
  const workspaceId = nodesStore.getState().nodes[nodeId]?.workspaceId;
  const elements = workspaceId ? cachedElements(workspaceId) : undefined;
  // Of a canvas not on screen: its stored scene says it.
  if (workspaceId && elements && !isOnScreen(workspaceId)) {
    const stored = framesOf(workspaceId);
    const at = groupOf(stored, nodeId)?.id ?? elements.find((e) => e.id === nodeId && !e.isDeleted)?.frameId;
    return at && stored.some((f) => f.id === at && isGroup(f)) ? at : null;
  }
  const { api, frames } = canvasStore.getState();
  const member = groupOf(frames, nodeId);
  if (member) return member.id;
  const frameId = api?.getSceneElements().find((e) => e.id === nodeId)?.frameId;
  return frameId && frames.some((f) => f.id === frameId && isGroup(f)) ? frameId : null;
}
