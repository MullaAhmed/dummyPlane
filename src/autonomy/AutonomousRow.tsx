import { isAgentCli } from "@/agents/capabilities";
import { SwitchRow } from "@/canvas/SwitchRow";
import { useMessages } from "@/i18n";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { DECIDER_MODEL } from "./decider";
import { autonomyMessages } from "./messages";

/**
 * Whether an agent's Edit tab offers the switch: an agent's CLI (no plain shell nor command), neither the Decider
 * itself nor a mission's Manager, which its Fleet answers for.
 */
export const offersAutonomy = (payload: TerminalPayload): boolean => isAgentCli(payload.agent) && !payload.decider && !payload.role;

/** The user's switch, and theirs alone: no tool sets it. Applied at once, as nothing of it is passed at launch. */
export function switchAutonomy(nodeId: string, on: boolean) {
  nodesStore.getState().update(nodeId, { autonomous: on ? true : undefined });
}

/**
 * The Edit tab's "Autonomous" row, among what applies at once (its name, Remote Control): a switch row of the panel,
 * and under it, the panel's whole width, what it means.
 */
export function AutonomousRow({ nodeId, on }: { nodeId: string; on: boolean }) {
  const t = useMessages(autonomyMessages).row;
  return <SwitchRow label={t.label} note={t.note(DECIDER_MODEL.label)} checked={on} onCheckedChange={(next) => switchAutonomy(nodeId, next)} data-autonomous="" />;
}
