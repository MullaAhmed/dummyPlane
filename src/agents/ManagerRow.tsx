import { SwitchRow } from "@/canvas/SwitchRow";
import { useMessages } from "@/i18n";
import { nodesMessages } from "@/nodes/messages";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { isAgentCli } from "./capabilities";

/** Whether an agent's Edit tab offers the switch: an agent's CLI, neither the Decider nor a mission's Manager. */
export const offersManager = (payload: TerminalPayload): boolean => isAgentCli(payload.agent) && !payload.decider && !payload.role;

/** The Edit tab's "Manager" row: the user's mark of an agent that runs work through others (`coordinator`). */
export function ManagerRow({ nodeId, on }: { nodeId: string; on: boolean }) {
  const t = useMessages(nodesMessages).header;
  const change = (next: boolean) => nodesStore.getState().update(nodeId, { coordinator: next ? true : undefined });
  return <SwitchRow label={t.coordinator} note={t.managerNote} checked={on} onCheckedChange={change} data-manager="" />;
}
