import { messages } from "@/i18n";
import { command, ready } from "./chatSession";
import { chatOf, chatStore } from "./chatStore";
import { rewindable } from "./chatView";
import { engineMessages } from "./messages";
import { activeRun, withError, type ChatState, type Raw } from "./reducer";
import { rewindCommand } from "./rewind";
import type { SecretAnswer, SecretField, SecretRequest } from "./secretRequest";

/**
 * What a person answers an agent, and taking a chat back to one of their messages. Allow and Deny are `answerChat`
 * (`./chatSession.ts`). Each is false when it did not reach the engine or was refused, the reason said in the chat.
 */

/** Answers a question's card: each of its questions by id. */
export const answerQuestion = (nodeId: string, requestId: string, answers: Record<string, unknown>) => command(nodeId, { type: "runtime-request.respond", requestId, answers });

/** Lets a question go unanswered: the agent goes on without it. */
export const dismissQuestion = (nodeId: string, requestId: string) => command(nodeId, { type: "thread.user-input.dismiss", requestId });

const SECRET_STATES = new Set(["pending", "saved", "declined", "cancelled"]);
const text = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);

function fieldsOf(value: unknown): SecretField[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.flatMap((raw: Raw | null) => {
    const name = text(raw?.name);
    if (!raw || !name) return [];
    const placeholder = text(raw.placeholder);
    return [{ name, label: text(raw.label) ?? name, ...(placeholder ? { placeholder } : {}), ...(raw.secret === false ? { secret: false } : {}) }];
  });
}

/** The secrets the agent asked for in this chat, answered ones included, in its order: what `./secretRequest.ts` reads. */
export function secretsAsked(state: ChatState): SecretRequest[] {
  return Object.entries(state.records.items).flatMap(([id, item]) => {
    if (item.type !== "secret_request") return [];
    const fields = fieldsOf(item.fields);
    const placeholder = text(item.placeholder);
    // A state not known here is not one to type a secret into.
    const status = SECRET_STATES.has(item.secretStatus as string) ? (item.secretStatus as SecretRequest["status"]) : "cancelled";
    return [{ id, label: text(item.label) ?? "", reason: text(item.reason) ?? "", ...(placeholder ? { placeholder } : {}), ...(item.delivery === "file" ? { delivery: "file" as const } : {}), ...(fields ? { fields } : {}), status }];
  });
}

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

/** What the thread's record says of the rewind `commandId`, under `key`. */
function saidOf(state: ChatState, key: "rollbackFailure" | "rollbackUnrestored", commandId: string): Raw | null {
  const said = state.records.thread?.[key] as Raw | null | undefined;
  return said?.requestId === commandId ? said : null;
}

/**
 * Takes the chat back to before the message `messageId`, whose words return to the field. The files stay as they are
 * unless `restoreFiles`: putting them back also deletes those Git does not have, so the person must have seen which. The
 * engine only says it took the command; this resolves once it has done it, or could not.
 */
export async function rewindChat(nodeId: string, messageId: string, { restoreFiles = false } = {}): Promise<Rewound> {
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
  const said = words?.kind === "message" ? words.text : "";
  if ((chatStore.getState().drafts[nodeId] ?? "").trim()) return { done: true, aside: said || null, unrestored };
  setDraft(nodeId, said);
  return { done: true, aside: null, unrestored };
}
