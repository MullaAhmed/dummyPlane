import { useEffect, useMemo } from "react";
import { useStore } from "zustand";
import { elsewhereProjects, sessionsTree, type SessionRow } from "@/agents/sessionsView";
import { lookUpProjects } from "@/agents/waitingElsewhere";
import type { AgentId } from "@/ipc/pty";
import { useActivities } from "@/store/agentActivity";
import { nodesStore, useNodes, type NodeRecord } from "@/store/nodes";
import { useProjects } from "@/store/projects";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspaceProjectsStore } from "@/store/workspaceProjects";
import { useWorkspaces } from "@/store/workspaces";
import { useElsewhereLinks } from "./links";
import { linkableElsewhere } from "./standing";

/** Another tab of the project, or another project, with an agent "+ Link" can link to. */
export interface FarPlace {
  id: string;
  kind: "tab" | "project";
  name: string;
  agents: { id: string; name: string; agent: AgentId; linked: boolean }[];
}

const NO_NODES: Readonly<Record<string, NodeRecord>> = {};

/**
 * The agents elsewhere that the agent `linking` can be linked to, by tab, then by project: the Agents panel's own
 * reading of them (`sessionsView`), less those that take no message now (`linkableElsewhere`). An agent's process starts
 * only once its project was opened, so an agent of a project not opened since the app started is not among them.
 * `linking` null: none, and nothing is followed.
 */
export function useFarPlaces(linking: string | null): FarPlace[] {
  const on = linking !== null;
  const nodes = useNodes((s) => (on ? s.nodes : NO_NODES));
  const statuses = useStore(terminalStatusStore, (s) => s.statuses);
  const activities = useActivities();
  const projects = useProjects((s) => s.projects);
  const workspaces = useWorkspaces((s) => s.workspaces);
  const projectOf = useStore(workspaceProjectsStore, (s) => s.projectOf);
  const links = useElsewhereLinks();
  const { places, unplaced } = useMemo(() => {
    const own = linking === null ? undefined : nodes[linking]?.workspaceId;
    if (linking === null || own === undefined) return { places: [], unplaced: [] };
    const read = { workspaces, nodes, isClosed: (id: string) => nodesStore.getState().isClosed(id), statuses, activities, filter: "all", query: "" } as const;
    const linked = new Set(links.flatMap(({ ends: [a, b] }) => (a.nodeId === linking ? [b.nodeId] : b.nodeId === linking ? [a.nodeId] : [])));
    const agents = (rows: readonly SessionRow[]): FarPlace["agents"] =>
      rows.filter((row) => !row.fleet && linkableElsewhere(row.id)).map(({ id, name, agent }) => ({ id, name, agent, linked: linked.has(id) }));
    const others = sessionsTree({ ...read, sceneWorkspaceId: own, sceneNodeIds: [], frames: [] }).others;
    const tabs = workspaces.map((w): FarPlace => ({ id: w.id, kind: "tab", name: w.name, agents: agents(others.filter((row) => row.workspaceId === w.id)) }));
    const elsewhere = elsewhereProjects({ ...read, projects, openProjectId: projectOf[own] ?? null, projectOf });
    const away = elsewhere.projects.map((p): FarPlace => ({ id: p.id, kind: "project", name: p.name, agents: agents(p.rows) }));
    return { places: [...tabs, ...away].filter((place) => place.agents.length > 0), unplaced: elsewhere.unplaced };
  }, [linking, nodes, statuses, activities, projects, workspaces, projectOf, links]);
  const ask = unplaced.map((a) => a.id).join();
  useEffect(() => {
    if (ask) lookUpProjects(unplaced);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the ids say when to ask again
  }, [ask]);
  return places;
}
