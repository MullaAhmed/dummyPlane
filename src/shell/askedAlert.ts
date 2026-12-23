import { notifyPerson, withdrawFor } from "@/app/osNotify";
import { askedWords, endsOnQuestion } from "@/agents/asksPerson";
import { anyAgent } from "@/agents/waitingAgents";
import { lastMessageOnScreen } from "@/autonomy/turnQuestion";
import { chatOf } from "@/engine/chatStore";
import { isEngineNode } from "@/engine/nodes";
import { messages } from "@/i18n";
import { memberOf } from "@/mission/store";
import { recordNotification } from "@/notifications/capture";
import { notificationsStore } from "@/notifications/store";
import { freshText } from "@/nodes/terminal/registry";
import { isManagerRecord, nodesStore, sessionOf } from "@/store/nodes";
import { shellMessages } from "./messages";
import { bodyIn } from "./waitingAlert";

/**
 * A turn that ends on a question to the person (`@/agents/asksPerson`): the agent cannot go on without them though
 * nothing on its screen waits. Told for a top agent only, however short its turn and even while its sub-agents work:
 * a sub-agent's or a mission member's last words are for its parent or its Manager. Taken away once the agent works
 * again (the person answered) or is gone.
 */

/** Asks of the person: a top agent the person launched, not a sub-agent, a mission's team, a Manager or the Decider. */
export function asksThePerson(nodeId: string): boolean {
  const record = nodesStore.getState().nodes[nodeId];
  if (record?.kind !== "terminal" || record.payload.agent === "shell") return false;
  if (record.payload.spawnedBy || record.payload.decider || isManagerRecord(record)) return false;
  return memberOf(nodeId) === null;
}

/** The last thing the agent said: a chat's last reply, a terminal's last message on its screen. */
export function lastWords(nodeId: string): string {
  if (isEngineNode(nodeId)) {
    const said = [...chatOf(nodeId).entries].reverse().find((entry) => entry.kind === "message" && entry.role === "assistant");
    return said?.kind === "message" ? said.text : "";
  }
  const cli = sessionOf(nodesStore.getState().nodes[nodeId])?.agent;
  return cli ? lastMessageOnScreen(freshText(nodeId, 80), cli) : "";
}

/** The question of the last turn told, by agent: the same question read again is not told twice. */
const told = new Map<string, string>();

/**
 * Tells that `nodeId` ended its turn on a question, if it did: a Windows notification (the window not in front) that
 * flashes the taskbar, and the question in the notification panel. Answers whether it asked.
 */
export function askIfAsked(nodeId: string, at = Date.now()): boolean {
  if (!asksThePerson(nodeId)) return false;
  let question: string | null = null;
  try {
    question = endsOnQuestion(lastWords(nodeId));
  } catch {
    return false;
  }
  if (!question) {
    told.delete(nodeId);
    return false;
  }
  if (told.get(nodeId) === question) return true;
  told.set(nodeId, question);
  const agent = anyAgent(nodeId);
  if (!agent) return true;
  const t = messages(shellMessages).notification;
  const title = t.title(agent.name, t.asks);
  const words = askedWords(question);
  recordNotification({ type: "question", kind: "info", title, description: words, context: { nodeId, workspaceId: agent.workspaceId } });
  void notifyPerson({ tag: `ask:${nodeId}:${at}`, nodeId, title, body: bodyIn(agent.workspaceId, words), calls: true });
  return true;
}

/** The agent works again, or is gone: its question was answered, or no longer stands. */
export function askAnswered(nodeId: string) {
  if (!told.delete(nodeId)) return;
  notificationsStore.getState().markQuestionsRead(nodeId);
  withdrawFor(nodeId, "ask:");
}

/** For tests. */
export function forgetAsks() {
  told.clear();
}
