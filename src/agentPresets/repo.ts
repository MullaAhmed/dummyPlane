import { nodesStore } from "@/store/nodes";
import { projectOfNode, projectOfWorkspace } from "./launch";
import { agentPresetsStore } from "./store";
import type { ProjectPresets } from "./types";

/**
 * The presets of the project `nodeId` belongs to, as the app holds them now: nothing is read for it. A launch asks
 * nothing of the presets of a terminal that has none (card 2's rule), and this is what it may still know of its repo:
 * undefined for a repo with none, one not loaded yet this run, or a node of no project.
 */
export function loadedPresetsOfRepo(nodeId: string): ProjectPresets | undefined {
  const projectId = projectOfWorkspace(nodesStore.getState().nodes[nodeId]?.workspaceId ?? null);
  if (!projectId || agentPresetsStore.getState().status[projectId] !== "ready") return undefined;
  const presets = agentPresetsStore.getState().byProject[projectId];
  return presets && presets.presets.length > 0 ? presets : undefined;
}

/**
 * The presets of the project `nodeId` belongs to, read now (a preset made a minute ago counts), when it has some:
 * undefined for a repo with none, a node of no project, or presets that could not be read. What reads this goes on as
 * it did before presets in all three cases (spawn_agent's description and handler).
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

/** A preset of `presets` by the name an agent gave it, as spawn_agent and a Fleet's plan read one: case and spaces at its ends aside. */
export function presetNamed<P extends { name: string }>(presets: readonly P[], name: string): P | undefined {
  const wanted = name.trim().toLowerCase();
  return presets.find((p) => p.name.trim().toLowerCase() === wanted);
}

/**
 * Whether the presets of `nodeId`'s project could not be read, rather than the repo having none: what a refusal of a
 * named preset says (`presetsOfRepo` answers undefined for both).
 */
export async function presetsUnread(nodeId: string): Promise<boolean> {
  try {
    const projectId = await projectOfNode(nodeId);
    return projectId !== null && agentPresetsStore.getState().status[projectId] === "error";
  } catch {
    return true;
  }
}
