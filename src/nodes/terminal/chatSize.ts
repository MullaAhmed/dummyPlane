import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { useEffect } from "react";
import { spawnLayoutOf, writeLaidOut } from "@/agents/spawnTree";
import { useCanvas } from "@/canvas/canvasStore";
import { NODE_SIZE } from "@/canvas/nodeElement";
import { isFoldedIn } from "@/canvas/strips";
import { withOutputSize } from "@/nodes/output/size";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore, terminalOf, useNodes } from "@/store/nodes";
import { shownScene } from "./askRoom";
import { MINIMIZED_HEIGHT, MINIMIZED_WIDTH, resizedScene, type Size } from "./minimize";

/**
 * The least an open chat card is: its header, its field, its foot, and between them an approval with its buttons in sight, or a few lines of the conversation. Excalidraw lets a
 * node be dragged down to nothing, and a scene may hold one saved so.
 */
export const CHAT_LEAST: Size = { width: 400, height: 320 };

/** The least a terminal's card is: its header with its buttons, its foot, and a few lines of its screen between them. */
export const TERMINAL_LEAST: Size = { width: 320, height: 200 };

const leastOf = (payload: TerminalPayload | undefined): Size => (payload && payload.engine === undefined ? TERMINAL_LEAST : CHAT_LEAST);

/** The person is at something on the canvas, or it is not on screen: looked at again after this long. */
const RETRY_MS = 200;

const tooSmall = ({ width, height }: Size, least: Size) => width < least.width || height < least.height;

/**
 * The size an open card of size `now` takes, `least` the least of its kind: `now` itself when it can be used. One at a minimized card's size
 * lost its own (opened while its scene was not there to be written): a new card's.
 */
export function usableSize(now: Size, least = CHAT_LEAST): Size {
  if (now.width <= MINIMIZED_WIDTH && now.height <= MINIMIZED_HEIGHT) return NODE_SIZE.terminal;
  return tooSmall(now, least) ? { width: Math.max(now.width, least.width), height: Math.max(now.height, least.height) } : now;
}

/**
 * `elements` with the open card `nodeId` large enough to be used, over none of its neighbours: its tree or its family
 * is laid out around it; else its group makes room, and it moves itself where it would cover another. Null when it is so.
 */
export function withUsableSize(elements: readonly ExcalidrawElement[], nodeId: string, least = CHAT_LEAST): readonly ExcalidrawElement[] | null {
  const card = elements.find((e) => e.id === nodeId && !e.isDeleted);
  // Folded in its group's strip, it has the strip's size.
  if (!card || isFoldedIn(card) || !tooSmall(card, least)) return null;
  const size = usableSize(card, least);
  return spawnLayoutOf(resizedScene(elements, nodeId, size), nodeId) ?? withOutputSize(elements, nodeId, size);
}

/** Gives the card a size it can be used at, outside the undo history. False when it cannot be done now. */
export function settleChatSize(nodeId: string): boolean {
  const payload = terminalOf(nodesStore.getState().nodes[nodeId]);
  // Grown for a question, its own size is looked at once it has it again.
  if (!payload || payload.minimized || payload.askRoom) return true;
  const scene = shownScene(nodeId);
  if (!scene) return false;
  const next = withUsableSize(scene.elements, nodeId, leastOf(payload));
  return next === null || writeLaidOut(scene.workspaceId, next);
}

/** Keeps an open card, a chat's or a terminal's, at a size it can be used at, whatever made it smaller: once a drag of its edge ends, not under the pointer. */
export function useChatSize(nodeId: string) {
  const least = useNodes((s) => leastOf(terminalOf(s.nodes[nodeId])));
  const small = useCanvas((s) => (s.nodeRects[nodeId] ? tooSmall(s.nodeRects[nodeId], least) : false));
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
