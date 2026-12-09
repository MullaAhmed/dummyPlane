import { confirmAction } from "@/components/confirm";
import { messages } from "@/i18n";
import { missionMessages } from "@/mission/messages";
import { stopMission } from "@/mission/stop";
import { missionOf } from "@/mission/store";
import { nodesStore } from "@/store/nodes";

/**
 * "Stop the mission", as the mission panel's foot asks it and the Fleet's ⋯ menu does: the user's own stop, after a
 * question that says what stopping does. Ended meanwhile (the Fleet finished or stopped it), a yes does nothing.
 */
export async function stopMissionAsked(fleetId: string): Promise<void> {
  const mission = missionOf(nodesStore.getState().nodes[fleetId]);
  if (!mission) return;
  const m = messages(missionMessages);
  const yes = await confirmAction({
    title: m.stopTitle(mission.name ?? ""),
    description: m.stopDescription(mission.manager !== undefined),
    confirm: m.stop,
    cancel: m.stopCancel,
    destructive: true,
  });
  if (yes) stopMission(fleetId, { by: "user" });
}
