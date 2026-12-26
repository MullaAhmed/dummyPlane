import { toast } from "sonner";
import { messages } from "@/i18n";
import { formatClock } from "@/i18n/format";
import { notify } from "@/mission/events";
import { oneLine } from "@/mission/mission";
import { nodeNameOf, nodesStore, terminalOf } from "@/store/nodes";
import { isRunning } from "@/store/terminalStatus";
import { outputMessages } from "./messages";

/**
 * A button of output `nodeId` pressed: its message goes to the agent that showed it, while it runs, and the person is told. False
 * when nothing was sent. The one way out of an output, whichever of its drawings was pressed: its node, its tab, its block in a chat.
 */
export function sendFromOutput(nodeId: string, message: string, label: string): boolean {
  const t = messages(outputMessages);
  const { nodes } = nodesStore.getState();
  const record = nodes[nodeId];
  if (record?.kind !== "output" || !terminalOf(nodes[record.payload.source])) return false;
  const { source } = record.payload;
  const name = nodeNameOf(nodes[source]) || "the agent";
  if (!isRunning(source)) {
    toast.warning(t.notSent, { description: t.notSentNext(name) });
    return false;
  }
  notify(source, `The user clicked “${oneLine(label)}” in your output “${oneLine(record.payload.title || t.untitled)}”: ${oneLine(message)}`);
  toast.success(t.sent(name), { description: oneLine(label) });
  return true;
}

/** "Updated 14:20", or nothing. */
export const updatedWords = (at: number | undefined) => (at ? messages(outputMessages).updated(formatClock(at, Date.now())) : "");
