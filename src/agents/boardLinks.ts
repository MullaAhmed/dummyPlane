import type { KanbanPayload } from "@/nodes/types";
import { isFleetClosed, missionOf } from "@/mission/store";
import { isManagerNode, nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { linkableAgent, linkGroupOptions } from "./agentLinks";
import { withBoardLinkGroup, type LinkOutcome } from "./linkGroup";
import { tellBoardLinked } from "./linkNotices";
import { sceneAccess } from "./sceneAccess";
import { boardLinksOf, withBoardLink } from "./wires";

/**
 * An agent, or a Fleet, wired to a Kanban board: it reads the board's cards and changes them through
 * dummyPlane's tools (`@/mcp/boardTools`), a mission's board too. The wire on the scene is the link; deleting it, or the board, unlinks them.
 */

/**
 * What a board's wire can join on the other side: a Fleet, or a terminal whose agent takes instructions (a plain shell
 * has no tools). Not a mission's Manager: it runs its board with its own tools, and a wire would give it nothing.
 */
export function boardLinkable(nodeId: string): boolean {
  const record = nodesStore.getState().nodes[nodeId];
  if (record?.kind === "fleet") return true;
  return record?.kind === "terminal" && linkableAgent(nodeId) && !isManagerNode(nodeId);
}

/** Whether `boardId` is a Fleet's mission's board, kept beside its Fleet (`@/agents/attachments` missionAnchor), whatever the mission's state. */
export function isMissionBoard(boardId: string): boolean {
  return Object.values(nodesStore.getState().nodes).some((record) => record.kind === "fleet" && record.payload.mission?.board === boardId);
}

/**
 * "+ Link" from an agent's end, a Fleet's or a board's, then a click on the other: a wire between them, and an agent
 * and the board made one group (`withBoardLinkGroup`; a Fleet is never a group's member), in one undo step; the agent,
 * or the Fleet, is told so in a line (./linkNotices.ts). Returns what it did besides the wire, for the caller to tell
 * the user when the two were not grouped; null when nothing was written (already linked, or not what a link joins).
 */
export function linkAgentToBoard(agentId: string, boardId: string): LinkOutcome | null {
  const nodes = nodesStore.getState().nodes;
  if (!boardLinkable(agentId) || nodes[boardId]?.kind !== "kanban") return null;
  const workspaceId = nodes[agentId]?.workspaceId ?? workspacesStore.getState().activeId;
  const scene = workspaceId ? sceneAccess(workspaceId) : null;
  if (!scene || !workspaceId) return null;
  const before = scene.elements();
  const wired = withBoardLink(before, agentId, boardId);
  // Already linked: no second wire, no group, and no empty undo step.
  if (wired.length === before.length && wired.every((e, i) => e === before[i])) return null;
  const grouped =
    nodes[agentId]?.kind === "terminal"
      ? withBoardLinkGroup(before, agentId, boardId, { ...linkGroupOptions(workspaceId), isMissionBoard })
      : { elements: before, outcome: { kind: "linked" } as LinkOutcome };
  // The wire last: it runs between the two where the group put them.
  const after = grouped.elements === before ? wired : withBoardLink(grouped.elements, agentId, boardId);
  scene.write(after);
  tellBoardLinked(agentId, boardId, grouped.outcome, after);
  return grouped.outcome;
}

/** A board wired to a caller, as the tools read it. */
export interface WiredBoard {
  nodeId: string;
  board: KanbanPayload;
}

/** The boards wired to `nodeId`, from its workspace's scene on screen or stored; null when that scene was never read. */
export function wiredBoardsOf(nodeId: string): WiredBoard[] | null {
  const nodes = nodesStore.getState().nodes;
  const record = nodes[nodeId];
  const scene = record ? sceneAccess(record.workspaceId) : null;
  if (!scene) return null;
  return boardLinksOf(scene.elements(), nodeId).flatMap((boardId) => {
    const board = nodes[boardId];
    return board?.kind === "kanban" ? [{ nodeId: boardId, board: board.payload }] : [];
  });
}

/**
 * The Fleet whose mission under way runs this board with its Manager, or null: its cards are the Manager's to move (and
 * the Fleet's to add through the queue). Any agent wired to the board may change them too, and the Manager is told
 * (`@/mission/boardEdits`). A Fleet deleted from the canvas keeps its record and mission for an undo, but runs nothing:
 * its board is free again (12 Nov, a board stayed locked to a deleted Fleet's mission until a restart).
 */
export function missionFleetOn(boardId: string): string | null {
  const found = Object.entries(nodesStore.getState().nodes).find(([id, record]) => {
    if (record.kind !== "fleet" || isFleetClosed(id)) return false;
    const mission = missionOf(record);
    return mission?.board === boardId && (mission.state === "lancement" || mission.state === "en_cours");
  });
  return found?.[0] ?? null;
}

/** Whether a mission under way runs this board (`missionFleetOn`). */
export const missionRunsBoard = (boardId: string): boolean => missionFleetOn(boardId) !== null;
