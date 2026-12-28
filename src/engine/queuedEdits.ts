import { toast } from "sonner";
import { createStore, useStore } from "zustand";
import { messages } from "@/i18n";
import { nodeNameOf, nodesStore } from "@/store/nodes";
import { beginEdit, editOf, endEdit, filesToSend, moveDraft, removeEditFile } from "./chatFiles";
import { chatStore } from "./chatStore";
import { engineMessages } from "./messages";
import { queuedMessages, type QueuedMessage } from "./reducer";
import type { SentFile } from "./sentMessages";

/**
 * The waiting messages being changed, by their run. Kept out of the card, which goes off screen with its canvas: what is
 * typed into one is never lost. When the agent takes the message up before the change is saved, the change goes to the
 * chat's message field, after what is written there, and the person is told.
 */
interface OpenEdit {
  nodeId: string | undefined;
  /** The message's words and files as it waits. */
  before: string;
  own: readonly SentFile[];
  /** On its way to the engine, whose answer decides: the message may leave the queue meanwhile. */
  saving: boolean;
}

const editsStore = createStore<Record<string, OpenEdit>>()(() => ({}));

export const useOpenEdits = () => useStore(editsStore);

const put = (runId: string, change: Partial<OpenEdit>) =>
  editsStore.setState((all) => (all[runId] ? { [runId]: { ...all[runId], ...change } } : all));

let unhear: (() => void) | null = null;

/** The chats are heard only while something is being changed. */
function hear() {
  const any = Object.keys(editsStore.getState()).length > 0;
  if (any) unhear ??= chatStore.subscribe((now, before) => now.chats !== before.chats && Object.keys(editsStore.getState()).forEach(look));
  else {
    unhear?.();
    unhear = null;
  }
}

function forget(runId: string) {
  editsStore.setState((all) => Object.fromEntries(Object.entries(all).filter(([id]) => id !== runId)), true);
  hear();
}

export function openEdit({ runId, text, files = [] }: QueuedMessage) {
  if (editsStore.getState()[runId]) return;
  const nodeId = Object.entries(chatStore.getState().chats).find(([, chat]) => chat.runs[runId])?.[0];
  beginEdit(runId, text, files);
  editsStore.setState({ [runId]: { nodeId, before: text, own: files, saving: false } });
  hear();
}

/** The person drops the change. */
export function cancelEdit(runId: string) {
  const edit = editsStore.getState()[runId];
  if (!edit) return;
  endEdit(runId, edit.own, false);
  forget(runId);
}

/** Saves it. Not taken by the engine, or changed again meanwhile, it stays open. */
export async function saveEdit(runId: string, save: (text: string, files?: readonly SentFile[]) => Promise<boolean>): Promise<void> {
  const edit = editsStore.getState()[runId];
  const at = editOf(runId);
  const files = filesToSend(at);
  if (!edit || edit.saving || !files) return;
  const text = chatStore.getState().drafts[at] ?? "";
  const same = files.length === edit.own.length && files.every((file, i) => file.id === edit.own[i].id);
  if (text === edit.before && same) return cancelEdit(runId);
  const list = chatStore.getState().files[at];
  put(runId, { saving: true });
  const taken = await (same ? save(text) : save(text, files)).catch(() => false);
  if (!editsStore.getState()[runId]) return;
  const now = chatStore.getState();
  if (taken && (now.drafts[at] ?? "") === text && now.files[at] === list) {
    endEdit(runId, files, true);
    return forget(runId);
  }
  put(runId, { saving: false, ...(taken ? { before: text, own: files } : {}) });
  look(runId);
}

/** The message left the queue: what was changed of it goes to the field. What it was sent with has gone with it. */
function look(runId: string) {
  const edit = editsStore.getState()[runId];
  const chat = edit?.nodeId === undefined ? undefined : chatStore.getState().chats[edit.nodeId];
  // A chat not read, or read again, tells nothing yet.
  if (!edit?.nodeId || edit.saving || !chat?.launched || queuedMessages(chat).some((message) => message.runId === runId)) return;
  const { nodeId, before, own } = edit;
  const at = editOf(runId);
  // First: what follows changes the store this hears.
  forget(runId);
  const { drafts, files } = chatStore.getState();
  const isOwn = (id: string) => own.some((file) => file.id === id);
  const changed = (drafts[at] ?? "") !== before || (files[at] ?? []).some(({ id }) => !isOwn(id));
  for (const { id } of files[at] ?? []) if (isOwn(id)) removeEditFile(runId, id, own);
  const left = chatStore.getState();
  if (!changed || (!left.drafts[at]?.trim() && !left.files[at]?.length)) return endEdit(runId, own, false);
  moveDraft(at, nodeId);
  const t = messages(engineMessages).editKept;
  toast.info(t.title, { description: t.next(nodeNameOf(nodesStore.getState().nodes[nodeId])), duration: 12_000 });
}
