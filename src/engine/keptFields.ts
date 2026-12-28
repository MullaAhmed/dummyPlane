/**
 * What is written in each chat's field, the files attached to it, and the messages the engine does not hold yet: kept
 * on this PC as they change, and put back when the app starts again, however it ended. A message that was on its way
 * comes back as cut: what the engine holds of the thread then says whether it arrived, so none is sent twice.
 */
import { messages } from "@/i18n";
import { projectsOfNodes } from "@/ipc/db";
import { toastError } from "@/lib/errorToast";
import type { Attachment } from "./attachments";
import { dropFiles, fileSent, giveBackFiles } from "./chatFiles";
import { chatOf, chatStore, drawUnsent, sendingOf } from "./chatStore";
import { engineMessages } from "./messages";
import { notArrived, type Sending, type SentFile, type SentMessage } from "./sentMessages";

export type FieldStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const KEY = "chat.fields";

/** A file as it is kept: up in the engine already, or only its name when it was not. */
type KeptFile = SentFile | { name: string; image?: boolean };

interface Kept {
  text?: string;
  returned?: SentMessage;
  sent?: readonly SentMessage[];
  files?: readonly KeptFile[];
}

type ChatsState = ReturnType<typeof chatStore.getState>;

function keptFile({ name, image, state }: Attachment): KeptFile {
  const sent = state.status === "ready" ? fileSent(state.uploadedId) : undefined;
  return state.status === "ready" && sent ? { ...sent, id: state.uploadedId } : { name, ...(image ? { image } : {}) };
}

/** The person was told that what they type is not kept, and it has not been since. */
let told = false;

function save(storage: FieldStorage, { drafts, outbox, files }: ChatsState) {
  const chats: Record<string, Kept> = {};
  for (const id of new Set([...Object.keys(drafts), ...Object.keys(outbox), ...Object.keys(files)])) {
    chats[id] = { text: drafts[id], ...outbox[id], files: files[id]?.map(keptFile) };
  }
  try {
    if (Object.keys(chats).length === 0) storage.removeItem(KEY);
    else storage.setItem(KEY, JSON.stringify(chats));
    told = false;
  } catch (error) {
    // All fields are one entry: one too long for the storage stops every chat's words from being kept.
    if (told) return;
    told = true;
    const t = messages(engineMessages).notKept;
    toastError(t.title, { error, next: t.next });
  }
}

/** The messages that were on their way or not sent when their chat was left, until the engine says what it holds. */
const waiting = new Set<string>();

/** `messageId` was on its way when its chat was closed: its files go with it again if it turns out not to have arrived. */
export const judgeLater = (messageId: string) => void waiting.add(messageId);

/** Puts back what was kept. Returns the ids of the cards it was kept for. */
function restore(storage: FieldStorage): string[] {
  const restored: string[] = [];
  let chats: Record<string, Kept>;
  try {
    chats = JSON.parse(storage.getItem(KEY) ?? "{}") as Record<string, Kept>;
  } catch (error) {
    console.warn("what was in the chats' fields could not be read", error);
    return restored;
  }
  for (const [nodeId, kept] of Object.entries(chats)) {
    const now = chatStore.getState();
    if (now.drafts[nodeId] !== undefined || now.outbox[nodeId] !== undefined || now.files[nodeId] !== undefined) continue;
    restored.push(nodeId);
    let sending: Sending = { field: { text: kept.text ?? "", ...(kept.returned ? { returned: kept.returned } : {}) }, sent: (kept.sent ?? []).map((message): SentMessage => (message.state === "sending" ? { ...message, state: "cut" } : message)) };
    // One that waited for the engine was handed to nobody: the person decides whether it still goes, a day later maybe.
    for (const { messageId, state } of sending.sent) {
      if (state !== "waiting") continue;
      waiting.add(messageId);
      sending = notArrived(sending, messageId);
    }
    const { sent } = sending;
    now.setSending(nodeId, sending);
    giveBackFiles(nodeId, (kept.files ?? []).filter((file): file is SentFile => "id" in file));
    if ((kept.files ?? []).some((file) => !("id" in file))) {
      // Each at its own place among them: a picture's number in the words is its place.
      const back = new Map((chatStore.getState().files[nodeId] ?? []).map((file) => [file.id, file]));
      const reason = messages(engineMessages).files.notKept;
      const files = (kept.files ?? []).flatMap((file): Attachment[] => {
        if ("id" in file) return back.has(file.id) ? [back.get(file.id)!] : [];
        return [{ id: crypto.randomUUID(), name: file.name, ...(file.image ? { image: true } : {}), state: { status: "failed", reason, final: true } }];
      });
      chatStore.getState().setFiles(nodeId, files);
    }
    for (const message of sent) {
      waiting.add(message.messageId);
      if (message.state === "failed") drawUnsent(nodeId, message);
    }
  }
  return restored;
}

/**
 * A restored message that the engine turned out not to have came back to the field, or stays as not sent: its files go
 * with it again.
 */
function settle({ outbox }: ChatsState) {
  for (const [nodeId, { returned, sent }] of Object.entries(outbox)) {
    for (const message of [returned, ...sent]) {
      if (!message || message.state !== "failed" || !waiting.delete(message.messageId)) continue;
      if (message === returned) {
        if (message.files) giveBackFiles(nodeId, message.files);
      } else if (!chatOf(nodeId).entries.some((entry) => entry.id === message.messageId && entry.kind === "message" && entry.unsent)) {
        drawUnsent(nodeId, sendingOf(nodeId).sent.find((one) => one.messageId === message.messageId) ?? message);
      }
    }
  }
}

/** The cards of `ids` the app's database still has. */
const stillThere = async (ids: string[]) => Object.keys(await projectsOfNodes(ids));

/**
 * A card that is not in the database any more cannot be brought back: its Undo ended with the run that closed it, or its
 * workspace was deleted. What was written in it goes, rather than be kept for ever.
 */
function dropGone(ids: string[], cards: (ids: string[]) => Promise<readonly string[]>) {
  if (ids.length === 0) return;
  void cards(ids).then(
    (there) => {
      for (const id of ids) {
        if (there.includes(id)) continue;
        dropFiles(id);
        chatStore.getState().drop(id);
      }
    },
    (error: unknown) => console.warn("what was written for closed cards is kept: the database did not answer", error),
  );
}

/** Puts back what was kept, then keeps what changes. Returns what stops it. */
export function keepFields(storage: FieldStorage, cards: (ids: string[]) => Promise<readonly string[]> = stillThere): () => void {
  const restored = restore(storage);
  // What was "cut" is judged by the engine later; what was "failed" already is settled now.
  settle(chatStore.getState());
  save(storage, chatStore.getState());
  const stop = chatStore.subscribe((state, before) => {
    if (state.drafts === before.drafts && state.outbox === before.outbox && state.files === before.files) return;
    save(storage, state);
    settle(state);
  });
  dropGone(restored, cards);
  return stop;
}
