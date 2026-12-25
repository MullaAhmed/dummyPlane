import { useEffect, useMemo, useState } from "react";
import { useStore } from "zustand";
import { useCanvas } from "@/canvas/canvasStore";
import { loadScene } from "@/canvas/sceneCache";
import { useActivities } from "@/store/agentActivity";
import { nodesStore, useNodes } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { isCanvas, isOutput, useWorkspaces, type Workspace } from "@/store/workspaces";
import type { PanelFilter } from "./agentsView";
import { canvasAgentsStore, readCanvasAgents, withUnreadAgents } from "./canvasAgents";
import { sessionsTree, type SessionsTree } from "./sessionsView";
import { useSubagentsByNode } from "./subagentRows";

/** The canvas whose scene is on screen: the active tab, an output's canvas, else the last canvas shown (a Code or Notes tab keeps it). */
function sceneWorkspaceOf(workspaces: readonly Workspace[], activeId: string | null, lastCanvasId: string | null): string | null {
  const active = workspaces.find((w) => w.id === activeId);
  if (isCanvas(active)) return active.id;
  if (isOutput(active)) return active.output.canvasId;
  return lastCanvasId;
}

/** How long the canvas on screen has stood before the title bar's figure reads the others. */
export const OTHERS_AFTER_MS = 3000;
/** With no canvas on screen (the app opened on Settings, say), how long the figure waits. */
export const OTHERS_AT_LATEST_MS = 10_000;
/** The longest an idle moment is waited for past that. */
const IDLE_LIMIT_MS = 5000;

/**
 * True once the app's start is over, the first canvas drawn and an idle moment found: reading a canvas is a database
 * read and a scene to lay out, which must not stand before the first one. From then on it stays true.
 */
let started = false;
function useStarted(wanted: boolean): boolean {
  const [over, setOver] = useState(started);
  const drawn = useCanvas((s) => s.api !== null);
  useEffect(() => {
    if (over || !wanted) return;
    let idle: number | undefined;
    const end = () => {
      started = true;
      setOver(true);
    };
    const timer = setTimeout(
      () => {
        if (typeof requestIdleCallback === "function") idle = requestIdleCallback(end, { timeout: IDLE_LIMIT_MS });
        else end();
      },
      drawn ? OTHERS_AFTER_MS : OTHERS_AT_LATEST_MS,
    );
    return () => {
      clearTimeout(timer);
      if (idle !== undefined) cancelIdleCallback(idle);
    };
  }, [over, wanted, drawn]);
  return over;
}

/** For the tests: the app starts again. */
export function forgetStarted() {
  started = false;
}

/**
 * What the dropdown lists, read from the stores: the open project's canvases, the scene on screen as it stands, the
 * others as the scene cache reads them once a session, as "Go to" does. `atRest`, for what nobody asked to see (the title
 * bar's figure): not before the app's start is over, and of the others only their agents' rows (`./canvasAgents`), never
 * a scene. The panel, opened by hand, reads the scenes at once.
 */
export function useSessions(filter: PanelFilter, query: string, { atRest = false } = {}): SessionsTree {
  const over = useStarted(atRest);
  const read = over || !atRest;
  const workspaces = useWorkspaces((s) => s.workspaces);
  const activeId = useWorkspaces((s) => s.activeId);
  const lastCanvasId = useWorkspaces((s) => s.lastCanvasId);
  const sceneNodeIds = useCanvas((s) => s.nodeIds);
  const frames = useCanvas((s) => s.frames);
  const held = useNodes((s) => s.nodes);
  const unread = useStore(canvasAgentsStore, (s) => s.byProject);
  const statuses = useStore(terminalStatusStore, (s) => s.statuses);
  const activities = useActivities();
  const subagents = useSubagentsByNode();
  // Off the canvas (a Code, Memory, Settings or output tab) its scene is taken down: its agents list with their canvas.
  const taken = sceneNodeIds.length === 0 && !isCanvas(workspaces.find((w) => w.id === activeId));
  const sceneWorkspaceId = taken ? null : sceneWorkspaceOf(workspaces, activeId, lastCanvasId);

  const nodes = useMemo(() => withUnreadAgents(held, unread), [held, unread]);

  useEffect(() => {
    if (!read) return;
    const failed = (what: string) => (error: unknown) => console.warn(`agents panel: ${what} not read`, error);
    const others = workspaces.filter((w) => isCanvas(w) && w.id !== sceneWorkspaceId);
    if (atRest) {
      const project = workspaces[0]?.projectId;
      if (project !== undefined) readCanvasAgents(project).catch(failed("the other canvases"));
      return;
    }
    for (const workspace of others) loadScene(workspace.id).catch(failed(workspace.name));
  }, [read, atRest, workspaces, sceneWorkspaceId]);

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
