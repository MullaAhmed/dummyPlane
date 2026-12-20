import { openAgent, type OpenAgent } from "@/agents/waitingAgents";
import { goToAgent } from "@/commands/goToRun";
import { projectsOfNodes } from "@/ipc/db";
import { projectsStore } from "@/store/projects";
import { workspaceProjectsStore } from "@/store/workspaceProjects";
import { goToPlane } from "./go";

/**
 * A click on an agent's alert outside the panel (the Windows notification, the corner widget, the title bar's chip):
 * an agent of the project on screen is reached where it is; another project's, or any from the home screen, has its
 * project opened first (`goToPlane`). Rust names the project the map does not know yet.
 */
export async function reachAgent(agent: OpenAgent) {
  if (projectsStore.getState().view === "project" && openAgent(agent.id)) return goToAgent(agent);
  const projectId = workspaceProjectsStore.getState().projectOf[agent.workspaceId] ?? (await projectsOfNodes([agent.id]).catch(() => ({}) as Record<string, string>))[agent.id] ?? null;
  await goToPlane({ projectId, workspaceId: agent.workspaceId, nodeId: agent.id }, agent.name);
}
