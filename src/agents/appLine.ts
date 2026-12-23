import { markHanded } from "@/engine/together/handed";
import { ptySendText } from "@/ipc/pty";

/**
 * Types a line of dummyPlane's own into a node (another agent's message, a report, a task, a notice): as `ptySendText`,
 * and marked as the app's (`@/engine/together/handed`), so the conversation read back from its saved session still tells
 * it from the person's words. Never for what the person typed (the command bar's Send).
 */
export function ptySendLine(nodeId: string, text: string): Promise<void> {
  markHanded(text);
  return ptySendText(nodeId, text);
}
