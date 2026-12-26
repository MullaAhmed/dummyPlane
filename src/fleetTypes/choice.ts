import { useEffect } from "react";
import { projectOfWorkspace } from "@/agentPresets/launch";
import { screenProjectId, screenTabId, screenWorkspaces } from "@/store/screen";
import { useWorkspaces } from "@/store/workspaces";
import { fleetTypesStore, useFleetTypes } from "./store";
import type { FleetType } from "./types";

const NO_TYPES: readonly FleetType[] = [];

/**
 * The type a new fleet of `workspaceId` is stored with: `id` when the workspace's project has a fleet type of that id,
 * else nothing, and the fleet is Generic (docs/design/fleets.md). A type the project no longer has (a deleted one, a team
 * preset saved in another project) and a project whose types could not be read both answer nothing: an id the project
 * cannot vouch for is never stored. The project is the one the agent presets use (`projectOfWorkspace`), and the types
 * are read first.
 */
export async function fleetTypeIdFor(workspaceId: string | null, id: string | undefined): Promise<string | undefined> {
  const wanted = id?.trim();
  if (!wanted) return undefined;
  const projectId = projectOfWorkspace(workspaceId);
  if (!projectId) return undefined;
  await fleetTypesStore.getState().load(projectId);
  return fleetTypesStore.getState().get(projectId, wanted) ? wanted : undefined;
}

/**
 * The fleet types a person may pick for a new fleet in the shown workspace, in the repo's order, Generic apart (it is
 * always there and is no stored type): none while they are not read, or when the read failed, or when the repo has none.
 * With none, the menus and the palette offer no choice. The project is the one `fleetTypeIdFor` checks a pick against;
 * the types are read once it is known (a read that failed is tried again by the next mount).
 */
export function useFleetTypeChoices(): readonly FleetType[] {
  const projectId = useWorkspaces((s) => (s.activeId ? (s.workspaces.find((w) => w.id === s.activeId)?.projectId ?? null) : s.projectId));
  useEffect(() => {
    if (projectId) void fleetTypesStore.getState().load(projectId);
  }, [projectId]);
  return useFleetTypes((s) => (projectId && s.status[projectId] === "ready" ? s.byProject[projectId]?.types : undefined) ?? NO_TYPES);
}

/** The project of the shown workspace: the one `useFleetTypeChoices` reads, outside a component. */
function shownProject(): string | null {
  const activeId = screenTabId();
  const workspaces = screenWorkspaces();
  const projectId = screenProjectId();
  return activeId ? (workspaces.find((w) => w.id === activeId)?.projectId ?? null) : projectId;
}

/** `useFleetTypeChoices` outside a component (the radial ring's level): the types of the shown project, none while they are not read. */
export function fleetTypeChoicesNow(): readonly FleetType[] {
  const projectId = shownProject();
  const state = fleetTypesStore.getState();
  return (projectId && state.status[projectId] === "ready" ? state.byProject[projectId]?.types : undefined) ?? NO_TYPES;
}

/** Whether the shown project's types are still being read: what a ring's Fleet lists is not final until they are (a read that failed ends the wait: there are none). */
export function fleetTypesPending(): boolean {
  const projectId = shownProject();
  if (!projectId) return false;
  const status = fleetTypesStore.getState().status[projectId];
  return status === undefined || status === "loading";
}

/** The first look of a ring's Fleet at the shown project's types, and a look again once it is over (a type added since shows up). */
export function lookForFleetTypes(): { ready: boolean; done: Promise<unknown> } {
  const projectId = shownProject();
  return { ready: !fleetTypesPending(), done: projectId ? fleetTypesStore.getState().load(projectId).catch(() => undefined) : Promise.resolve() };
}
