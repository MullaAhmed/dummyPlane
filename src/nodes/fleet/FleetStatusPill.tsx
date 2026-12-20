import { useLandRefusal, type LandRefusal } from "@/mission/land";
import { missionMessages } from "@/mission/messages";
import type { Mission } from "@/mission/mission";
import { phasesLeft } from "@/mission/phases";
import { morningShown } from "@/mission/morning";
import { missionOf } from "@/mission/store";
import { useMessages } from "@/i18n";
import { useNow } from "@/lib/useNow";
import type { AgentActivity } from "@/store/agentActivity";
import { useNodes } from "@/store/nodes";
import type { TerminalStatus } from "@/store/terminalStatus";
import type { PillTone } from "../terminal/pill";
import { StatusPill } from "../terminal/StatusPill";

/** The mission's word for the pill, and the dot it takes: the status line's own, one voice (`MissionPanel` `statusOf`). */
export interface MissionWord {
  label: string;
  tone: PillTone;
}

/**
 * Where an open mission stands, as a pill says it: In progress, Finished, Stopped, or what stopped it (Not launched, Not
 * landed). Null before there is one (a Fleet at its task, or at its plan, whose go-ahead the Fleet's Waiting says): the
 * Fleet's own state reads then, Ready the resting word. The decisions a panel asks (the plan, Land, Clean up) are not
 * here: they make the Fleet wait, and its pill reads Waiting. A night whose report shows (`morning`) says Morning report,
 * as the panel's status line does, in the tone of where the mission stands.
 */
export function missionWord(mission: Mission, refusal: LandRefusal | undefined, t: typeof missionMessages, morning = false): MissionWord | null {
  if (mission.error) return { label: t.stateError, tone: "failed" };
  switch (mission.state) {
    case "lancement":
      return { label: t.state.lancement, tone: "working" };
    case "en_cours":
    case "terminee":
      // As the panel's status line shows it: a checkout the user must clear waits on them, the rest did not go through; and
      // nothing of Land while a phase is left.
      if (refusal && !phasesLeft(mission)) return { label: t.land.notLanded, tone: refusal.kind === "dirty" ? "waiting" : "failed" };
      if (mission.state === "terminee" && mission.stopped) return { label: t.stopped, tone: "stopped" };
      if (morning) return { label: t.morning.title, tone: mission.state === "en_cours" ? "working" : "done" };
      if (mission.state === "en_cours") return { label: t.state.en_cours, tone: "working" };
      return { label: t.state.terminee, tone: "done" };
    default:
      return null;
  }
}

/**
 * A Fleet's status, in its header and its row of the agents panel: one state for the node. While its mission is open
 * it reads the mission's word (`missionWord`), unless the Fleet itself is at work or waits (its own turn, or a decision
 * the panel asks): those win. A Fleet whose process does not run reads that (Stopped, Tools unavailable…).
 */
export function FleetStatusPill(props: { nodeId: string; status: TerminalStatus; activity?: AgentActivity; indigo?: boolean; labelClassName?: string; dot?: boolean }) {
  const { nodeId, status, activity, indigo, labelClassName, dot } = props;
  const word = useFleetWord(nodeId, status, activity);
  return <StatusPill status={status} activity={activity} indigo={indigo} labelClassName={labelClassName} word={word ?? undefined} dot={dot} />;
}

/** The word a Fleet's pill reads in place of its own state: its open mission's, while the Fleet itself rests (`FleetStatusPill`). */
export function useFleetWord(nodeId: string, status: TerminalStatus, activity?: AgentActivity): MissionWord | null {
  const t = useMessages(missionMessages);
  const mission = useNodes((s) => missionOf(s.nodes[nodeId]));
  const refusal = useLandRefusal(nodeId, mission ?? ({ state: "redaction" } as Mission));
  const own = status.state !== "running" || activity?.left || activity?.activity === "working" || activity?.activity === "waiting";
  const now = useNow(60_000);
  return !own && mission ? missionWord(mission, refusal, t, morningShown(mission, now)) : null;
}
