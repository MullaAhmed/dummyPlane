import { chatStore } from "@/engine/chatStore";
import { activeRun } from "@/engine/reducer";
import { nodesStore, terminalOf } from "@/store/nodes";
import { onNewWork } from "./minimize";

/**
 * A chat that reported and works again is no longer finished: its card opens and its report leaves it, as a terminal's
 * do at the first text typed into it (`installMinimizing`). Nothing is typed into a chat, so its next run says it: one
 * other than the run it reported from, which goes on for a moment after the report. For the app's life.
 */
export function installChatWork(): () => void {
  /** The last run seen at work in each chat; "" for one seen at rest first. */
  const seen = new Map<string, string>();
  return chatStore.subscribe((state, before) => {
    for (const [nodeId, chat] of Object.entries(state.chats)) {
      if (chat.runs === before.chats[nodeId]?.runs) continue;
      const run = activeRun(chat)?.id;
      const last = seen.get(nodeId);
      if (run === undefined) {
        if (last === undefined) seen.set(nodeId, "");
        continue;
      }
      if (run === last) continue;
      seen.set(nodeId, run);
      // Met at work already, as after a restart: whether it reported from this very run is not known, so it stays as it is.
      if (last === undefined) continue;
      if (terminalOf(nodesStore.getState().nodes[nodeId])?.lastReport) onNewWork(nodeId);
    }
  });
}
