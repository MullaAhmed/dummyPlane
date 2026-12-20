/**
 * What an agent waits on the person for, and what may be done about it: the approvals to allow or decline and the
 * questions to answer, read from the engine's raw runtime requests and turn items. Read defensively: a field the engine
 * adds or drops must never offer an Allow that cannot be kept.
 */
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

/** What waits on the person, in the chat's own thread and its sub-agents'. */
export function pendingRequests(_thread: ThreadRequests, _subagents?: readonly SubagentRequests[]): PendingRequests {
  throw new Error("pendingRequests is not written yet");
}

/** A message replaces what was asked: every approval is declined, then `send` runs. False, and nothing sent, if one fails. */
export async function sendAfterDeclining(_approvals: readonly Approval[], _respond: Respond, _send: () => void): Promise<boolean> {
  throw new Error("sendAfterDeclining is not written yet");
}

/** Declines the shown request with the person's words. False when there is nothing to say or nowhere to say it. */
export async function sendFeedback(_approval: Approval, _feedback: string, _respond: Respond): Promise<boolean> {
  throw new Error("sendFeedback is not written yet");
}

/** The drafts of the questions still waiting; those of settled requests are dropped. */
export function keptDrafts(_drafts: Drafts, _pending: PendingRequests): Drafts {
  throw new Error("keptDrafts is not written yet");
}
