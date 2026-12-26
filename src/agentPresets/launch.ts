import { messages } from "@/i18n";
import { projectsOfNodes } from "@/ipc/db";
import { nodesMessages } from "@/nodes/messages";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { projectIdOf } from "@/store/places";
import { screenProjectId } from "@/store/screen";
import { hasPresets } from "@/agents/capabilities";
import { presetApplies } from "./fingerprint";
import { agentPresetsStore } from "./store";
import type { AgentPreset } from "./types";

/**
 * The project of a workspace, on screen or not: presets belong to the project (the repo), never to a folder, so that a
 * mission's worktree or a workspace started in another folder sees the same presets. With none named, the project on
 * screen; null for a workspace nothing has said the project of.
 */
export function projectOfWorkspace(workspaceId: string | null | undefined): string | null {
  return workspaceId ? projectIdOf(workspaceId) : screenProjectId();
}

/** The project of a terminal: its workspace's, else as the database knows it (a project not on screen). */
export async function projectOfNode(nodeId: string): Promise<string | null> {
  const fromWorkspace = projectOfWorkspace(nodesStore.getState().nodes[nodeId]?.workspaceId ?? null);
  if (fromWorkspace && nodesStore.getState().nodes[nodeId]) return fromWorkspace;
  const projects = await projectsOfNodes([nodeId]).catch(() => ({}) as Record<string, string>);
  return projects[nodeId] ?? null;
}

/**
 * What a terminal's launch takes of its preset: the preset, read from its project (loaded first), or `deleted` when
 * the terminal names one its project no longer has (it then launches without one, and says so). Nothing for a
 * terminal it does not apply to (`presetApplies`). Throws when its project or its presets could not be read: the
 * preset is unknown, not gone, and the terminal would start with everything (as `withAccount` waits for its account).
 */
export async function launchPresetOf(nodeId: string, payload: TerminalPayload): Promise<{ preset?: AgentPreset; deleted?: true }> {
  if (!presetApplies(payload) || !payload.presetId) return {};
  const projectId = await projectOfNode(nodeId);
  const notRead = () => new Error(messages(nodesMessages).presetsNotRead);
  if (!projectId) throw notRead();
  await agentPresetsStore.getState().load(projectId);
  if (agentPresetsStore.getState().status[projectId] !== "ready") throw notRead();
  const preset = agentPresetsStore.getState().get(projectId, payload.presetId);
  return preset ? { preset } : { deleted: true };
}

/**
 * A new terminal of `projectId` with the project's Default preset, when it has one for its CLI: an agent of a CLI that
 * takes presets, created by the user (the launch menu, a group of their own, "Add an agent"). A preset runs on one CLI:
 * the Default of another is none of this terminal's. Not a fleet's session, a Manager, a mission's agent nor a
 * sub-agent: their creators never call this, and a payload with a role or a preset already is left as it is.
 * `chosen`: a preset the user picked for it (the Presets panel), over the Default; one the project does not have
 * falls back to the Default.
 */
export async function withDefaultPreset(payload: TerminalPayload, projectId: string | null, chosen?: string): Promise<TerminalPayload> {
  if (!projectId || !hasPresets(payload.agent) || payload.role || payload.presetId) return payload;
  const presets = await agentPresetsStore.getState().load(projectId);
  const find = (id: string | null | undefined) => {
    const preset = id ? presets.presets.find((p) => p.id === id) : undefined;
    return preset?.agent === payload.agent ? preset : undefined;
  };
  const preset = find(chosen) ?? find(presets.defaultId);
  return preset ? { ...payload, presetId: preset.id } : payload;
}
