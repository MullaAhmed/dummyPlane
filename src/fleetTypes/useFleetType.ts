import { useEffect, useMemo } from "react";
import { useNodes } from "@/store/nodes";
import { useWorkspaces } from "@/store/workspaces";
import { fleetTypesStore, useFleetTypes } from "./store";
import type { FleetType } from "./types";

/** What a fleet's type is, as its header reads it. */
export interface FleetTypeOfNode {
  /** The fleet's type, once the project's types are read and it is one of them. */
  type?: FleetType;
  /** The fleet has no type: it is Generic, today's Fleet. */
  generic: boolean;
  /** The fleet names a type its project no longer has (it was deleted). The fleet runs as Generic; the type's name is gone with it. */
  deleted: boolean;
}

/**
 * The type of the fleet `nodeId`, read from its payload's `fleetTypeId` and the types of its workspace's project (the
 * same project the agent presets use). Four states:
 * - no `fleetTypeId`: `{ generic: true, deleted: false }`;
 * - a type of the project: `{ type, generic: false, deleted: false }`;
 * - an id the project, once read, no longer has: `{ generic: false, deleted: true }`;
 * - an id while the project's types are not read yet (or could not be): `{ generic: false, deleted: false }` and no type,
 *   so a header shows nothing for it yet, never a wrong "deleted".
 * The types are read when a fleet names one. The object is stable between renders while nothing it holds changes.
 */
export function useFleetType(nodeId: string): FleetTypeOfNode {
  const typeId = useNodes((s) => {
    const record = s.nodes[nodeId];
    return record?.kind === "fleet" ? record.payload.fleetTypeId : undefined;
  });
  const workspaceId = useNodes((s) => s.nodes[nodeId]?.workspaceId ?? null);
  const projectId = useWorkspaces((s) => (workspaceId ? (s.workspaces.find((w) => w.id === workspaceId)?.projectId ?? null) : null));
  useEffect(() => {
    if (typeId && projectId) void fleetTypesStore.getState().load(projectId);
  }, [typeId, projectId]);
  const read = useFleetTypes((s) => projectId !== null && s.status[projectId] === "ready");
  const type = useFleetTypes((s) => (projectId && typeId ? s.byProject[projectId]?.types.find((t) => t.id === typeId) : undefined));
  return useMemo(() => {
    if (!typeId) return { generic: true, deleted: false };
    if (type) return { type, generic: false, deleted: false };
    return { generic: false, deleted: read };
  }, [typeId, type, read]);
}
