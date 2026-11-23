import { projectOfNode } from "./launch";
import { agentPresetsStore } from "./store";
import type { ProjectPresets } from "./types";

/**
 * The presets of the project `nodeId` belongs to, read now (a preset made a minute ago counts), when it has some:
 * undefined for a repo with none, a node of no project, or presets that could not be read. What reads this goes on as
 * it did before presets in all three cases (spawn_agent's description, a session's prompt).
 */
export async function presetsOfRepo(nodeId: string): Promise<ProjectPresets | undefined> {
  try {
    const projectId = await projectOfNode(nodeId);
    if (!projectId) return undefined;
    await agentPresetsStore.getState().load(projectId);
    if (agentPresetsStore.getState().status[projectId] !== "ready") return undefined;
    const presets = agentPresetsStore.getState().byProject[projectId];
    return presets && presets.presets.length > 0 ? presets : undefined;
  } catch {
    return undefined;
  }
}
