import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { sceneAccess, type SceneAccess } from "@/agents/sceneAccess";
import { agentDrawings } from "@/canvas/drawings";
import { messages } from "@/i18n";
import { nodesStore } from "@/store/nodes";
import { refused, type ToolResult } from "./agentTools";
import { editMessages } from "./editMessages";

/**
 * What the node tools reach (docs: plan "board and node tools"): the caller's own workspace, never another tab or
 * project. `reachable(callerId, id)` holds when the caller (a terminal or a Fleet) and the target are in one
 * workspace, and the target stands live in that workspace's scene, on screen or stored (`@/agents/sceneAccess`).
 * Reading is another rule: read_node still reads any link the user pasted. Board cards and columns keep their own
 * (the wire: `@/agents/boardLinks`).
 */

/** The caller's workspace and its scene. */
export interface Reach {
  workspaceId: string;
  scene: SceneAccess;
}

/** The workspace of a caller that is a terminal or a Fleet; null for anything else, a node gone included. */
export function workspaceOf(callerId: string): string | null {
  const record = nodesStore.getState().nodes[callerId];
  return record?.kind === "terminal" || record?.kind === "fleet" ? record.workspaceId : null;
}

/** The live element `id` of a scene (its nodes' ids are their elements'; a group's, a drawn element's too). */
export function liveElement(elements: readonly ExcalidrawElement[], id: string): ExcalidrawElement | undefined {
  return elements.find((element) => element.id === id && !element.isDeleted);
}

/**
 * The caller's workspace and scene while the caller stands live on that canvas; else why not: the caller is gone
 * (closed, or not a terminal or a Fleet), or its canvas was never loaded.
 */
export function reachOf(callerId: string): Reach | ToolResult {
  const t = messages(editMessages).nodes.reach;
  const workspaceId = workspaceOf(callerId);
  if (workspaceId === null) return refused(t.gone);
  const scene = sceneAccess(workspaceId);
  if (!scene) return refused(t.noCanvas);
  if (!liveElement(scene.elements(), callerId)) return refused(t.gone);
  return { workspaceId, scene };
}

/** `reachOf`'s refusal, told from its answer. */
export const isRefusal = (value: Reach | ToolResult): value is ToolResult => "content" in value;

/** Whether `targetId` (a node, a group, a drawn element, an agent drawing) stands live on the canvas of the caller's own workspace. */
export function reachable(callerId: string, targetId: string): boolean {
  const workspaceId = workspaceOf(callerId);
  if (workspaceId === null) return false;
  // A node's record says which workspace it belongs to: the one of a scene it merely stands in, in a stale copy, is not enough.
  const record = nodesStore.getState().nodes[targetId];
  if (record && record.workspaceId !== workspaceId) return false;
  const scene = sceneAccess(workspaceId);
  if (!scene) return false;
  const elements = scene.elements();
  // An agent drawing's id is its Excalidraw group's, no element's: it stands while one of its members does.
  return liveElement(elements, targetId) !== undefined || agentDrawings(elements).has(targetId);
}

/** What a tool says of a target the caller cannot reach (or that is none). */
export const outOfReach = (id: string): ToolResult => refused(messages(editMessages).nodes.reach.out(id));
