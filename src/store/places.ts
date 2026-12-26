import type { ClosedCanvas } from "./closedCanvases";
import { projectsStore } from "./projects";
import { workspaceProjectsStore } from "./workspaceProjects";
import { findWorkspace, isCanvas, workspacesStore, type Workspace } from "./workspaces";

/*
 * Where an agent, a card or a canvas is, whichever project the window shows. What acts on one of them asks here, by its
 * canvas's id or its project's; what is about the screen itself asks `./screen`. An agent of a project not shown goes on
 * running and is acted on from anywhere (a chat page in a browser, the Agents panel): reading the screen for it would do
 * the act in the wrong project's folder, with the wrong project's rules.
 */

/** The tab `workspaceId`, of any project read this run. */
export const workspaceOf = (workspaceId: string | null | undefined): Workspace | undefined => findWorkspace(workspacesStore.getState(), workspaceId);

/** The project of canvas `workspaceId`; null when nothing has said it this run. */
export function projectIdOf(workspaceId: string | null | undefined): string | null {
  if (!workspaceId) return null;
  return workspaceOf(workspaceId)?.projectId ?? workspaceProjectsStore.getState().projectOf[workspaceId] ?? null;
}

/** The folder of project `projectId`; empty when it is unknown. */
export const projectPathOf = (projectId: string | null | undefined): string => projectsStore.getState().projects.find((p) => p.id === projectId)?.path ?? "";

/** The tabs of project `projectId`, in their order; none for one not read this run (`holdProject`). */
export function workspacesOfProject(projectId: string | null | undefined): readonly Workspace[] {
  if (!projectId) return [];
  const { projectId: shown, workspaces, held, status } = workspacesStore.getState();
  // While it opens, its list on screen is empty still: what was held of it stands until then.
  if (shown === projectId && (status === "ready" || !held[projectId])) return workspaces;
  return held[projectId]?.workspaces ?? [];
}

/** The tabs of the project canvas `workspaceId` is of. */
export function workspacesBeside(workspaceId: string): readonly Workspace[] {
  const projectId = projectIdOf(workspaceId);
  return workspacesOfProject(projectId).filter((w) => w.projectId === projectId);
}

/** The canvases of project `projectId`, without its code, notes, settings and outputs' tabs. */
export const canvasesOfProject = (projectId: string | null | undefined) => workspacesOfProject(projectId).filter(isCanvas);

/** The tabs of every project read this run, the one on screen first. */
export function everyWorkspace(): Workspace[] {
  const { workspaces, held, projectId } = workspacesStore.getState();
  return [...workspaces, ...Object.entries(held).flatMap(([id, project]) => (id === projectId && workspaces.length > 0 ? [] : project.workspaces))];
}

/** The closed canvases of every project read this run, the one on screen first. */
export function everyClosedCanvas(): ClosedCanvas[] {
  const { closed, held } = workspacesStore.getState();
  return [...closed, ...Object.values(held).flatMap((project) => project.closed)];
}

/** The project of closed canvas `workspaceId`, of those read this run. */
export function projectOfClosed(workspaceId: string): string | null {
  const { closed, held, projectId } = workspacesStore.getState();
  if (closed.some((canvas) => canvas.id === workspaceId)) return projectId;
  return Object.entries(held).find(([, project]) => project.closed.some((canvas) => canvas.id === workspaceId))?.[0] ?? null;
}

/** The canvas last on screen in project `projectId`, when one was. */
export function lastCanvasOf(projectId: string | null): string | null {
  const { projectId: shown, lastCanvasId, held } = workspacesStore.getState();
  return projectId === null ? null : shown === projectId ? lastCanvasId : (held[projectId]?.lastCanvasId ?? null);
}

/** Reads the canvases of project `projectId`, closed ones too, without showing it. */
export const holdProject = (projectId: string): Promise<void> => workspacesStore.getState().hold(projectId);

/** Reads every project whose folder is there (`holdProject`); one that cannot be read is said in the console and left out. */
export async function holdEveryProject(): Promise<void> {
  const there = projectsStore.getState().projects.filter((project) => !project.missing);
  await Promise.all(there.map(({ id }) => holdProject(id).catch((error: unknown) => console.warn("a project's canvases were not read", error))));
}
