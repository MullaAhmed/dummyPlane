import { useStore } from "zustand";
import { useCanvas } from "@/canvas/canvasStore";
import { useActivities } from "@/store/agentActivity";
import { nodesStore, useNodes } from "@/store/nodes";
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

/** The agents at work in a workspace, on screen or not: a tab's badge. */
export function useWorkspaceWorkingAgents(workspaceId: string): number {
  const nodes = useNodes((s) => s.nodes);
  const statuses = useStore(terminalStatusStore, (s) => s.statuses);
  const activities = useActivities();
  const subagents = useSubagentsByNode();
  return tallyAgents(workspaceNodeIds(nodes, workspaceId), nodes, statuses, activities, subagents).working;
}
