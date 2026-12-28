import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { useEffect } from "react";
import { spawnLayoutOf, writeLaidOut } from "@/agents/spawnTree";
import { useCanvas } from "@/canvas/canvasStore";
import { NODE_SIZE } from "@/canvas/nodeElement";
import { isFoldedIn } from "@/canvas/strips";
import { withOutputSize } from "@/nodes/output/size";
import { nodesStore, terminalOf } from "@/store/nodes";
import { shownScene } from "./askRoom";
import { MINIMIZED_HEIGHT, MINIMIZED_WIDTH, resizedScene, type Size } from "./minimize";

/**
 * The least an open chat card is: its header, its field, its foot, and between them an approval with its buttons in sight, or a few lines of the conversation. Excalidraw lets a
 * node be dragged down to nothing, and a scene may hold one saved so.
 */
export const CHAT_LEAST: Size = { width: 400, height: 320 };

/** The person is at something on the canvas, or it is not on screen: looked at again after this long. */
const RETRY_MS = 200;

const tooSmall = ({ width, height }: Size) => width < CHAT_LEAST.width || height < CHAT_LEAST.height;

/**
 * The size an open chat card of size `now` takes: `now` itself when it can be used. One still at a minimized card's size
 * lost its own (opened while its scene was not there to be written): a new card's.
 */
export function usableSize(now: Size): Size {
  if (now.width <= MINIMIZED_WIDTH && now.height <= MINIMIZED_HEIGHT) return NODE_SIZE.terminal;
  return tooSmall(now) ? { width: Math.max(now.width, CHAT_LEAST.width), height: Math.max(now.height, CHAT_LEAST.height) } : now;
}

/**
 * `elements` with the open chat card `nodeId` large enough to be used, over none of its neighbours: its tree or its family
 * is laid out around it; else its group makes room, and it moves itself where it would cover another. Null when it is so.
 */
export function withUsableSize(elements: readonly ExcalidrawElement[], nodeId: string): readonly ExcalidrawElement[] | null {
  const card = elements.find((e) => e.id === nodeId && !e.isDeleted);
  // Folded in its group's strip, it has the strip's size.
  if (!card || isFoldedIn(card) || !tooSmall(card)) return null;
  const size = usableSize(card);
  return spawnLayoutOf(resizedScene(elements, nodeId, size), nodeId) ?? withOutputSize(elements, nodeId, size);
}

/** Gives the card a size it can be used at, outside the undo history. False when it cannot be done now. */
export function settleChatSize(nodeId: string): boolean {
  const payload = terminalOf(nodesStore.getState().nodes[nodeId]);
  // Grown for a question, its own size is looked at once it has it again.
  if (!payload || payload.minimized || payload.askRoom) return true;
  const scene = shownScene(nodeId);
  if (!scene) return false;
  const next = withUsableSize(scene.elements, nodeId);
  return next === null || writeLaidOut(scene.workspaceId, next);
}

/** Keeps an open chat card at a size it can be used at, whatever made it smaller: once a drag of its edge ends, not under the pointer. */
export function useChatSize(nodeId: string) {
  const small = useCanvas((s) => (s.nodeRects[nodeId] ? tooSmall(s.nodeRects[nodeId]) : false));
  useEffect(() => {
    if (!small) return;
    let timer: ReturnType<typeof setTimeout>;
    const settle = () => {
      if (!settleChatSize(nodeId)) timer = setTimeout(settle, RETRY_MS);
    };
    timer = setTimeout(settle, 0);
    return () => clearTimeout(timer);
  }, [nodeId, small]);
}
