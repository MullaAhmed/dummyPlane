import type { Project } from "@/ipc/db";
import { projectsStore } from "@/store/projects";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import type { IpcAnswers } from "../mocks/ipc";
import { PROJECT_ID, WORKSPACE_ID } from "./names";

const HOUR = 3_600_000;

/** The three example projects of the home screen: the first open, with agents live. */
export function exampleProjects(now = Date.now()): Project[] {
  return [
    { id: PROJECT_ID, name: "example-project", path: "D:/Projects/example-project", position: 0, lastOpenedAt: now - HOUR / 3, workspaceCount: 3, missing: false, liveAgents: 3, liveAgentIds: ["t-hulk", "t-thor", "t-wanda"] },
    { id: "p-dummyplane", name: "dummyPlane", path: "D:/Projects/dummyPlane", position: 1, lastOpenedAt: now - 3 * HOUR, workspaceCount: 2, missing: false, liveAgents: 2, liveAgentIds: ["t-loki", "t-sif"] },
    { id: "p-example-index", name: "example-index", path: "D:/Projects/example-index", position: 2, lastOpenedAt: now - 72 * HOUR, workspaceCount: 1, missing: false, liveAgents: 0, liveAgentIds: [] },
  ];
}

/** The open project's workspaces: one canvas unless a story gives more. */
export const EXAMPLE_WORKSPACES: Workspace[] = [{ id: WORKSPACE_ID, projectId: PROJECT_ID, name: "Workspace 1", position: 0, pantheon: null, kind: "canvas", folder: null }];

/**
 * The projects (home screen, project switcher) and, when `open` names one, that project open on its workspaces, the
 * first on screen. The same lists answer `list_projects` and `list_workspaces`.
 */
export function seedProjects(projects: Project[], options: { open?: string | null; workspaces?: Workspace[] } = {}): IpcAnswers {
  const workspaces = options.workspaces ?? EXAMPLE_WORKSPACES;
  const open = options.open ?? null;
  projectsStore.setState({ projects, activeId: open, view: open ? "project" : "home" });
  if (open) workspacesStore.setState({ projectId: open, workspaces, activeId: workspaces[0]?.id ?? null, lastCanvasId: workspaces[0]?.id ?? null, status: "ready" });
  return { list_projects: projects, list_workspaces: workspaces };
}
