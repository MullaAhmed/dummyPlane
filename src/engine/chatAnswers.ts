import { messages } from "@/i18n";
import { answerChat, command, ready } from "./chatSession";
import { chatOf, chatStore } from "./chatStore";
import { rewindable } from "./chatView";
import { attachBack, readBack } from "./chatFiles";
import { shiftImages } from "./imageRefs";
import { engineMessages } from "./messages";
import { activeRun, pendingApprovals, withError, type ChatState, type Raw } from "./reducer";
import { rewindCommand } from "./rewind";
import { skipCommand, type Question } from "./requests";
import type { SecretAnswer } from "./secretRequest";

export { secretsAsked } from "./chatView";

/**
 * What a person answers an agent, and taking a chat back to one of their messages. Each is false when it did not reach the engine or was refused, the reason said in the chat.
 */

/** The requests whose answer found no engine, each with how to stop watching it. */
const watched = new Map<string, () => void>();

/**
 * Says in the chat that the answer to `requestId` found no engine, and once the chat is back, whether the agent still
 * waits or the request has lapsed. The card stays as it is all the while: it is the engine's to take down.
 */
function watchRequest(nodeId: string, requestId: string): void {
  const key = `${nodeId}\n${requestId}`;
  watched.get(key)?.();
  const t = messages(engineMessages).approval;
  const ours: string[] = [t.away, t.stillWaits, t.lapsed];
  /** Puts `words` in place of what was said of it before; nothing, when there is no more to say. */
  const say = (words: string | null) =>
    chatStore.getState().update(nodeId, (chat) => {
      const errors = chat.errors.filter((error) => !ours.includes(error));
      const cleared = errors.length === chat.errors.length ? chat : { ...chat, errors };
      return words ? withError(cleared, words) : cleared;
    });
  let back = false;
  const stop = () => {
    watched.delete(key);
    unhear();
  };
  const look = () => {
    if (!chatStore.getState().chats[nodeId]) return stop();
    if (!ready(nodeId)) return;
    const chat = chatOf(nodeId);
    if (pendingApprovals(chat).some((approval) => approval.id === requestId)) {
      if (back) return;
      back = true;
      return say(t.stillWaits);
    }
    stop();
    // Answered meanwhile, by the person or for them: its line in the chat says how.
    const answered = chat.approvals[requestId]?.decision;
    say(answered === "accept" || answered === "acceptForSession" || answered === "decline" ? null : t.lapsed);
  };
  const unhear = chatStore.subscribe(look);
  watched.set(key, stop);
  say(t.away);
}

/** Allow or Deny, from the request's card. Never silent: with no engine to hear it, the chat says so. */
export async function answerApproval(nodeId: string, requestId: string, decision: "accept" | "acceptForSession" | "decline"): Promise<boolean> {
  const reached = await answerChat(nodeId, requestId, decision);
  // Refused by an engine that is there, its reason is in the chat already.
  if (!reached && !ready(nodeId)) watchRequest(nodeId, requestId);
  return reached;
}

/** Answers a question's card: each of its questions by id. */
export const answerQuestion = (nodeId: string, requestId: string, answers: Record<string, unknown>) => command(nodeId, { type: "runtime-request.respond", requestId, answers });

/** Lets a question go unanswered, all it asks at once: the agent goes on without it. */
export const dismissQuestion = (nodeId: string, { requestId, viaMessage }: Pick<Question, "requestId" | "viaMessage">) => command(nodeId, skipCommand({ requestId, viaMessage }));

/**
 * Gives the engine the answer to a secret's card. Rejects when it did not take it, for `secretFailed` to read: nothing is
 * said in the chat, where the error's words could repeat what was typed.
 */
export async function sendSecret(nodeId: string, id: string, answer: SecretAnswer): Promise<void> {
  const live = ready(nodeId);
  if (!live) throw new Error(messages(engineMessages).outOfReach);
  await live.connection.call("secrets.answerRequest", { threadId: live.session.threadId, turnItemId: id, answer });
}

export interface Rewound {
  done: boolean;
  /** The message's words when the field held something else: for the caller to put aside, never to drop. */
  aside: string | null;
  /** The folders whose files could not be put back. */
  unrestored: string[];
}

const text = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

/** What the thread's record says of the rewind `commandId`, under `key`. */
function saidOf(state: ChatState, key: "rollbackFailure" | "rollbackUnrestored", commandId: string): Raw | null {
  const said = state.records.thread?.[key] as Raw | null | undefined;
  return said?.requestId === commandId ? said : null;
}

/**
 * Takes the chat back to before the message `messageId`, whose words and attachments return to the field. The files stay as they are
 * unless `restoreFiles`: putting them back also deletes those Git does not have, so the person must have seen which. The
 * engine only says it took the command; this resolves once it has done it, or could not. `shown`: the person's words as the
 * chat shows them, without what dummyPlane put before them; absent, the message's own.
 */
export async function rewindChat(nodeId: string, messageId: string, { restoreFiles = false, shown }: { restoreFiles?: boolean; shown?: string } = {}): Promise<Rewound> {
  const not: Rewound = { done: false, aside: null, unrestored: [] };
  const live = ready(nodeId);
  const chat = chatOf(nodeId);
  const target = rewindable(chat)[messageId];
  if (!live || !target) return not;
  const { update, setDraft } = chatStore.getState();
  if (activeRun(chat)) {
    update(nodeId, (state) => withError(state, messages(engineMessages).stopFirst));
    return not;
  }
  const words = chat.entries.find((entry) => entry.id === messageId);
  // Read while the message is still there.
  const attached = await readBack(words?.kind === "message" ? (words.files ?? []) : []);
  const commandId = crypto.randomUUID();
  if (!(await command(nodeId, rewindCommand(target, restoreFiles), commandId))) return not;
  const failure = await new Promise<string | null>((resolve) => {
    const look = () => {
      const now = chatOf(nodeId);
      const failed = saidOf(now, "rollbackFailure", commandId);
      if (live.session.over) settle("");
      else if (failed) settle(text(failed.message) ?? "");
      else if (now.runs[target.runId]?.status === "rolled_back") settle(null);
    };
    const settle = (why: string | null) => {
      unhear();
      resolve(why);
    };
    const unhear = chatStore.subscribe(look);
    look();
  });
  if (failure !== null) {
    if (failure) update(nodeId, (state) => withError(state, failure));
    return not;
  }
  const { repositories } = saidOf(chatOf(nodeId), "rollbackUnrestored", commandId) ?? {};
  const unrestored = Array.isArray(repositories) ? repositories.filter((one): one is string => typeof one === "string") : [];
  // Its pictures come after those the field has: the words count on from there.
  const pictures = (list: readonly { image: boolean }[]) => list.filter((file) => file.image).length;
  const there = pictures((chatStore.getState().files[nodeId] ?? []).map((file) => ({ image: file.image === true })));
  const said = words?.kind === "message" ? shiftImages(shown ?? words.text, there, pictures(attached.map(({ sent }) => ({ image: sent.type === "image" })))) : "";
  attachBack(nodeId, attached);
  if ((chatStore.getState().drafts[nodeId] ?? "").trim()) return { done: true, aside: said || null, unrestored };
  setDraft(nodeId, said);
  return { done: true, aside: null, unrestored };
}
