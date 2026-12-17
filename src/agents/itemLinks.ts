import { nodeKindOf } from "@/canvas/nodeElement";
import { withNoteRehosted } from "@/nodes/note/placement";
import { nodesStore } from "@/store/nodes";
import { linkableAgent, linkGroupOptions } from "./agentLinks";
import { isMissionBoard, linkAgentToBoard } from "./boardLinks";
import { withFramesHolding } from "./groupRoom";
import { laneCovers } from "./laneCover";
import { LINKED_ITEMS, withDrawingLinkGroup, withItemLinkGroup, type LinkOutcome } from "./linkGroup";
import { tellDrawingLinked, tellItemLinked, tellNoteLinked } from "./linkNotices";
import { sceneAccess } from "./sceneAccess";
import { isWire, joiningWire, withWireBetween } from "./wires";

/**
 * An agent's "+ Link", then a click on anything of the canvas that is no agent nor Fleet: it goes with the agent from
 * then on, in one undo step, and the agent is told so in a line (./linkNotices.ts).
 * - A Kanban board: wired to it and grouped with it (./boardLinks.ts).
 * - An output, a file, a git node (`LINKED_ITEMS`): wired to it, and grouped with it as a board is (`withItemLinkGroup`).
 * - A quick note: beside the agent from now on, its note (`withNoteRehosted`); a note stays in no frame and follows
 *   its host, into its group's grid too (src/nodes/note).
 * - A drawing (a text, a shape, an arrow drawn by hand, an image), whole: into the agent's group, or one made around
 *   the agent (`withDrawingLinkGroup`). No wire: a drawing is no node a wire joins.
 * Returns what it did besides, for the caller to tell the user when the two were not grouped; null when nothing was
 * written (already linked, or nothing a link takes).
 */
export function linkAgentToItem(agentId: string, targetId: string): LinkOutcome | null {
  const nodes = nodesStore.getState().nodes;
  if (nodes[agentId]?.kind !== "terminal" || !linkableAgent(agentId)) return null;
  const workspaceId = nodes[agentId].workspaceId;
  const scene = sceneAccess(workspaceId);
  if (!scene) return null;
  const before = scene.elements();
  const target = before.find((e) => e.id === targetId && !e.isDeleted);
  if (!target || targetId === agentId) return null;
  const kind = nodeKindOf(target);
  if (kind === "kanban") return linkAgentToBoard(agentId, targetId);
  if (kind === "note") {
    const rehosted = withNoteRehosted(before, targetId, agentId, laneCovers(workspaceId));
    if (!rehosted) return null;
    // Beside an agent in a group, it stands in that group: the frame grows to hold it (./groupRoom.ts).
    scene.write(withFramesHolding(rehosted) ?? rehosted);
    tellNoteLinked(agentId, targetId);
    return { kind: "linked" };
  }
  if (kind !== null) {
    if (!LINKED_ITEMS.includes(kind) || joiningWire(before, agentId, targetId)) return null;
    const grouped = withItemLinkGroup(before, agentId, targetId, { ...linkGroupOptions(workspaceId), isMissionBoard });
    // The wire last: it runs between the two where the group put them.
    const after = withWireBetween(grouped.elements, agentId, targetId);
    scene.write(after);
    tellItemLinked(agentId, targetId, grouped.outcome, after);
    return grouped.outcome;
  }
  if (target.type === "frame" || target.type === "magicframe" || isWire(target)) return null;
  const grouped = withDrawingLinkGroup(before, agentId, targetId, linkGroupOptions(workspaceId));
  // In the agent's group already, or kept where it stands: nothing to write, but why it stays apart.
  if (grouped.elements === before) return grouped.outcome.kind === "notGrouped" ? grouped.outcome : null;
  scene.write(grouped.elements);
  tellDrawingLinked(agentId, grouped.ids, grouped.outcome, grouped.elements);
  return grouped.outcome;
}
