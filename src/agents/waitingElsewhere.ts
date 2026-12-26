import { useEffect, useMemo } from "react";
import { useStore } from "zustand";
import { projectsOfNodes, type Project } from "@/ipc/db";
import { useActivities } from "@/store/agentActivity";
import { useNodes, type NodeRecord } from "@/store/nodes";
import { screenProjectId, screenView, screenWorkspaces } from "@/store/screen";
import { projectsStore, useProjects } from "@/store/projects";
import { terminalStatusStore } from "@/store/terminalStatus";
import { rememberWorkspaceProjects, workspaceProjectsStore } from "@/store/workspaceProjects";
import { useWorkspaces } from "@/store/workspaces";
import { canvasAgentsStore, withUnreadAgents } from "./canvasAgents";
import { waitingAgents, type WaitingAgent } from "./waitingAgents";

/** An agent waiting for the user's answer in a project not on screen. */
export interface ElsewhereAgent extends WaitingAgent {
  /** Its project; null until Rust says which (a workspace read before the map was installed). */
  projectId: string | null;
  /** Its project's name, as the picker shows it; null while its project is not known. */
  projectName: string | null;
}

export interface ElsewhereInput {
  nodes: Readonly<Record<string, NodeRecord>>;
  statuses: Readonly<Record<string, { state: string } | undefined>>;
  activities: Parameters<typeof waitingAgents>[3];
  /** The project on screen; null on the home screen, where every agent is elsewhere. */
  openProjectId: string | null;
  /** The workspaces of the project on screen: the bottom-left notice lists their agents. Empty on the home screen. */
  openWorkspaceIds: readonly string[];
  /** The project of each workspace read this run (`workspaceProjectsStore`). */
  projectOf: Readonly<Record<string, string>>;
  projects: readonly Project[];
}

/**
 * The agents waiting outside the project on screen, the one waiting longest first: what the bottom-left notice
 * (`useWaitingAgents`, the open project's workspaces) leaves out, so every agent that waits shows in one of the two.
 * A workspace whose project is the open one counts as open while its tabs are still read, so the project just
 * opened never flashes its own agents here.
 */
export function waitingElsewhere({ nodes, statuses, activities, openProjectId, openWorkspaceIds, projectOf, projects }: ElsewhereInput): ElsewhereAgent[] {
  const open = new Set(openWorkspaceIds);
  const elsewhere = new Set<string>();
  for (const record of Object.values(nodes)) {
    const { workspaceId } = record;
    if (open.has(workspaceId)) continue;
    if (openProjectId !== null && projectOf[workspaceId] === openProjectId) continue;
    elsewhere.add(workspaceId);
  }
  return waitingAgents([...elsewhere], nodes, statuses, activities).map((agent) => {
    const projectId = projectOf[agent.workspaceId] ?? null;
    return { ...agent, projectId, projectName: projects.find((p) => p.id === projectId)?.name ?? null };
  });
}

/**
 * The name of `workspaceId`'s project when that is not the one on screen, for an alert to say; null for the open
 * project's, and for one not known. On the home screen every project's is said.
 */
export function otherProjectName(workspaceId: string): string | null {
  const view = screenView();
  const projects = projectsStore.getState().projects;
  const open = screenProjectId();
  const workspaces = screenWorkspaces();
  if (view === "project" && workspaces.some((w) => w.id === workspaceId)) return null;
  const projectId = workspaceProjectsStore.getState().projectOf[workspaceId];
  if (!projectId || (view === "project" && projectId === open)) return null;
  return projects.find((p) => p.id === projectId)?.name ?? null;
}

/** Agents already asked of Rust for their project: a row whose answer is pending is not asked again. */
const asked = new Set<string>();

/** Asks Rust the project of `agents` it is not known for, and keeps their workspaces' answers in the map. */
export function lookUpProjects(agents: readonly Pick<ElsewhereAgent, "id" | "workspaceId" | "projectId">[]) {
  const unknown = agents.filter((a) => a.projectId === null && !asked.has(a.id));
  if (unknown.length === 0) return;
  for (const agent of unknown) asked.add(agent.id);
  projectsOfNodes(unknown.map((a) => a.id))
    .then((found) => rememberWorkspaceProjects(unknown.flatMap((a) => (found[a.id] ? [[a.workspaceId, found[a.id]] as const] : []))))
    .catch((error: unknown) => console.warn("projects of waiting agents not read", error))
    // A node not saved yet is not found: the next change of the list asks again.
    .finally(() => unknown.forEach((a) => asked.delete(a.id)));
}

/** The agents waiting outside the project on screen (`waitingElsewhere`), every project's, the home screen's included. */
export function useWaitingElsewhere(): ElsewhereAgent[] {
  const held = useNodes((s) => s.nodes);
  const unread = useStore(canvasAgentsStore, (s) => s.byProject);
  const nodes = useMemo(() => withUnreadAgents(held, unread), [held, unread]);
  const statuses = useStore(terminalStatusStore, (s) => s.statuses);
  const activities = useActivities();
  const inProject = useProjects((s) => s.view === "project");
  const projects = useProjects((s) => s.projects);
  const openProjectId = useWorkspaces((s) => s.projectId);
  const workspaces = useWorkspaces((s) => s.workspaces);
  const projectOf = useStore(workspaceProjectsStore, (s) => s.projectOf);
  const agents = useMemo(
    () =>
      waitingElsewhere({
        nodes,
        statuses,
        activities,
        openProjectId: inProject ? openProjectId : null,
        openWorkspaceIds: inProject ? workspaces.map((w) => w.id) : [],
        projectOf,
        projects,
      }),
    [nodes, statuses, activities, inProject, openProjectId, workspaces, projectOf, projects],
  );
  useEffect(() => lookUpProjects(agents), [agents]);
  return agents;
}
