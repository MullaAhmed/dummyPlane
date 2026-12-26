import { projectsStore, type ProjectsView } from "./projects";
import { isCanvas, workspacesStore, type Workspace } from "./workspaces";

/*
 * What the window shows: the one way to ask. For what is about the screen: where the person's own new agent goes, what a
 * key acts on, whether a card can be scrolled to. What acts on an agent, a card or a canvas asks `./places` with its id
 * instead, for it may be of a project the window does not show. `screen.reach.test.ts` lists who may ask, and why.
 */

/** The tab in front, of whatever kind; null while there is none. */
export const screenTabId = (): string | null => workspacesStore.getState().activeId;

/** The tab in front, whole. */
export function screenTab(): Workspace | undefined {
  const { workspaces, activeId } = workspacesStore.getState();
  return workspaces.find((w) => w.id === activeId);
}

/** The tabs of the project in the window. */
export const screenWorkspaces = (): readonly Workspace[] => workspacesStore.getState().workspaces;

/** The canvas in front; null under a code, notes, settings or output's tab. */
export function screenCanvasId(): string | null {
  const tab = screenTab();
  return isCanvas(tab) ? tab.id : null;
}

/** The project whose tabs are in the window; null before one is opened. */
export const screenProjectId = (): string | null => workspacesStore.getState().projectId;

/** The project opened last, shown or behind the home screen; null once it was closed. It is set when its canvases are read, a moment after `screenProjectId`. */
export const openedProjectId = (): string | null => projectsStore.getState().activeId;

/** Whether the tabs of the project in the window are read. */
export const screenReady = (): boolean => workspacesStore.getState().status === "ready";

/** The canvas last in front, while another kind of tab is; the one in front else. */
export const screenLastCanvasId = (): string | null => workspacesStore.getState().lastCanvasId;

/** Whether the window shows a project, the home screen, or neither yet. */
export const screenView = (): ProjectsView => projectsStore.getState().view;

/** Whether `workspaceId` is the tab in front. */
export const isOnScreen = (workspaceId: string | null | undefined): boolean => !!workspaceId && screenTabId() === workspaceId;
