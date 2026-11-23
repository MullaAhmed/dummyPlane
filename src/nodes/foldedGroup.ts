import { useCanvas } from "@/canvas/canvasStore";

/**
 * Whether node `nodeId` stands in a folded group, a child of its frame (its element's `frameId`): an output its agent
 * showed there, a board in it. Hidden then with the group's terminals, which NodeHost hides by the frames' members
 * (terminals only).
 */
export function useInFoldedGroup(nodeId: string): boolean {
  return useCanvas((s) => {
    const frameId = s.api?.getSceneElements().find((e) => e.id === nodeId)?.frameId;
    return !!frameId && s.frames.some((f) => f.id === frameId && f.group?.folded);
  });
}
