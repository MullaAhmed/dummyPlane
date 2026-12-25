import { notifyPerson, withdrawFor } from "@/app/osNotify";
import { askedWords, endsOnQuestion } from "@/agents/asksPerson";
import { asksThePerson, forgetQuestion, noteLastWords } from "@/agents/textQuestions";
import { anyAgent } from "@/agents/waitingAgents";
import { lastMessageOnScreen } from "@/autonomy/turnQuestion";
import { chatOf } from "@/engine/chatStore";
import { isEngineNode } from "@/engine/nodes";
import { messages } from "@/i18n";
import { recordNotification } from "@/notifications/capture";
import { notificationsStore } from "@/notifications/store";
import { freshText } from "@/nodes/terminal/registry";
import { nodesStore, sessionOf } from "@/store/nodes";
import { shellMessages } from "./messages";
import { bodyIn } from "./waitingAlert";

/**
 * A turn that ends on a question to the person (`@/agents/asksPerson`): the agent cannot go on without them though
 * nothing on its screen waits. Told for a top agent only, however short its turn and even while its sub-agents work:
 * a sub-agent's or a mission member's last words are for its parent or its Manager. Taken away once the agent works
 * again (the person answered) or is gone.
 */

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
    const words = lastWords(nodeId);
    question = endsOnQuestion(words);
    // A chat's is kept as its conversation is read (`@/engine/chatSession`); a terminal's screen is read here alone.
    if (!isEngineNode(nodeId)) noteLastWords(nodeId, words, `${nodeId} ${question}`, at);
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
  if (!isEngineNode(nodeId)) forgetQuestion(nodeId);
  if (!told.delete(nodeId)) return;
  notificationsStore.getState().markQuestionsRead(nodeId);
  withdrawFor(nodeId, "ask:");
}

/** For tests. */
export function forgetAsks() {
  told.clear();
}
