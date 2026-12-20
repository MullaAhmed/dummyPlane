import { toast } from "sonner";
import { messages } from "@/i18n";
import { onAgentPrompt } from "@/ipc/activity";
import { nodesMessages } from "@/nodes/messages";
import type { AgentId, AgentInfo } from "@/ipc/pty";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore, terminalOf } from "@/store/nodes";
import { isAgentCli, isTeamAgent } from "./capabilities";
import { resolveDefaultAgent } from "./defaultAgent";
import { COMMAND_BAR, typedSaysManager } from "./typedWords";

/**
 * The user's mark of an agent that runs work through others (`coordinator`): it never sleeps and says Manager. Set by the
 * Edit tab's switch, by "Manager" of the ＋ menu, and by the user's own words to the agent.
 */

/** Whether an agent can carry the mark: an agent's CLI, neither the Decider nor a mission's Manager. */
export const offersManager = (payload: TerminalPayload): boolean => isAgentCli(payload.agent) && !payload.decider && !payload.role;

/** The CLI "Manager" of the ＋ menu and the palette opens: the Default agent, or null when that one can run no sub-agent. */
export function managerAgent(agents: readonly AgentInfo[]): AgentId | null {
  const agent = resolveDefaultAgent(agents);
  return isTeamAgent(agent) ? agent : null;
}

/** The switch. Off is the user's word too: their words never turn it on again for this agent. */
export function setManager(nodeId: string, on: boolean) {
  nodesStore.getState().update(nodeId, { coordinator: on ? true : undefined, coordinatorOff: on ? undefined : true });
}

/** The user told this agent it is the manager: it is marked, and they are told, with an Undo. */
function markByWords(nodeId: string) {
  const payload = terminalOf(nodesStore.getState().nodes[nodeId]);
  if (!payload || !offersManager(payload) || payload.coordinator || payload.coordinatorOff) return;
  setManager(nodeId, true);
  const t = messages(nodesMessages).header;
  toast.success(t.madeManager(payload.name || payload.title), {
    id: `manager:${nodeId}`,
    description: t.managerNote,
    action: { label: t.undo, onClick: () => setManager(nodeId, false) },
  });
}

/** A prompt an agent's hooks reported (`agent-prompt`), or a message of a chat's own field. */
export function heardFrom(nodeId: string, prompt: string) {
  if (typedSaysManager(nodeId, prompt)) markByWords(nodeId);
}

/** The command bar sent `text` to these agents: read here, since it reaches them as a paste. */
export function heardFromCommandBar(nodeIds: readonly string[], text: string) {
  if (typedSaysManager(COMMAND_BAR, text)) nodeIds.forEach(markByWords);
}

export function installManagerWords() {
  return onAgentPrompt(({ nodeId, prompt }) => heardFrom(nodeId, prompt));
}
