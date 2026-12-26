/**
 * What an agent waits on the person for, and what may be done about it: the approvals to allow or decline and the
 * questions to answer, read from the engine's raw runtime requests and turn items. Read defensively: a field the engine
 * adds or drops must never offer an Allow that cannot be kept.
 */
import { GUARD_MARKER } from "@/agents/dialogScreen";
import type { PendingUserInputDraftAnswer, PendingUserInputQuestion } from "./ported/pendingUserInput";

/** One thread's requests and turn items, as the engine holds them. */
export interface ThreadRequests {
  threadId: string;
  runtimeRequests: readonly unknown[];
  turnItems: readonly unknown[];
}

/** A sub-agent's thread, under the name shown for it. */
export interface SubagentRequests extends ThreadRequests {
  name: string;
}

export interface Approval {
  requestId: string;
  /** The thread the answer goes to. */
  threadId: string;
  requestKind: string;
  /** What the agent asks leave for, as the engine worded it. */
  prompt?: string;
  /** The sub-agent that asks; absent for the chat's own agent. */
  from?: string;
  supportsFeedback: boolean;
  /** Why it is asked, when the engine says. */
  reason?: string;
  /**
   * dummyPlane's own guard asks (a delete outside the chat's folder, a tool of the engine that writes outside it): the
   * person's alone to allow, each time it is asked. "For this chat" means nothing for it, and no Decider nor parent
   * may say yes. `reason` is then the guard's own words, and no one else's.
   */
  guarded?: true;
  /**
   * Nothing says yet what is asked: its words come in a record of their own, maybe after it, and the guard is known by
   * them alone. One who answers from outside dummyPlane's window may say no to it, never yes.
   */
  wordless?: true;
  /** The engine left the end of what is asked out of it, and the whole of it is not here: not all there to read. */
  cut?: true;
}

export type AskedQuestion = Omit<PendingUserInputQuestion, "options"> & {
  header: string;
  question: string;
  options: ReadonlyArray<{ label: string; description?: string; value?: string }>;
};

export interface Question {
  requestId: string;
  threadId: string;
  questions: readonly AskedQuestion[];
  /** The sub-agent that asks; absent for the chat's own agent. */
  from?: string;
  /** The answer goes as a message, so it reaches an agent whose process has ended. */
  viaMessage: boolean;
}

export interface PendingRequests {
  approvals: Approval[];
  questions: Question[];
}

/** Answers one approval; true once the engine has taken the answer. */
export type Respond = (approval: Approval, decision: "decline", feedback?: string) => Promise<boolean>;

/** What is typed or picked so far, by request id, then by question id. */
export type Drafts = Readonly<Record<string, Readonly<Record<string, PendingUserInputDraftAnswer>>>>;

type Rec = Record<string, unknown>;
const rec = (value: unknown): Rec | undefined => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Rec) : undefined);
const str = (value: unknown) => (typeof value === "string" ? value : undefined);
const num = (value: unknown) => (typeof value === "number" ? value : undefined);
const flag = (value: unknown) => (typeof value === "boolean" ? value : undefined);
const records = (value: unknown): Rec[] => (Array.isArray(value) ? value.map(rec).filter((item): item is Rec => item !== undefined) : []);

/** Not the person's to allow: the app signs in again by itself, and a tool call asks for no leave. */
const NOT_ASKED = new Set(["auth_refresh", "dynamic_tool_call"]);

function readQuestion(raw: Rec): AskedQuestion[] {
  const id = str(raw.id);
  if (!id) return [];
  const options = records(raw.options).flatMap((option) => {
    const label = str(option.label);
    return label === undefined ? [] : [{ label, description: str(option.description), value: str(option.value) }];
  });
  return [
    {
      id,
      header: str(raw.header) ?? "",
      question: str(raw.question) ?? "",
      options,
      multiSelect: raw.multiSelect === true,
      minSelections: num(raw.minSelections),
      allowCustomAnswer: flag(raw.allowCustomAnswer),
      initialAnswer: str(raw.initialAnswer),
      required: flag(raw.required),
    },
  ];
}

const GUARD_OPEN = GUARD_MARKER.slice(0, -1);

/** The words of a request as its record in the conversation shows them: the guard's mark is for the app, not to be read. */
export const withoutMark = (words: string) => (words.startsWith(GUARD_OPEN) ? words.replace(/^[^\]\s]*\]\s*/, "") : words);

/** The engine's words for a tool that is no command (`tool: {"its":"input"}`), shortened: 400 characters, then dots. */
const SHORTENED = /^[\w-]+: [\s\S]{390,}\.{3}$/;

/**
 * A request's words, whole: the engine shortens those of a tool that is no command, and the step of that same call holds
 * all the tool is given. `cut` when they were shortened and the step is not here (a sub-agent's, say).
 */
function wholePrompt(prompt: string | undefined, request: Rec, steps: readonly Rec[]): { prompt?: string; cut?: boolean } {
  if (!prompt || !SHORTENED.test(prompt)) return { prompt };
  const call = str(rec(request.nativeRequestRef)?.nativeId);
  const step = call === undefined ? undefined : steps.find((one) => one.type === "dynamic_tool" && rec(one.nativeItemRef)?.nativeId === call);
  const tool = str(step?.toolName);
  // Only the words the engine shortened, gone on with: never another step's.
  const whole = step && tool && step.input !== undefined ? `${tool}: ${typeof step.input === "string" ? step.input : JSON.stringify(step.input)}` : undefined;
  return whole?.startsWith(prompt.slice(0, -3)) ? { prompt: whole } : { prompt, cut: true };
}

/**
 * What a request asks and why. The guard's words name the call they judge (`of_call`, hooks_server.rs), and are known
 * by that: an agent writes its call before the call has a name. For a tool that is no command the engine says them in
 * place of the prompt, and what the agent gives the tool comes after their first blank line. A mark found anywhere else
 * still leaves the answer to the person alone, and its words are not told as the guard's.
 */
function wordsOf(request: Rec, item: Rec | undefined, steps: readonly Rec[]): Pick<Approval, "prompt" | "reason" | "guarded" | "cut"> {
  const { prompt, cut } = wholePrompt(str(item?.prompt), request, steps);
  const why = str(item?.reason)?.trim();
  const call = str(rec(request.nativeRequestRef)?.nativeId);
  const mark = call && `${GUARD_OPEN}:${call}]`;
  const told = (asked: string | undefined, reason: string | undefined, guarded: boolean) => ({
    ...(asked ? { prompt: asked } : {}),
    ...(reason ? { reason } : {}),
    ...(guarded ? { guarded: true as const } : {}),
    ...(cut ? { cut: true as const } : {}),
  });
  if (mark && why?.startsWith(mark)) return told(prompt, why.slice(mark.length).trim(), true);
  if (mark && prompt?.startsWith(mark)) {
    const [reason, ...given] = prompt.slice(mark.length).trim().split("\n\n");
    return told(given.join("\n\n"), reason, true);
  }
  const marked = [why, prompt].some((words) => words?.includes(GUARD_OPEN));
  return told(prompt, marked ? undefined : why, marked);
}

const worded = (words: ReturnType<typeof wordsOf>) => (words.prompt || words.reason || words.guarded ? words : { ...words, wordless: true as const });

function addThread(found: PendingRequests, { threadId, runtimeRequests, turnItems }: ThreadRequests, from?: string): void {
  // The words of a request are on a turn item of its own; a later one replaces an earlier one.
  const items = new Map<string, Rec>();
  const steps = records(turnItems);
  for (const item of steps) {
    if (item.type === "approval_request" || item.type === "user_input_request") items.set(`${item.type} ${str(item.requestId)}`, item);
  }
  const asker = from === undefined ? {} : { from };
  for (const request of records(runtimeRequests)) {
    const requestId = str(request.id);
    const kind = str(request.kind);
    if (!requestId || !kind || request.status !== "pending" || NOT_ASKED.has(kind)) continue;
    const capability = rec(request.responseCapability);
    if (kind === "user_input") {
      const item = items.get(`user_input_request ${requestId}`);
      const questions = records(item?.questions).flatMap(readQuestion);
      const viaMessage = capability?.type === "message" || item?.responseMode === "message";
      if (questions.length > 0 && (viaMessage || capability?.type === "live")) found.questions.push({ requestId, threadId, questions, viaMessage, ...asker });
      continue;
    }
    // Only a live agent can be told yes or no.
    if (capability?.type !== "live") continue;
    const item = items.get(`approval_request ${requestId}`);
    found.approvals.push({ requestId, threadId, requestKind: kind, ...asker, supportsFeedback: capability.supportsFeedback === true, ...worded(wordsOf(request, item, steps)) });
  }
}

/**
 * The command that lets a question go unanswered. The engine dismisses only one answered by a message; one a live agent
 * waits on it refuses to ("Answer it or stop the turn"). That one is cancelled with no answers instead: the agent is
 * told the person did not answer, and goes on.
 */
export const skipCommand = ({ requestId, viaMessage }: Pick<Question, "requestId" | "viaMessage">) =>
  viaMessage ? { type: "thread.user-input.dismiss", requestId } : { type: "runtime-request.respond", requestId, decision: "cancel", answers: {} };

/** A No, in the engine's words: the call does not run. Anything else, an answer with no decision too, is judged as a Yes. */
export const isNo = (decision: unknown): boolean => decision === "decline" || decision === "cancel";

/**
 * Whether `decision` on `approval` may come from outside dummyPlane's own window (the Chat view's client, a paired
 * browser): a No always, as nothing runs by it; a Yes, for the chat too, only once its words are here and are not the
 * guard's. The one rule for all of them.
 */
export function fromOutside(approval: Pick<Approval, "guarded" | "wordless">, decision: unknown): "ok" | "guarded" | "wordless" {
  if (isNo(decision)) return "ok";
  return approval.guarded ? "guarded" : approval.wordless ? "wordless" : "ok";
}

/** False for an answer the engine did not take, or never got. */
async function declined(respond: Respond, approval: Approval, feedback?: string): Promise<boolean> {
  try {
    return await (feedback === undefined ? respond(approval, "decline") : respond(approval, "decline", feedback));
  } catch {
    return false;
  }
}

/** What waits on the person, in the chat's own thread and its sub-agents'. */
export function pendingRequests(thread: ThreadRequests, subagents: readonly SubagentRequests[] = []): PendingRequests {
  const found: PendingRequests = { approvals: [], questions: [] };
  addThread(found, thread);
  for (const subagent of subagents) addThread(found, subagent, subagent.name);
  return found;
}

/** A message replaces what was asked: every approval is declined, then `send` runs. False, and nothing sent, if one fails. */
export async function sendAfterDeclining(approvals: readonly Approval[], respond: Respond, send: () => void): Promise<boolean> {
  for (const approval of approvals) {
    if (!(await declined(respond, approval))) return false;
  }
  send();
  return true;
}

/** Declines the shown request with the person's words. False when there is nothing to say or nowhere to say it. */
export async function sendFeedback(approval: Approval, feedback: string, respond: Respond): Promise<boolean> {
  const words = feedback.trim();
  return approval.supportsFeedback && words !== "" && declined(respond, approval, words);
}

/** The drafts of the questions still waiting; those of settled requests are dropped. */
export function keptDrafts(drafts: Drafts, pending: PendingRequests): Drafts {
  const waiting = new Set(pending.questions.map((question) => question.requestId));
  const entries = Object.entries(drafts);
  const kept = entries.filter(([requestId]) => waiting.has(requestId));
  // The same object while nothing is dropped, so a view does not redraw for it.
  return kept.length === entries.length ? drafts : Object.fromEntries(kept);
}
