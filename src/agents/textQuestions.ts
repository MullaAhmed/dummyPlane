import { chatMessages } from "@/chat/messages";
import { standingPlan } from "@/engine/chatView";
import { messages } from "@/i18n";
import { chatPhase, type ChatState } from "@/engine/reducer";
import { memberOf } from "@/mission/store";
import { isManagerRecord, nodesStore } from "@/store/nodes";
import { setTextQuestion } from "@/store/textQuestions";
import { askingPart, endsOnQuestion } from "./asksPerson";

/** Asks of the person: a top agent the person launched, not a sub-agent, a mission's team, a Manager or the Decider. */
export function asksThePerson(nodeId: string): boolean {
  const record = nodesStore.getState().nodes[nodeId];
  if (record?.kind !== "terminal" || record.payload.agent === "shell") return false;
  if (record.payload.spawnedBy || record.payload.decider || isManagerRecord(record)) return false;
  return memberOf(nodeId) === null;
}

/** Keeps the question `words`, the last thing `nodeId` said, ends on; none when it ends on none. `key`: that reply's own. */
export function noteLastWords(nodeId: string, words: string, key: string, now = Date.now()) {
  const question = asksThePerson(nodeId) ? endsOnQuestion(words) : null;
  setTextQuestion(nodeId, question ? { question, part: askingPart(words) ?? question, since: now, key } : null);
}

/** Read already, by chat: a reply is read once, not at each change of its chat. */
const read = new Map<string, string>();

/**
 * What the chat's last turn ended on, once it is over: a reply, after which the person wrote nothing. A turn that failed
 * or was cut off asks nothing: that is the news. A plan it proposed waits before any question of its words, and in any
 * chat, a sub-agent's too: only the person can press its yes.
 */
export function reflectQuestion(nodeId: string, chat: ChatState) {
  const plan = chatPhase(chat) === "idle" ? standingPlan(chat) : undefined;
  if (plan !== undefined) {
    if (read.get(nodeId) === plan || !nodesStore.getState().nodes[nodeId]) return;
    read.set(nodeId, plan);
    const title = messages(chatMessages).proposal.title;
    return setTextQuestion(nodeId, { question: title, part: title, since: Date.now(), key: plan, plan: true });
  }
  const last = chatPhase(chat) === "idle" ? chat.entries.findLast((entry) => entry.kind === "message") : undefined;
  if (last?.kind !== "message" || last.role !== "assistant" || last.streaming) {
    if (read.delete(nodeId)) setTextQuestion(nodeId, null);
    return;
  }
  const known = `${last.id} ${last.text.length}`;
  if (read.get(nodeId) === known) return;
  // Its conversation can be read before its node is on the canvas (the app starts): looked at again then (`@/engine/chatSession`).
  if (!nodesStore.getState().nodes[nodeId]) return;
  read.set(nodeId, known);
  noteLastWords(nodeId, last.text, last.id);
}

/** The agent works again, or is gone: nothing is asked any more. */
export function forgetQuestion(nodeId: string) {
  read.delete(nodeId);
  setTextQuestion(nodeId, null);
}
