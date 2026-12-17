import { nodesStore } from "@/store/nodes";
import { moving } from "./active";
import { missionOf } from "./store";

/**
 * The lane agents a merge left open, free and merged, that the mission may no longer need: `closeIdleLanes` in
 * `./launch` closes those it does not (docs/design/fleets.md, "The lane life cycle"). Read here first, so that a mission
 * without such an agent, the most, never loads the launch module for it. After each report and each `merge`.
 */
export function closeIdleLanes(fleetId: string): void {
  const mission = missionOf(nodesStore.getState().nodes[fleetId]);
  if (mission?.state !== "en_cours") return;
  const idle = mission.members.some(
    (m) => m.lane && m.merged && !m.linked && !m.handedTo && !m.cleanedUp && m.squashed !== undefined && m.report?.status === "termine" && !moving.has(m.nodeId),
  );
  if (!idle) return;
  // Imported late: the launch module imports the queue, which calls this.
  void import("./launch").then(({ closeIdleLanes: close }) => close(fleetId)).catch(() => undefined);
}
