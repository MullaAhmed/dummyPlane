import { useStore } from "zustand";
import { useCanvas } from "@/canvas/canvasStore";
import { useActivities } from "@/store/agentActivity";
import { nodeNameOf, nodesStore, sessionOf, useNodes } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { isCanvas, useWorkspaces } from "@/store/workspaces";
import { tallyAgents, workspaceNodeIds, type AgentTally } from "./agentState";
import { useSubagentsByNode } from "./subagentRows";

/**
 * The nodes of the canvas on screen. Off it (a Code, Memory, Settings or output tab) its scene is taken down: those of
 * the last canvas shown, from memory.
 */
function useCanvasNodeIds(): readonly string[] {
  const nodeIds = useCanvas((s) => s.nodeIds);
  const nodes = useNodes((s) => s.nodes);
  const away = useWorkspaces((s) => (isCanvas(s.workspaces.find((w) => w.id === s.activeId)) ? null : s.lastCanvasId));
  if (nodeIds.length > 0 || away === null) return nodeIds;
  return workspaceNodeIds(nodes, away).filter((id) => !nodesStore.getState().isClosed(id));
}

/** What every count of the canvas on screen reads. */
function useCounted() {
  const ids = useCanvasNodeIds();
  const nodes = useNodes((s) => s.nodes);
  const statuses = useStore(terminalStatusStore, (s) => s.statuses);
  const activities = useActivities();
  const subagents = useSubagentsByNode();
  return { ids, nodes, statuses, activities, subagents };
}

/**
 * The counts of the workspace on screen: the rail's waiting pip and the title bar's Working count read the same
 * numbers. The Agents dropdown's filters count more: every canvas of the open project (sessionsView.ts). Fleets and
 * Managers count like any agent, only while they work or wait; plain shells and agents that exited never.
 */
export function useWorkspaceAgentCounts(): AgentTally {
  const { ids, nodes, statuses, activities, subagents } = useCounted();
  return tallyAgents(ids, nodes, statuses, activities, subagents);
}

/** One of the agents the title bar's count counts. */
export interface WorkingAgent {
  id: string;
  name: string;
  /** The node it stands on: its own, or the one of the agent that runs it. */
  nodeId: string;
  /** A sub-agent's card. */
  elementId?: string;
  /** A sub-agent's: the name of the agent that runs it. */
  under?: string;
  /** The step it declared and is on. */
  step?: string;
  since?: number;
}

/** The agents at work on the canvas, one row each, as many as the count says: an agent, then its running sub-agents. */
export function useWorkingAgents(): WorkingAgent[] {
  const { ids, nodes, statuses, activities, subagents } = useCounted();
  return ids.flatMap((id) => {
    const own = tallyAgents([id], nodes, statuses, activities);
    if (own.active === 0) return [];
    const name = nodeNameOf(nodes[id]);
    const step = sessionOf(nodes[id])?.steps?.find((s) => s.state === "en_cours")?.title;
    const rows: WorkingAgent[] = own.working ? [{ id, nodeId: id, name, step, since: activities[id]?.since }] : [];
    for (const sub of subagents[id] ?? []) {
      if (sub.state === "working") rows.push({ id: sub.id, nodeId: id, elementId: sub.elementId, name: sub.name, under: name });
    }
    return rows;
  });
}

/** The agents at work in a workspace, on screen or not: a tab's badge. */
export function useWorkspaceWorkingAgents(workspaceId: string): number {
  const nodes = useNodes((s) => s.nodes);
  const statuses = useStore(terminalStatusStore, (s) => s.statuses);
  const activities = useActivities();
  const subagents = useSubagentsByNode();
  return tallyAgents(workspaceNodeIds(nodes, workspaceId), nodes, statuses, activities, subagents).working;
}
