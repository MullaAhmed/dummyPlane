/** What a person says to an agent from a browser: a message, and the answer to what it asks. */
import type { ActArgs } from "@/follower/actWire";
import { sendWords } from "@/engine/chatSession";
import { chatOf } from "@/engine/chatStore";
import { waitingOn } from "@/engine/chatView";
import { answerApproval, answerAsked, asksNow, dismissAsked } from "@/engine/together/asks";
import { fromOutside, type Question } from "@/engine/requests";
import { agentAt } from "./agent";
import { actMessages } from "./messages";
import { Refused, type Asking } from "./run";
import { tellDone } from "./tell";

const t = actMessages;

export async function message({ nodeId, text }: ActArgs["message"], asking: Asking): Promise<void> {
  if (!text.trim()) throw new Refused(t.empty);
  const { name, engine, record } = await agentAt(nodeId, asking);
  // Its words would be typed, with an Enter that may answer the delete guard's question on its screen.
  if (!engine) throw new Refused(t.terminalLater);
  // A message takes the place of the answers asked for: the guard's question is answered on the PC alone, by a No too.
  if (waitingOn(engine.threadId, chatOf(nodeId)).approvals.some((one) => one.guarded)) throw new Refused(t.guarded);
  const before = chatOf(nodeId).errors;
  if (!(await sendWords(nodeId, text, { messageId: asking.id, commandId: asking.id }, asking.from))) {
    const why = chatOf(nodeId).errors.at(-1);
    throw new Refused(why !== undefined && !before.includes(why) ? why : t.notSent);
  }
  tellDone(asking.browser, { workspaceId: record.workspaceId, nodeId, what: name, did: t.told.message });
}

/** How long a request answered can still read as waiting: the engine settles it a moment after it took the answer. */
const SETTLES_MS = 10_000;
/** The requests answered from a browser just now: of two that press at once, the first counts. */
const answering = new Set<string>();

async function once(requestId: string, answer: () => Promise<unknown>): Promise<void> {
  if (answering.has(requestId)) throw new Refused(t.answered);
  answering.add(requestId);
  try {
    await answer();
    setTimeout(() => answering.delete(requestId), SETTLES_MS);
  } catch (error) {
    answering.delete(requestId);
    throw error;
  }
}

const taken = (answer: Promise<unknown>) =>
  answer.catch((error: unknown) => {
    console.warn("an answer from a browser was not taken", error);
    throw new Refused(t.notTaken);
  });

export async function approve({ nodeId, threadId, requestId, decision }: ActArgs["approve"], asking: Asking): Promise<void> {
  const { name, record } = await agentAt(nodeId, asking);
  await once(requestId, async () => {
    // Read anew: what the browser shows may have been answered, and which one is the guard's is the engine's to say.
    const { asked } = await asksNow(nodeId);
    const approval = asked.approvals.find((one) => one.requestId === requestId && one.threadId === threadId);
    if (!approval) throw new Refused(t.answered);
    // The one rule for every answer from outside this window: no yes to the guard, nor to what may be the guard's.
    const may = fromOutside(approval, decision);
    if (may !== "ok") throw new Refused(t[may]);
    await taken(answerApproval(approval, decision));
  });
  tellDone(asking.browser, { workspaceId: record.workspaceId, nodeId, what: name, did: t.told[decision === "decline" ? "denied" : "allowed"] });
}

/** Whether `answers` are to the questions asked, each with a choice offered where no other is taken. */
function fits({ questions }: Question, answers: Record<string, string | string[]>): boolean {
  return Object.entries(answers).every(([id, answer]) => {
    const question = questions.find((one) => one.id === id);
    if (!question) return false;
    const given = Array.isArray(answer) ? answer : [answer];
    return question.allowCustomAnswer !== false || given.every((one) => question.options.some((option) => (option.value ?? option.label) === one));
  });
}

export async function reply({ nodeId, threadId, requestId, answers }: ActArgs["reply"], asking: Asking): Promise<void> {
  const { name, record } = await agentAt(nodeId, asking);
  await once(requestId, async () => {
    const { asked } = await asksNow(nodeId);
    const question = asked.questions.find((one) => one.requestId === requestId && one.threadId === threadId);
    if (!question) throw new Refused(t.answered);
    if (answers && !fits(question, answers)) throw new Refused(t.notItsAnswer);
    await taken(answers ? answerAsked(question, answers) : dismissAsked(question));
  });
  tellDone(asking.browser, { workspaceId: record.workspaceId, nodeId, what: name, did: t.told[answers ? "answered" : "skipped"] });
}
