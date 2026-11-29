import { useEffect } from "react";
import { projectOfWorkspace } from "@/agentPresets/launch";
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
