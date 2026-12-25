import { useEffect, useMemo } from "react";
import { useStore } from "zustand";
import { useCanvas } from "@/canvas/canvasStore";
import { loadScene } from "@/canvas/sceneCache";
import { useActivities } from "@/store/agentActivity";
import { nodesStore, useNodes } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { isCanvas, isOutput, useWorkspaces, type Workspace } from "@/store/workspaces";
import type { PanelFilter } from "./agentsView";
import { sessionsTree, type SessionsTree } from "./sessionsView";
import { useSubagentsByNode } from "./subagentRows";

/** The canvas whose scene is on screen: the active tab, an output's canvas, else the last canvas shown (a Code or Notes tab keeps it). */
function sceneWorkspaceOf(workspaces: readonly Workspace[], activeId: string | null, lastCanvasId: string | null): string | null {
  const active = workspaces.find((w) => w.id === activeId);
  if (isCanvas(active)) return active.id;
  if (isOutput(active)) return active.output.canvasId;
  return lastCanvasId;
}

/**
 * What the dropdown lists, read from the stores: the open project's canvases, the scene on screen as it stands, the
 * others as the scene cache reads them once a session, as "Go to" does.
 */
export function useSessions(filter: PanelFilter, query: string): SessionsTree {
  const workspaces = useWorkspaces((s) => s.workspaces);
  const activeId = useWorkspaces((s) => s.activeId);
  const lastCanvasId = useWorkspaces((s) => s.lastCanvasId);
  const sceneNodeIds = useCanvas((s) => s.nodeIds);
  const frames = useCanvas((s) => s.frames);
  const nodes = useNodes((s) => s.nodes);
  const statuses = useStore(terminalStatusStore, (s) => s.statuses);
  const activities = useActivities();
  const subagents = useSubagentsByNode();
  // Off the canvas (a Code, Memory, Settings or output tab) its scene is taken down: its agents list with their canvas.
  const taken = sceneNodeIds.length === 0 && !isCanvas(workspaces.find((w) => w.id === activeId));
  const sceneWorkspaceId = taken ? null : sceneWorkspaceOf(workspaces, activeId, lastCanvasId);

  // The other canvases' nodes come into memory with their scene, as the palette's "Go to" reads them.
  useEffect(() => {
    for (const workspace of workspaces) {
      if (!isCanvas(workspace) || workspace.id === sceneWorkspaceId) continue;
      loadScene(workspace.id).catch((error: unknown) => console.warn(`agents panel: ${workspace.name} not read`, error));
    }
  }, [workspaces, sceneWorkspaceId]);

  return useMemo(
    () =>
      sessionsTree({
        workspaces,
        sceneWorkspaceId,
        sceneNodeIds,
        frames,
        nodes,
        isClosed: (id) => nodesStore.getState().isClosed(id),
        statuses,
        activities,
        subagents,
        filter,
        query,
      }),
    [workspaces, sceneWorkspaceId, sceneNodeIds, frames, nodes, statuses, activities, subagents, filter, query],
  );
}
