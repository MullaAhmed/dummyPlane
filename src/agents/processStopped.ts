import { messages } from "@/i18n";
import { agentMessages } from "@/mcp/messages";
import { notify } from "@/mission/events";
import { agentActivityStore } from "@/store/agentActivity";
import { tellable } from "./linkNotices";

/**
 * The user stopped a process of agent `nodeId` from its header's memory menu: the agent is told in one `[dummyPlane]`
 * line (`notify`, typed once its prompt is free), or it would read the end as a test that failed. Not one the line would
 * be new work for or that would not read it (`tellable`), nor one that left its terminal: its shell would run the line.
 */
export function tellProcessStopped(nodeId: string, name: string) {
  if (!tellable(nodeId) || agentActivityStore.getState().activities[nodeId]?.left) return;
  notify(nodeId, messages(agentMessages).processStopped(name));
}
