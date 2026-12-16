import { groupInfoOf } from "@/canvas/groups";
import { nodeKindOf } from "@/canvas/nodeElement";
import { isManagerNode, nodesStore, terminalOf, type NodeRecord } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { AGENTS } from "./catalog";
import { withLinkGroup, type LinkGroupOptions, type LinkOutcome } from "./linkGroup";
import { tellAgentsLinked } from "./linkNotices";
import { pantheonForNewGroup } from "./naming";
import { sceneAccess } from "./sceneAccess";
import { takesCommands } from "./slashCommands";
import { agentLinksOf, withAgentLink } from "./wires";

/**
 * Two agents wired to each other, without a fleet: each can list,
 * message and read the other through dummyPlane's tools (`@/mcp/linkTools`).
 * The wire on the scene is the link; deleting it unlinks them.
 */

/**
 * A terminal whose agent takes instructions: a plain shell would run a linked agent's message as a command. Never a
 * Decider (`@/autonomy/decider`): it answers waits with its own tools, and a link would let an agent type free text
 * into it; its dotted wires to the agents it answers for are no link.
 */
export function linkableAgent(nodeId: string): boolean {
  const payload = terminalOf(nodesStore.getState().nodes[nodeId]);
  return payload !== undefined && !payload.decider && takesCommands(payload.agent);
}

/**
 * The groups a mission keeps for its team (`Mission.frameId`, `Mission.teamFrame`): closed with the mission. No link
 * nor agent's update_group (`@/mcp/nodeEdits`) puts another agent in one, or takes one of its team out.
 */
export function missionGroups(nodes: Readonly<Record<string, NodeRecord>>): Set<string> {
  const ids = new Set<string>();
  for (const record of Object.values(nodes)) {
    const mission = record.kind === "fleet" ? record.payload.mission : undefined;
    for (const id of [mission?.frameId, mission?.teamFrame]) if (id) ids.add(id);
  }
  return ids;
}

/** What a link of the user's in `workspaceId` needs to group what it joins (./linkGroup.ts). */
export function linkGroupOptions(workspaceId: string): LinkGroupOptions {
  return {
    pantheon: (memberIds) => pantheonForNewGroup(workspaceId, undefined, memberIds),
    parentOf: (id) => terminalOf(nodesStore.getState().nodes[id])?.spawnedBy,
    isManager: isManagerNode,
    missionGroups: missionGroups(nodesStore.getState().nodes),
  };
}

/**
 * "+ Link" from an agent's foot, then a click on another agent: a wire between
 * them, and the two made a group (./linkGroup.ts), in one undo step; each is told
 * so in a line (./linkNotices.ts). Returns what
 * it did besides the wire, for the caller to tell the user when the two were not
 * grouped; null when nothing was written (already linked, either way round, or
 * not two agents that take instructions).
 */
export function linkAgents(fromId: string, toId: string): LinkOutcome | null {
  if (fromId === toId || !linkableAgent(fromId) || !linkableAgent(toId)) return null;
  const nodes = nodesStore.getState().nodes;
  const workspaceId = nodes[fromId]?.workspaceId ?? workspacesStore.getState().activeId;
  const scene = workspaceId ? sceneAccess(workspaceId) : null;
  if (!scene || !workspaceId) return null;
  const before = scene.elements();
  // Already linked (either way round): no second wire, no group, and no empty undo step.
  if (withAgentLink(before, fromId, toId).length === before.length) return null;
  const grouped = withLinkGroup(before, fromId, toId, linkGroupOptions(workspaceId));
  // The wire last: it runs between the two where the group put them.
  const after = withAgentLink(grouped.elements, fromId, toId);
  scene.write(after);
  tellAgentsLinked(fromId, toId, grouped.outcome, after);
  return grouped.outcome;
}

/** An agent at the other end of one of `nodeId`'s wires. */
export interface LinkedAgent {
  nodeId: string;
  name: string;
  /** Whether the wire starts at the caller: which way its light runs. */
  outgoing: boolean;
  /** An agent of the caller's group that no wire joins it to yet (`groupMatesOf`). */
  group?: true;
}

/** The agents linked to `nodeId`, from its workspace's scene on screen or stored; null when that scene was never read. */
export function linkedAgentsOf(nodeId: string): LinkedAgent[] | null {
  const nodes = nodesStore.getState().nodes;
  const record = nodes[nodeId];
  const scene = record ? sceneAccess(record.workspaceId) : null;
  if (!scene) return null;
  return agentLinksOf(scene.elements(), nodeId).flatMap(({ peerId, outgoing }) => {
    const payload = terminalOf(nodes[peerId]);
    // A Decider is reached by nobody, whatever wire a former version drew to it (`linkableAgent`).
    if (!payload || payload.decider || !takesCommands(payload.agent)) return [];
    return [{ nodeId: peerId, name: payload.name || AGENTS[payload.agent].label, outgoing }];
  });
}

/**
 * The other agents of `nodeId`'s group, those that take instructions: a group says its agents work together, so each
 * reaches the others with message_agent and read_agent, wired or not; the first message draws a talk wire
 * (`@/agents/talkWires`), as between a mission's teammates. Not a mission's group: its team reaches its own through
 * the mission (`missionPeers`). Empty when it stands in no group; null when its workspace's scene was never read.
 */
export function groupMatesOf(nodeId: string): LinkedAgent[] | null {
  const nodes = nodesStore.getState().nodes;
  const record = nodes[nodeId];
  const scene = record ? sceneAccess(record.workspaceId) : null;
  if (!scene) return null;
  const elements = scene.elements();
  const self = elements.find((e) => e.id === nodeId && !e.isDeleted);
  const frame = self?.frameId ? elements.find((e) => e.id === self.frameId && !e.isDeleted && groupInfoOf(e) !== null) : undefined;
  if (!frame || missionGroups(nodes).has(frame.id)) return [];
  return elements.flatMap((e) => {
    if (e.isDeleted || e.id === nodeId || e.frameId !== frame.id || nodeKindOf(e) !== "terminal") return [];
    const payload = terminalOf(nodes[e.id]);
    // A Decider in the group is no mate: nobody messages it (`linkableAgent`).
    if (!payload || payload.decider || !takesCommands(payload.agent)) return [];
    return [{ nodeId: e.id, name: payload.name || AGENTS[payload.agent].label, outgoing: false, group: true as const }];
  });
}
