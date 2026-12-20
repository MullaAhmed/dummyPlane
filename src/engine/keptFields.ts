/**
 * What is written in each chat's field, the files attached to it, and the messages the engine does not hold yet: kept
 * on this PC as they change, and put back when the app starts again, however it ended. A message that was on its way
 * comes back as cut: what the engine holds of the thread then says whether it arrived, so none is sent twice.
 */
import { messages } from "@/i18n";
import type { Attachment } from "./attachments";
import { fileSent, giveBackFiles } from "./chatFiles";
import { chatOf, chatStore, sendingOf } from "./chatStore";
import { engineMessages } from "./messages";
import { holdsMessage, withSent, withUnsent } from "./reducer";
import type { SentFile, SentMessage } from "./sentMessages";

export type FieldStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const KEY = "chat.fields";

/** A file as it is kept: up in the engine already, or only its name when it was not. */
type KeptFile = SentFile | { name: string };

interface Kept {
  text?: string;
  returned?: SentMessage;
  sent?: readonly SentMessage[];
  files?: readonly KeptFile[];
}

type ChatsState = ReturnType<typeof chatStore.getState>;

function keptFile({ name, state }: Attachment): KeptFile {
  const sent = state.status === "ready" ? fileSent(state.uploadedId) : undefined;
  return state.status === "ready" && sent ? { ...sent, id: state.uploadedId } : { name };
}

function save(storage: FieldStorage, { drafts, outbox, files }: ChatsState) {
  const chats: Record<string, Kept> = {};
  for (const id of new Set([...Object.keys(drafts), ...Object.keys(outbox), ...Object.keys(files)])) {
    chats[id] = { text: drafts[id], ...outbox[id], files: files[id]?.map(keptFile) };
  }
  try {
    if (Object.keys(chats).length === 0) storage.removeItem(KEY);
    else storage.setItem(KEY, JSON.stringify(chats));
  } catch (error) {
    console.warn("what is in the chats' fields could not be kept", error);
  }
}

/** A message that stayed as not sent is drawn in its chat, with Send again and Remove, as before the app ended. */
function draw(nodeId: string, { messageId, text, files }: SentMessage) {
  chatStore.getState().update(nodeId, (chat) => (holdsMessage(chat, messageId) ? chat : withUnsent(withSent(chat, messageId, text, files), messageId)));
}

/** Puts back what was kept. Returns the ids of the messages that were on their way or not sent. */
function restore(storage: FieldStorage): Set<string> {
  const waiting = new Set<string>();
  let chats: Record<string, Kept>;
  try {
    chats = JSON.parse(storage.getItem(KEY) ?? "{}") as Record<string, Kept>;
  } catch (error) {
    console.warn("what was in the chats' fields could not be read", error);
    return waiting;
  }
  for (const [nodeId, kept] of Object.entries(chats)) {
    const now = chatStore.getState();
    if (now.drafts[nodeId] !== undefined || now.outbox[nodeId] !== undefined || now.files[nodeId] !== undefined) continue;
    const sent = (kept.sent ?? []).map((message): SentMessage => (message.state === "sending" ? { ...message, state: "cut" } : message));
    now.setSending(nodeId, { field: { text: kept.text ?? "", ...(kept.returned ? { returned: kept.returned } : {}) }, sent });
    giveBackFiles(nodeId, (kept.files ?? []).filter((file): file is SentFile => "id" in file));
    const lost = (kept.files ?? []).filter((file) => !("id" in file)).map((file): Attachment => ({ id: crypto.randomUUID(), name: file.name, state: { status: "failed", reason: messages(engineMessages).files.notKept } }));
    if (lost.length > 0) chatStore.getState().setFiles(nodeId, [...(chatStore.getState().files[nodeId] ?? []), ...lost]);
    for (const message of sent) {
      waiting.add(message.messageId);
      if (message.state === "failed") draw(nodeId, message);
    }
  }
  return waiting;
}

/**
 * A restored message that the engine turned out not to have came back to the field, or stays as not sent: its files go
 * with it again.
 */
function settle(waiting: Set<string>, { outbox }: ChatsState) {
  for (const [nodeId, { returned, sent }] of Object.entries(outbox)) {
    for (const message of [returned, ...sent]) {
      if (!message || message.state !== "failed" || !waiting.delete(message.messageId)) continue;
      if (message === returned) {
        if (message.files) giveBackFiles(nodeId, message.files);
      } else if (!chatOf(nodeId).entries.some((entry) => entry.id === message.messageId && entry.kind === "message" && entry.unsent)) {
        draw(nodeId, sendingOf(nodeId).sent.find((one) => one.messageId === message.messageId) ?? message);
      }
    }
  }
}

/** Puts back what was kept, then keeps what changes. Returns what stops it. */
export function keepFields(storage: FieldStorage): () => void {
  const waiting = restore(storage);
  // What was "cut" is judged by the engine later; what was "failed" already is settled now.
  settle(waiting, chatStore.getState());
  save(storage, chatStore.getState());
  return chatStore.subscribe((state, before) => {
    if (state.drafts === before.drafts && state.outbox === before.outbox && state.files === before.files) return;
    save(storage, state);
    settle(waiting, state);
  });
}
