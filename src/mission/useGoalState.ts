import { useStore } from "zustand";
import { agentStateOf } from "@/agents/agentState";
import { pillOf } from "@/nodes/terminal/pill";
import { agentActivityStore } from "@/store/agentActivity";
import { useTerminalStatus } from "@/store/terminalStatus";
import { decisionOf } from "./decisions";
import { useGoalSent } from "./goalStore";
import { useLeftoversAsk } from "./leftovers";
import type { Mission } from "./mission";

/**
 * Where a Fleet stands before its plan, for its panel and its chat alike. A Fleet with no goal asks for it in the
 * panel's field (`asksGoal`). While its own turn runs before any plan (the goal sent there, or typed in its terminal) it
 * is working, as its pill says, and the field is away (`drafting`); its turn over with no plan, the field is back.
 */
export function useGoalState(nodeId: string, mission: Mission | undefined) {
  const leftovers = useLeftoversAsk(nodeId);
  const fleetStatus = useTerminalStatus(nodeId);
  const goalSent = useGoalSent(nodeId);
  const activity = useStore(agentActivityStore, (s) => s.activities[nodeId]);
  // A Fleet that cannot start (its tools are unavailable) has no terminal to write in: the foot says the header's word.
  const stuck = mission?.state === "redaction" && fleetStatus.state === "error" ? pillOf(fleetStatus).label : undefined;
  const drafting = mission?.state === "redaction" && !stuck && (goalSent || agentStateOf(fleetStatus, activity) === "working");
  const asksGoal = mission?.state === "redaction" && !stuck && !drafting && mission.task === undefined && !decisionOf(mission, leftovers);
  return { stuck, drafting, asksGoal };
}
