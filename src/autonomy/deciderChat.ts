/**
 * The Decider as a chat of the engine. Its kit (`chat_kit` role Decider) reads its project and worktrees unasked and
 * denies what would write, run, browse or ask the person. Whatever else would still ask (a file outside its folders)
 * is refused here at once, as `--permission-mode dontAsk` refuses it in a terminal: the Decider never waits on anyone.
 */
import { answerChat } from "@/engine/chatSession";
import { dismissQuestion } from "@/engine/chatAnswers";
import { chatStore } from "@/engine/chatStore";
import { waitingOn } from "@/engine/chatView";
import { nodesStore, terminalOf } from "@/store/nodes";
import { isDeciderRecord } from "./roles";

/** Why a request of the Decider is refused, as the agent reads it. */
export const REFUSED_FEEDBACK = "Refused: the Decider is asked nothing. Answer through your dummyPlane tools with what you can read.";

/** Whether node `nodeId` is a Decider that runs as a chat. */
export function isDeciderChat(nodeId: string): boolean {
  const record = nodesStore.getState().nodes[nodeId];
  return isDeciderRecord(record) && Boolean(terminalOf(record)?.engine);
}

/** The requests answered already, by node: each is refused once. */
const refused = new Map<string, Set<string>>();

function refuseWaits(nodeId: string) {
  const threadId = terminalOf(nodesStore.getState().nodes[nodeId])?.engine?.threadId;
  const chat = chatStore.getState().chats[nodeId];
  if (!threadId || !chat) return;
  const done = refused.get(nodeId) ?? new Set<string>();
  refused.set(nodeId, done);
  const { approvals, questions } = waitingOn(threadId, chat);
  for (const { requestId } of approvals) {
    if (done.has(requestId)) continue;
    done.add(requestId);
    void answerChat(nodeId, requestId, "decline", REFUSED_FEEDBACK).catch((error: unknown) => console.warn("a request of the Decider not refused", error));
  }
  for (const question of questions) {
    if (done.has(question.requestId)) continue;
    done.add(question.requestId);
    void dismissQuestion(nodeId, question).catch((error: unknown) => console.warn("a question of the Decider not dismissed", error));
  }
}

/** Refuses at once every request a Decider chat puts, from now on and those standing. Answers what stops it. */
export function installDeciderRefusals(): () => void {
  const look = () => {
    for (const nodeId of Object.keys(chatStore.getState().chats)) if (isDeciderChat(nodeId)) refuseWaits(nodeId);
  };
  look();
  const unsubscribe = chatStore.subscribe(look);
  return () => {
    unsubscribe();
    refused.clear();
  };
}
