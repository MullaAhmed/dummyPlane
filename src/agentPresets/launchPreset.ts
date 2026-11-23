import { arriveLaunched } from "@/agents/arrivals";
import { defaultLaunchOptions, launchAgent } from "@/agents/launchAgent";
import { sceneOf, viewportCenter } from "@/agents/placement";
import type { Point } from "@/agents/terminals";
import { canvasStore } from "@/canvas/canvasStore";
import { messages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { currentWorkArea } from "@/shell/lane";
import { isCanvas, workspacesStore } from "@/store/workspaces";
import { agentPresetsMessages } from "./messages";

/** Whether a canvas is on screen: a preset starts an agent there only. */
export function canvasShown(): boolean {
  const { workspaces, activeId } = workspacesStore.getState();
  return isCanvas(workspaces.find((w) => w.id === activeId));
}

/**
 * A Claude agent started from the preset `presetId`, on the canvas on screen: at the window point `client` (where it
 * was dropped), else in the middle of the work area, clear of the open lane. The person asked for it: it takes the
 * keyboard and arrives in place, like any launch from the rail (`launchAt`). A preset the repo no longer has gives the
 * repo's Default (`withDefaultPreset`).
 */
export function launchPresetAt(presetId: string, client?: Point): Promise<string | null> {
  if (!canvasShown()) return Promise.resolve(null);
  const view = canvasStore.getState().view;
  const center = client ? sceneOf(client, view) : viewportCenter(view, currentWorkArea());
  const t = messages(agentPresetsMessages).panel;
  return launchAgent("claude", defaultLaunchOptions(), center, presetId)
    .then((nodeId) => {
      arriveLaunched(nodeId);
      return nodeId;
    })
    .catch((error: unknown) => {
      toastError(t.launchFailed, { error, next: t.launchNext });
      return null;
    });
}
