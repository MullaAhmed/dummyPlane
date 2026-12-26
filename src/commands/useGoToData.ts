import { useSubagentsByNode } from "@/agents/subagentRows";
import { useEffect, useState } from "react";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { toastError } from "@/lib/errorToast";
import { messages } from "@/i18n";
import { useStore } from "zustand";
import { canvasStore } from "@/canvas/canvasStore";
import { loadScene } from "@/canvas/sceneCache";
import { tallyAgents, workspaceNodeIds } from "@/agents/agentState";
import { useActivities } from "@/store/agentActivity";
import { useNodes } from "@/store/nodes";
import { useProjects } from "@/store/projects";
import { terminalStatusStore } from "@/store/terminalStatus";
import { isLibrary, isOutput, useWorkspaces } from "@/store/workspaces";
import { commandsMessages } from "./messages";
import { goToItems, type GoToItem } from "./goTo";

/**
 * The items of "Go to" for the palette that just opened: the scene on screen as it is, the other workspaces' scenes read by
 * the scene cache (one SQLite read per workspace and session); their lines
 * come as they are read. An unreadable scene leaves its items out.
 */
export function useGoToData(): { items: GoToItem[]; loading: boolean } {
  const view = useProjects((s) => s.view);
  const projects = useProjects((s) => s.projects);
  const activeProjectId = useProjects((s) => s.activeId);
  const workspaces = useWorkspaces((s) => s.workspaces);
  const activeWorkspaceId = useWorkspaces((s) => s.activeId);
  const closed = useWorkspaces((s) => s.closed);
  const nodes = useNodes((s) => s.nodes);
  const statuses = useStore(terminalStatusStore, (s) => s.statuses);
  const activities = useActivities();
  const subagents = useSubagentsByNode();
  const [scenes, setScenes] = useState<Record<string, readonly ExcalidrawElement[]>>({});
  const home = view !== "project";

  useEffect(() => {
    if (home) return;
    let alive = true;
    const keep = (id: string, elements: readonly ExcalidrawElement[]) => alive && setScenes((s) => ({ ...s, [id]: elements }));
    const api = canvasStore.getState().api;
    for (const workspace of workspaces) {
      // An output's tab has no scene of its own: the output is a node of its canvas. Nor has the Library's.
      if (isOutput(workspace) || isLibrary(workspace)) {
        keep(workspace.id, []);
        continue;
      }
      if (workspace.id === activeWorkspaceId && api) {
        keep(workspace.id, api.getSceneElements());
        continue;
      }
      loadScene(workspace.id).then(
        (scene) => keep(workspace.id, scene.initialData.elements ?? []),
        () => {
          if (!alive) return;
          toastError(messages(commandsMessages).goTo.unreadable(workspace.name));
          keep(workspace.id, []);
        },
      );
    }
    return () => {
      alive = false;
    };
  }, [home, workspaces, activeWorkspaceId]);

  // A workspace's "N working": its agents at work, as its tab's badge counts them.
  const working = Object.fromEntries(workspaces.map((w) => [w.id, tallyAgents(workspaceNodeIds(nodes, w.id), nodes, statuses, activities, subagents).working]));
  // At home no project is open, even if "All projects…" kept the last one's id.
  const items = goToItems({ home, projects, activeProjectId: home ? null : activeProjectId, workspaces, closed, activeWorkspaceId, scenes, nodes, working });
  return { items, loading: !home && workspaces.some((w) => !(w.id in scenes)) };
}
