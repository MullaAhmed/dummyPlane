import { useStore } from "zustand";
import { useCanvas } from "@/canvas/canvasStore";
import { useActivities } from "@/store/agentActivity";
import { useNodes } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { tallyAgents, workspaceNodeIds, type AgentTally } from "./agentState";

/**
 * The counts of the workspace on screen: the rail's waiting pip and the title bar's Working count read the same
 * numbers. The sessions sidebar's filters count more: every canvas of the open project and other projects' running
 * agents (sessionsView.ts). Fleets and Managers count like any agent, only while they work or wait; plain shells and
 * agents that exited never.
 */
export function useWorkspaceAgentCounts(): AgentTally {
  const nodeIds = useCanvas((s) => s.nodeIds);
  const nodes = useNodes((s) => s.nodes);
  const statuses = useStore(terminalStatusStore, (s) => s.statuses);
  const activities = useActivities();
  return tallyAgents(nodeIds, nodes, statuses, activities);
}

/** The agents at work in a workspace, on screen or not: a tab's badge. */
export function useWorkspaceWorkingAgents(workspaceId: string): number {
  const nodes = useNodes((s) => s.nodes);
  const statuses = useStore(terminalStatusStore, (s) => s.statuses);
  const activities = useActivities();
  return tallyAgents(workspaceNodeIds(nodes, workspaceId), nodes, statuses, activities).working;
}
