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
   * dummyPlane's own guard asks (a delete outside the chat's folder): the person's alone to allow, each time it is
   * asked. "For this chat" means nothing for it, and no Decider nor parent may say yes.
   */
  guarded?: true;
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

function addThread(found: PendingRequests, { threadId, runtimeRequests, turnItems }: ThreadRequests, from?: string): void {
  // The words of a request are on a turn item of its own; a later one replaces an earlier one.
  const items = new Map<string, Rec>();
  for (const item of records(turnItems)) {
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
    const prompt = str(item?.prompt);
    const why = str(item?.reason) ?? "";
    const reason = why.replace(GUARD_MARKER, "").trim();
    found.approvals.push({ requestId, threadId, requestKind: kind, ...(prompt ? { prompt } : {}), ...asker, supportsFeedback: capability.supportsFeedback === true, ...(reason ? { reason } : {}), ...(why.includes(GUARD_MARKER) ? { guarded: true as const } : {}) });
  }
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
