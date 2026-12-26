/**
 * What a chat and its sub-agents wait on the person for, listed on the chat and answered there.
 *
 * A sub-agent of the CLI's own asks on the chat's thread; only its name has to be found. A delegated one has a session
 * of its own and asks there, so that thread is followed (`watchChildren`) and the answer goes to it.
 */
import { createStore } from "zustand";
import { nodesStore, sessionOf } from "@/store/nodes";
import { isMissingThread } from "../chatSession";
import { chatOf, chatStore } from "../chatStore";
import { secretsAsked, waitingOn } from "../chatView";
import { followStream } from "../follow";
import { engineLink } from "../link";
import { applyItem, emptyChat, type ChatState, type Raw } from "../reducer";
import { skipCommand, type Approval, type PendingRequests, type Question } from "../requests";
import { shellStore } from "../roster";
import type { SecretAnswer, SecretRequest } from "../secretRequest";
import { threadCommand } from "../threadCommand";
import { childThreads, isLive, subagentsOf, type Subagent } from "./subagents";

export type AskedSecret = SecretRequest & { threadId: string; from?: string };

export interface Asked extends PendingRequests {
  secrets: AskedSecret[];
}

/** A sub-agent's own thread, under its name. */
export interface ChildChat {
  threadId: string;
  name: string;
  chat: ChatState;
}

const object = (value: unknown): Raw | null => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Raw) : null);
const nativeId = (value: unknown, key: string) => object(object(value)?.[key])?.nativeId;

/**
 * Who of the CLI's own sub-agents asks `requestId`: the tool call it is about is no step of the chat's own. Its name,
 * from the child thread that holds that call when it is here, else those of the ones at work.
 */
function nativeAsker(chat: ChatState, requestId: string, working: readonly Subagent[], children: readonly ChildChat[]): string | undefined {
  const call = nativeId(chat.records.requests[requestId], "nativeRequestRef");
  if (!call || working.length === 0) return undefined;
  const holds = (state: ChatState) => Object.values(state.records.items).some((item) => item.type !== "approval_request" && nativeId(item, "nativeItemRef") === call);
  if (holds(chat)) return undefined;
  const child = children.find((one) => holds(one.chat));
  return child?.name ?? working.map((one) => one.title).join(", ");
}

export function asksOf(threadId: string, chat: ChatState, children: readonly ChildChat[] = []): Asked {
  const working = subagentsOf(chat).list.filter((one) => !one.delegated && isLive(one.status));
  const own = waitingOn(threadId, chat);
  const approvals: Approval[] = own.approvals.map((approval) => {
    const from = nativeAsker(chat, approval.requestId, working, children);
    return from ? { ...approval, from } : approval;
  });
  const questions: Question[] = [...own.questions];
  const secretsOf = (id: string, state: ChatState, from?: string) =>
    secretsAsked(state)
      .filter((secret) => secret.status === "pending")
      .map((secret): AskedSecret => ({ ...secret, threadId: id, ...(from ? { from } : {}) }));
  const secrets = secretsOf(threadId, chat);
  for (const child of children) {
    const asked = waitingOn(child.threadId, child.chat);
    approvals.push(...asked.approvals.map((approval) => ({ ...approval, from: child.name })));
    questions.push(...asked.questions.map((question) => ({ ...question, from: child.name })));
    secrets.push(...secretsOf(child.threadId, child.chat, child.name));
  }
  return { approvals, questions, secrets };
}

/** The threads of sub-agents followed now, by thread id. */
export const childStore = createStore<{ chats: Record<string, ChatState> }>()(() => ({ chats: {} }));

const threadOf = (nodeId: string) => sessionOf(nodesStore.getState().nodes[nodeId])?.engine?.threadId ?? "";

/** The child threads of node `nodeId`'s chat that are followed, each under its sub-agent's name. */
export function childrenOf(nodeId: string): ChildChat[] {
  const { records } = shellStore.getState().shell;
  const chats = childStore.getState().chats;
  const named = Object.values(chatOf(nodeId).records.subagents);
  return childThreads(records, threadOf(nodeId)).flatMap((threadId) => {
    const chat = chats[threadId];
    if (!chat) return [];
    const subagent = named.find((one) => one.childThreadId === threadId);
    const name = [subagent?.title, records[threadId]?.title].find((title): title is string => typeof title === "string" && title !== "");
    return [{ threadId, name: name ?? "Sub-agent", chat }];
  });
}

/** What node `nodeId`'s chat and its sub-agents wait on the person for. Read `chatStore` and `childStore` to redraw. */
export const chatAsks = (nodeId: string): Asked => asksOf(threadOf(nodeId), chatOf(nodeId), childrenOf(nodeId));

/**
 * Follows, while a screen shows node `nodeId`'s chat, the threads of its sub-agents that are at work or ask something:
 * by the engine's list. Returns what stops it.
 */
export function watchChildren(nodeId: string): () => void {
  const followed = new Map<string, () => void>();
  const drop = (threadId: string) => {
    followed.get(threadId)?.();
    followed.delete(threadId);
    childStore.setState(({ chats }) => ({ chats: Object.fromEntries(Object.entries(chats).filter(([id]) => id !== threadId)) }));
  };
  const look = () => {
    const { records } = shellStore.getState().shell;
    const wanted = new Set(childThreads(records, threadOf(nodeId)).filter((id) => records[id]?.pendingRuntimeRequest || records[id]?.activityRunStatus));
    for (const id of followed.keys()) if (!wanted.has(id)) drop(id);
    for (const threadId of wanted) {
      if (followed.has(threadId)) continue;
      followed.set(
        threadId,
        followStream(engineLink, {
          tag: "orchestration.subscribeThread",
          payload: () => ({ threadId }),
          onValue: (item) => childStore.setState(({ chats }) => ({ chats: { ...chats, [threadId]: applyItem(chats[threadId] ?? emptyChat, item) } })),
        }),
      );
    }
  };
  const unhear = [shellStore.subscribe(look), chatStore.subscribe((state, before) => state.chats[nodeId] !== before.chats[nodeId] && look())];
  look();
  return () => {
    for (const stop of unhear) stop();
    for (const id of followed.keys()) drop(id);
  };
}

/** How long a thread's first answer is waited for. */
const READ_WAIT = 10_000;

/** A thread as the engine holds it now, read once: the chat need not be open, nothing is bound or launched. */
export function readThread(threadId: string): Promise<ChatState> {
  const { connection } = engineLink;
  if (!connection) return Promise.reject(new Error("The engine is out of reach"));
  return new Promise((resolve, reject) => {
    let read: ChatState | undefined;
    let stop: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let settled = false;
    const settle = (error?: unknown) => {
      settled = true;
      clearTimeout(timer);
      stop?.();
      if (read) resolve(read);
      else reject(error);
    };
    const stream = connection.stream("orchestration.subscribeThread", { threadId }, (item) => {
      read ??= applyItem(emptyChat, item);
      settle();
    });
    stop = () => stream.cancel();
    // A value may come before the stream is handed back.
    if (settled) return stop();
    timer = setTimeout(() => settle(new Error("The engine does not answer")), READ_WAIT);
    stream.done.then(() => settle(new Error("The engine sent nothing")), settle);
  });
}

/** Node `nodeId`'s thread and what it holds: the open chat's state, else read once. */
export async function chatNow(nodeId: string): Promise<{ threadId: string; chat: ChatState }> {
  const threadId = threadOf(nodeId);
  if (chatStore.getState().links[nodeId]?.state === "ready") return { threadId, chat: chatOf(nodeId) };
  // A chat not launched yet has no thread to read: it has said nothing and asks nothing.
  const chat = await readThread(threadId).catch((error: unknown) => {
    if (isMissingThread(error)) return emptyChat;
    throw error;
  });
  return { threadId, chat };
}

/** `chatNow` with what its sub-agents ask: a child thread that asks is read once when nothing follows it. */
export async function asksNow(nodeId: string): Promise<{ chat: ChatState; asked: Asked }> {
  const { threadId, chat } = await chatNow(nodeId);
  const { records } = shellStore.getState().shell;
  const followed = childStore.getState().chats;
  const children = await Promise.all(
    childThreads(records, threadId)
      .filter((id) => records[id]?.pendingRuntimeRequest)
      .map(async (id) => ({ threadId: id, name: typeof records[id]?.title === "string" ? (records[id]?.title as string) : "Sub-agent", chat: followed[id] ?? (await readThread(id)) })),
  );
  return { chat, asked: asksOf(threadId, chat, children) };
}

/** Answers an approval on the thread that asked it. These throw when the engine did not take the answer. */
export const answerApproval = ({ threadId, requestId }: Pick<Approval, "threadId" | "requestId">, decision: "accept" | "acceptForSession" | "decline", feedback?: string) =>
  threadCommand(threadId, { type: "runtime-request.respond", requestId, decision, ...(feedback ? { feedback } : {}) });

/** Answers a question's card, each of its questions by id. */
export const answerAsked = ({ threadId, requestId }: Pick<Question, "threadId" | "requestId">, answers: Record<string, unknown>) =>
  threadCommand(threadId, { type: "runtime-request.respond", requestId, answers });

export const dismissAsked = ({ threadId, ...question }: Pick<Question, "threadId" | "requestId" | "viaMessage">) => threadCommand(threadId, skipCommand(question));

export async function answerAskedSecret({ threadId, id }: Pick<AskedSecret, "threadId" | "id">, answer: SecretAnswer): Promise<void> {
  const { connection } = engineLink;
  if (!connection) throw new Error("The engine is out of reach");
  await connection.call("secrets.answerRequest", { threadId, turnItemId: id, answer });
}
