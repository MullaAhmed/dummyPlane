import type { Activity } from "@/ipc/activity";
import { clip } from "@/agents/taskSummary";
import { messages } from "@/i18n";
import { agentActivityStore } from "@/store/agentActivity";
import { terminalStatusStore } from "@/store/terminalStatus";
import type { ChatLink } from "./chatStore";
import { engineMessages } from "./messages";
import { secretsAsked, waitingOn } from "./chatView";
import { chatPhase, lastStop, type ChatApproval, type ChatState } from "./reducer";
import type { StopBy } from "./stops";

/**
 * A chat as the rest of the app reads any agent: its terminal status and its activity, in the stores a terminal's
 * process and Rust's hooks feed (`@/store/terminalStatus`, `@/store/agentActivity`). The agents panel, the counts,
 * the waiting chip and the notifications read a chat like any agent from them. Its process is the engine's, so
 * "running" means its link to the engine is up; what acts on a running terminal's PTY leaves a chat alone
 * (`canResume` false, `AgentFacts.chat`, the line queue's chat delivery).
 */
export interface ChatAgentState {
  /** Null while it connects: neither running nor stopped yet. */
  status: "running" | "stopped" | null;
  /** Stopped because the engine is missing, failed or cannot be reached: Failed wherever the chat is listed, as on its card. */
  unreached?: true;
  /** Null while it is not running: no activity of its own. */
  activity: { activity: Activity; message?: string; failed?: string; unstarted?: true; interrupted?: true; stop?: StopBy | "someone" } | null;
}

/** A chat whose engine is missing, failed or cannot be reached. */
export const UNREACHED: ChatAgentState = { status: "stopped", unreached: true, activity: null };

/** The most of a request's words a line says. */
const LINE_MOST = 160;

/** The first line of `text`, cut at a word; "…" says there is more, in that line or under it. */
function firstLine(text: string): string {
  const [first, ...rest] = text.trim().split(/\r?\n/);
  // Two letters kept for the dots of the lines under it.
  const line = clip(first, LINE_MOST - 2);
  return !line.endsWith("…") && rest.some((under) => under.trim() !== "") ? `${line} …` : line;
}

/** What an approval asks, in one line for the waiting chip and the notifications: its words when the engine sent them. */
export function approvalLine(approval: ChatApproval): string {
  const t = messages(engineMessages).approval;
  const title = approval.kind === "file-change" ? t.fileChange : approval.kind === "command" ? t.command : approval.kind === "user_input" ? t.question : t.other;
  return approval.prompt ? `${title}: ${firstLine(approval.prompt)}` : title;
}

/** A question of the agent's, in one line. */
function questionLine(question: string | undefined): string {
  const t = messages(engineMessages).approval;
  return question ? `${t.question}: ${firstLine(question)}` : t.question;
}

/**
 * What the chat waits on the person for, in one line; null for nothing. Only what they can answer: the header and the
 * lists must not say Waiting where the chat has no card to answer.
 */
export function waitingLine(chat: ChatState): string | null {
  const { approvals, questions } = waitingOn("", chat);
  if (approvals.length > 0) return approvalLine({ id: approvals[0].requestId, kind: approvals[0].requestKind, status: "pending", prompt: approvals[0].prompt });
  if (questions.length > 0) return questionLine(questions[0].questions[0]?.question);
  const secret = secretsAsked(chat).find(({ status }) => status === "pending");
  return secret ? `${messages(engineMessages).approval.secret}: ${secret.label}` : null;
}

/** Why the chat's last turn failed, in the engine's own last words of it; "" when it gave none. */
function failureOf(chat: ChatState): string {
  if (chat.errors.length > 0) return chat.errors[chat.errors.length - 1];
  const last = chat.entries.findLast((entry) => entry.kind === "notice" && entry.status === "failed");
  return last?.kind === "notice" ? last.text : "";
}

/**
 * The chat's status and activity: running while linked, working while a run is under way, waiting on an answer. While
 * it reconnects it keeps its last state: a short loss is no news, and the engine says what became of it right after.
 */
export function chatAgentState(link: ChatLink | undefined, chat: ChatState): ChatAgentState {
  if (!link || link.state === "connecting" || link.state === "getting") return { status: null, activity: null };
  // Deleted: nothing failed.
  if (link.state === "gone") return { status: "stopped", activity: null };
  if (link.state !== "ready" && link.state !== "reconnecting") return UNREACHED;
  const asked = waitingLine(chat);
  if (asked !== null) return { status: "running", activity: { activity: "waiting", message: asked } };
  const phase = chatPhase(chat);
  // At rest on a turn that failed: it reads Failed wherever an agent is listed, not Ready, until the next turn.
  // One whose first message never started it failed too.
  if (phase === "failed") return { status: "running", activity: { activity: "idle", failed: failureOf(chat) } };
  if (phase === "idle" && !chat.launched && chat.errors.length > 0) return { status: "running", activity: { activity: "idle", failed: failureOf(chat), unstarted: true } };
  // At rest on a turn that was cut off (Stop, or the engine ended): not the finished work "Ready" says.
  if (phase === "stopped" || phase === "interrupted") {
    const stop = lastStop(chat);
    return { status: "running", activity: { activity: "idle", interrupted: true, ...(stop ? { stop } : {}) } };
  }
  return { status: "running", activity: { activity: phase === "running" || phase === "stopping" || phase === "queued" ? "working" : "idle" } };
}

/** What was last written for each chat: a store is written only when its value changes. */
const written = new Map<string, ChatAgentState>();

/** Writes the chat's state to the terminals' stores, when it changed. */
export function reflectChat(nodeId: string, state: ChatAgentState, now = Date.now()) {
  const before = written.get(nodeId);
  written.set(nodeId, state);
  if (state.status !== null && (state.status !== before?.status || state.unreached !== before.unreached))
    terminalStatusStore.getState().set(nodeId, state.status === "stopped" && state.unreached ? { state: "stopped", unreached: true } : { state: state.status });
  const was = before?.activity;
  const next = state.activity;
  if (!next) {
    if (was) agentActivityStore.getState().remove(nodeId);
    return;
  }
  if (was && was.activity === next.activity && was.message === next.message && was.failed === next.failed && was.unstarted === next.unstarted && was.interrupted === next.interrupted && was.stop === next.stop) return;
  // A new question while it waits keeps its place (the store's `sameWait`): the same date, a new message.
  const held = agentActivityStore.getState().activities[nodeId];
  const since = was?.activity === next.activity && held ? held.since : now;
  agentActivityStore.getState().apply({ nodeId, activity: next.activity, since, ...(next.message ? { message: next.message } : {}), ...(next.failed !== undefined ? { failed: next.failed } : {}), ...(next.unstarted ? { unstarted: true } : {}), ...(next.interrupted ? { interrupted: true } : {}), ...(next.stop ? { stop: next.stop } : {}) });
}

/** The chat is gone: nothing more is written for it, and its activity goes (its status goes with its terminal). */
export function forgetChat(nodeId: string) {
  if (written.get(nodeId)?.activity) agentActivityStore.getState().remove(nodeId);
  written.delete(nodeId);
}
