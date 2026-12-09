import { agentInstalled } from "@/agents/agentsStore";
import { arriveLaunched } from "@/agents/arrivals";
import { AGENTS } from "@/agents/catalog";
import { defaultLaunchOptions, launchAgent } from "@/agents/launchAgent";
import { sceneOf, viewportCenter } from "@/agents/placement";
import type { Point } from "@/agents/terminals";
import { canvasStore } from "@/canvas/canvasStore";
import { messages } from "@/i18n";
import type { AgentId } from "@/ipc/pty";
import { toastError } from "@/lib/errorToast";
import { currentWorkArea } from "@/shell/lane";
import { isCanvas, workspacesStore } from "@/store/workspaces";
import { agentPresetsMessages } from "./messages";
import { findLoadedPreset } from "./store";

/** Whether a canvas is on screen: a preset starts an agent there only. */
export function canvasShown(): boolean {
  const { workspaces, activeId } = workspacesStore.getState();
  return isCanvas(workspaces.find((w) => w.id === activeId));
}

/** The CLI a preset runs: its own, Claude for a preset the repo no longer has (it gives the repo's Default). */
export function presetAgentOf(presetId: string): AgentId {
  return findLoadedPreset(presetId)?.agent ?? "claude";
}

/**
 * An agent of the preset's own CLI started from the preset `presetId`, on the canvas on screen: at the window point
 * `client` (where it was dropped), else in the middle of the work area, clear of the open lane. The person asked for it:
 * it takes the keyboard and arrives in place, like any launch from the rail (`launchAt`). A preset the repo no longer
 * has gives the repo's Default (`withDefaultPreset`). Nothing starts, and the toast says why, when its CLI is not
 * installed: a preset must never start another CLI, nor a shell that says "command not found".
 */
export async function launchPresetAt(presetId: string, client?: Point): Promise<string | null> {
  if (!canvasShown()) return null;
  const view = canvasStore.getState().view;
  const center = client ? sceneOf(client, view) : viewportCenter(view, currentWorkArea());
  const t = messages(agentPresetsMessages).panel;
  const agent = presetAgentOf(presetId);
  if (!(await agentInstalled(agent).catch(() => false))) {
    toastError(t.notInstalledTitle(AGENTS[agent].label), { next: t.notInstalledNext });
    return null;
  }
  try {
    const nodeId = await launchAgent(agent, defaultLaunchOptions(), center, presetId);
    arriveLaunched(nodeId);
    return nodeId;
  } catch (error) {
    toastError(t.launchFailed, { error, next: t.launchNext });
    return null;
  }
}
