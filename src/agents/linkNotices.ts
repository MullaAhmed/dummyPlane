import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { groupInfoOf } from "@/canvas/groups";
import { nodeKindOf } from "@/canvas/nodeElement";
import { messages } from "@/i18n";
import { oneLine } from "@/lib/oneLine";
import { agentMessages } from "@/mcp/messages";
import { notify } from "@/mission/events";
import { isManagerNode, nodesStore, terminalOf } from "@/store/nodes";
import { isRunning } from "@/store/terminalStatus";
import { AGENTS } from "./catalog";
import { handOffWithheld } from "./missionTeam";
import type { LinkOutcome } from "./linkGroup";
import { takesCommands } from "./slashCommands";
import { hasReported, isLaunching } from "./spawnFamily";

/**
 * A wire made to an agent, by the user ("+ Link", a board's "Link an agent…", a Fleet's "+ Link") or by another agent
 * (link_agent): the agent is told, in one `[dummyPlane]` line typed into its terminal (`notify`), what it was linked
 * to, the group that holds it now, and which tool reads the rest (linked_agents shows its links and its group,
 * linked_boards a board's cards). Told at the gesture, never from the scene: a scene loaded, an undo or a wire the
 * upkeep mends links nobody anew. A message's talk wire, a sub-agent's spawn wire and a mission's own wires tell
 * nobody either: the message, the task and the mission say it already.
 *
 * Only an agent that would read the line as a word to it, now: a running terminal that takes instructions, past its
 * launch, not one that reported (a line typed into it is new work, `onNewWork`, and takes it from its report), nor a
 * minimized one (the line would expand it), nor a mission's Manager (its tools are its mission's); a Fleet that runs.
 */

const t = () => messages(agentMessages).linked;

/** Whether `nodeId` hears a link now (see above). */
export function tellable(nodeId: string): boolean {
  const record = nodesStore.getState().nodes[nodeId];
  if (record?.kind === "fleet") return isRunning(nodeId);
  const payload = terminalOf(record);
  if (!payload || !takesCommands(payload.agent) || isManagerNode(nodeId)) return false;
  return isRunning(nodeId) && !isLaunching(nodeId) && !hasReported(nodeId) && !payload.minimized;
}

/** The line to `nodeId`, when it hears one now; whether it was told. */
function tell(nodeId: string, line: string): boolean {
  if (!tellable(nodeId)) return false;
  notify(nodeId, line);
  return true;
}

/** A node's name in a line: an agent's (its CLI's when it has none), a Fleet's, a board's title. */
export function linkedName(nodeId: string): string {
  const record = nodesStore.getState().nodes[nodeId];
  switch (record?.kind) {
    case "terminal":
      return record.payload.name || AGENTS[record.payload.agent].label;
    case "fleet":
      return record.payload.name || "Fleet";
    case "kanban":
      return record.payload.title || t().boardFallback;
    default:
      return nodeId;
  }
}

/** The name of the group a link made or grew (`outcome`), from the scene written; null when it grouped nothing. */
function groupMade(outcome: LinkOutcome | null, elements: readonly ExcalidrawElement[]): string | null {
  if (outcome?.kind !== "grouped") return null;
  const frame = elements.find((e) => e.id === outcome.groupId && !e.isDeleted);
  return frame && frame.type === "frame" ? oneLine(frame.name ?? "") || t().unnamedGroup : null;
}

/** The user linked agents `fromId` and `toId` ("+ Link", `linkAgents`): each is told, and of the group it made. */
export function tellAgentsLinked(fromId: string, toId: string, outcome: LinkOutcome | null, elements: readonly ExcalidrawElement[]) {
  const group = groupMade(outcome, elements);
  tell(fromId, t().byUser(linkedName(toId), toId, group));
  tell(toId, t().byUser(linkedName(fromId), fromId, group));
}

/** Agent `callerId` linked itself to `peerId` (link_agent): the peer is told, when it hears a line now (`tellable`); whether it was. */
export function tellSelfLinked(callerId: string, peerId: string): boolean {
  return tell(peerId, t().byAgent(linkedName(callerId), callerId));
}

/**
 * The agent `nodeId` is linked to one of another canvas (`@/agents/elsewhere`): by the user, or by that agent itself.
 * `where`: its project or tab, as `nodeId` reads it. `id` is the link's own, not the other's node (`@/mcp/elsewhereLinks`).
 */
export function tellLinkedElsewhere(nodeId: string, peer: { name: string; id: string; where: string }, by: "user" | "agent"): boolean {
  return tell(nodeId, (by === "user" ? t().byUserElsewhere : t().byAgentElsewhere)(peer.name, peer.id, peer.where));
}

/** The user wired the board `boardId` to `nodeId`, an agent or a Fleet (`linkAgentToBoard`): it is told, and of the group the board joined. */
export function tellBoardLinked(nodeId: string, boardId: string, outcome: LinkOutcome | null, elements: readonly ExcalidrawElement[]) {
  const fleet = nodesStore.getState().nodes[nodeId]?.kind === "fleet";
  tell(nodeId, fleet ? t().boardToFleet(linkedName(boardId), boardId) : t().boardWired(linkedName(boardId), boardId, groupMade(outcome, elements)));
}

/**
 * The user wired the Fleet `fleetId` to `targetId` (`linkFleet`): an agent, or a group's frame, whose agents are each
 * told; a board is `tellBoardLinked`'s. The Fleet is told what it commands now. An agent the wire gives no hand_off
 * (`handOffWithheld`: it works for a mission, or it is that Fleet's own sub-agent) is told whom it reports to instead.
 */
export function tellFleetLinked(fleetId: string, targetId: string, elements: readonly ExcalidrawElement[]) {
  const target = elements.find((e) => e.id === targetId && !e.isDeleted);
  if (!target) return;
  const fleet = linkedName(fleetId);
  if (nodeKindOf(target) === "kanban") return tellBoardLinked(fleetId, targetId, null, elements);
  const toAgent = (agentId: string, group: string | null) => {
    const withheld = handOffWithheld(agentId, fleetId);
    return withheld ? t().toFleetWithheld(fleet, fleetId, group, withheld) : t().toFleet(fleet, fleetId, group);
  };
  if (nodeKindOf(target) === "terminal") {
    tell(targetId, toAgent(targetId, null));
    tell(fleetId, t().fleetGotAgent(linkedName(targetId), targetId));
    return;
  }
  if (!groupInfoOf(target) || target.type !== "frame") return;
  const name = oneLine(target.name ?? "") || t().unnamedGroup;
  const members = elements.filter((e) => !e.isDeleted && e.frameId === targetId && nodeKindOf(e) === "terminal").map((e) => e.id);
  for (const id of members) tell(id, toAgent(id, name));
  tell(fleetId, t().fleetGotGroup(name, targetId, members.length));
}

/** The user linked the output, file or git node `itemId` to agent `agentId` (`@/agents/itemLinks`). */
export function tellItemLinked(agentId: string, itemId: string, outcome: LinkOutcome | null, elements: readonly ExcalidrawElement[]) {
  const record = nodesStore.getState().nodes[itemId];
  const l = t();
  const what = record?.kind === "output" ? l.output(record.payload.title) : record?.kind === "file" ? l.file(record.payload.path) : l.git;
  tell(agentId, l.item(what, itemId, groupMade(outcome, elements)));
}

/** The user put the quick note `noteId` beside agent `agentId` (`@/agents/itemLinks`). */
export function tellNoteLinked(agentId: string, noteId: string) {
  tell(agentId, t().note(noteId));
}

/** Most characters of a drawing's first text the line quotes. */
const DRAWING_TEXT = 60;

/** The user put the drawing `ids` (its elements) into agent `agentId`'s group (`@/agents/itemLinks`). */
export function tellDrawingLinked(agentId: string, ids: readonly string[], outcome: LinkOutcome | null, elements: readonly ExcalidrawElement[]) {
  const text = elements
    .filter((e) => ids.includes(e.id) && e.type === "text")
    .map((e) => ("text" in e && typeof e.text === "string" ? e.text.replace(/\s+/g, " ").trim() : ""))
    .find(Boolean);
  tell(agentId, t().drawing(ids.length, text ? (text.length > DRAWING_TEXT ? `${text.slice(0, DRAWING_TEXT - 1)}…` : text) : null, groupMade(outcome, elements)));
}
