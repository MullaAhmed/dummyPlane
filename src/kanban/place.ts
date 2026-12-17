import { CaptureUpdateAction, newElementWith } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { toastError } from "@/lib/errorToast";
import { canvasStore } from "@/canvas/canvasStore";
import { framesFromScene, groupAt, groupInfoOf, insertIntoFrame } from "@/canvas/groups";
import { createNodeElement } from "@/canvas/nodeElement";
import { withWorkResized } from "@/agents/families";
import { boundsOf, frameAround, PADDING } from "@/agents/groupLayout";
import { withRoomForGroups } from "@/agents/groupRoom";
import { viewportCenter } from "@/agents/placement";
import type { Point } from "@/agents/terminals";
import { rerouteWires } from "@/agents/wires";
import { messages } from "@/i18n";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { emptyBoard } from "./board";
import { kanbanMessages } from "./messages";

/** A new Kanban board at `center`, saved before it appears, in one undo step: in the group it was placed in (`withPlacedBoard`). */
export async function addKanban(workspaceId: string, center: Point) {
  const api = canvasStore.getState().api;
  if (!api) return;
  const element = createNodeElement("kanban", center);
  const payload = emptyBoard(messages(kanbanMessages).defaultColumns);
  await nodesStore.getState().create(element.id, { workspaceId, kind: "kanban", payload });
  api.updateScene({
    elements: withPlacedBoard(api.getSceneElementsIncludingDeleted(), element),
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
}

/** "Kanban": at `at`, else at the center of the view. */
export function placeKanban(at?: Point) {
  const workspaceId = workspacesStore.getState().activeId;
  if (!workspaceId) return;
  void addKanban(workspaceId, at ?? viewportCenter(canvasStore.getState().view)).catch((error: unknown) =>
    toastError(messages(kanbanMessages).placeFailed, { error }),
  );
}

/**
 * `elements` with `element`, a new board, where it was placed. Its center in a group's frame (the topmost): it joins
 * that group, as a terminal placed there does (@/agents/launchAgent), a child of the frame, which grows to hold it with
 * the grid's padding; Excalidraw would not take in a node added by code, and a drag of the group would leave it
 * behind. Elsewhere, in no frame. A frame drawn by hand is no group: never joined; nor is a folded group, whose fold
 * would hide the board as it appears.
 */
export function withPlacedBoard(elements: readonly ExcalidrawElement[], element: ExcalidrawElement): readonly ExcalidrawElement[] {
  const live = elements.filter((e) => !e.isDeleted);
  const group = groupAt(framesFromScene(live), { x: element.x + element.width / 2, y: element.y + element.height / 2 });
  const frame = group && !group.group.folded ? live.find((e) => e.id === group.id) : undefined;
  if (!frame) return [...elements, element];
  const grown = boundsOf([frame, frameAround([element])]);
  // The frame grown: what it now covers moves out of its way (@/agents/groupRoom).
  return withRoomForGroups(elements, rerouteWires(insertIntoFrame(elements, { ...element, frameId: frame.id }, newElementWith(frame, grown)), new Set([frame.id])));
}

/**
 * `elements` with board `nodeId` `width` wide, grown or shrunk to the right as its columns change (KanbanNode); null
 * when it is gone or already so. In a group, the frame grows to the right to keep it whole inside with the grid's
 * padding, as it grows for a new member: Excalidraw clips a child to its frame, and what it then covers moves out of
 * its way. It never shrinks. In a family's group the whole is laid out around it instead (@/agents/families): its
 * sub-agents' column stands right of it.
 */
export function withBoardWidth(elements: readonly ExcalidrawElement[], nodeId: string, width: number): readonly ExcalidrawElement[] | null {
  const board = elements.find((e) => e.id === nodeId);
  if (!board || board.isDeleted || board.width === width) return null;
  const resized = elements.map((e) => (e === board ? newElementWith(e, { width }) : e));
  const settled = withWorkResized(resized, nodeId);
  if (settled) return settled;
  const frame = board.frameId ? elements.find((e) => e.id === board.frameId && !e.isDeleted && groupInfoOf(e) !== null) : undefined;
  const right = board.x + width + PADDING;
  const grown = frame && right > frame.x + frame.width ? newElementWith(frame, { width: right - frame.x }) : null;
  return grown ? withRoomForGroups(elements, rerouteWires(resized.map((e) => (e.id === grown.id ? grown : e)), new Set([grown.id]))) : resized;
}
