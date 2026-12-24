import { messages } from "@/i18n";
import { attach, readyToSend, removeAttachment, retryUpload, uploadDone, uploadFailed, uploadProgress, type Attachment } from "./attachments";
import { chatStore } from "./chatStore";
import { messageOf } from "./connection";
import { engineLink } from "./link";
import { withoutImage } from "./imageRefs";
import { engineMessages } from "./messages";
import type { SentFile } from "./sentMessages";
import { uploadBytes } from "./upload";

/**
 * The files attached to the message being written in each chat. Each goes up to the engine as soon as it is attached, and
 * the message then names it. Its state is in the store (`files`), its bytes and its transfer here.
 */
interface Held {
  /** Null for one that came back with its message: it is up already. */
  file: File | null;
  sent: Omit<SentFile, "id">;
  transfer: AbortController;
}

const held = new Map<string, Held>();

/** The pictures an agent can look at; any other goes as a file. */
const PICTURES = new Set(["image/gif", "image/jpeg", "image/png", "image/webp"]);
/** Whether an agent can look at this file: it is a picture of the message, with a number in its words. */
export const isPicture = (file: File) => PICTURES.has(file.type);
const MB = 1024 * 1024;
const LIMIT = { image: 10 * MB, file: 50 * MB };

const change = (nodeId: string, next: (list: readonly Attachment[]) => Attachment[]) => chatStore.getState().setFiles(nodeId, next(chatStore.getState().files[nodeId] ?? []));

/** Why this file cannot go, before anything is sent of it. */
function refused(file: File, type: SentFile["type"]): string | null {
  const t = messages(engineMessages).files;
  if (file.size === 0) return t.empty;
  if (file.size <= LIMIT[type]) return null;
  return type === "image" ? t.pictureTooLarge(LIMIT.image / MB) : t.tooLarge(LIMIT.file / MB);
}

/** Attaches a file to the message being written in the chat, and sends it up. Returns the id it is known by. */
export function attachFile(nodeId: string, file: File): string {
  const id = crypto.randomUUID();
  const type = isPicture(file) ? "image" : "file";
  held.set(id, { file, sent: { type, name: file.name.slice(0, 255) || "file", mimeType: file.type || "application/octet-stream", sizeBytes: file.size }, transfer: new AbortController() });
  change(nodeId, (list) => attach(list, { id, name: file.name, image: type === "image" }));
  const why = refused(file, type);
  if (why) change(nodeId, (list) => uploadFailed(list, id, why));
  else void transfer(nodeId, id);
  return id;
}

async function transfer(nodeId: string, id: string): Promise<void> {
  const one = held.get(id);
  if (!one?.file) return;
  const { connection } = engineLink;
  try {
    if (!connection?.url) throw new Error(messages(engineMessages).outOfReach);
    const { attachmentId, relativeUrl } = await connection.call<{ attachmentId: string; relativeUrl: string }>("attachments.createUploadUrl", one.sent);
    if (one.transfer.signal.aborted) return;
    await uploadBytes(connection.url + relativeUrl, one.file, (share) => change(nodeId, (list) => uploadProgress(list, id, share)), one.transfer.signal);
    // Known by the engine's id from here on too: a message names it so.
    held.set(attachmentId, one);
    change(nodeId, (list) => uploadDone(list, id, attachmentId));
  } catch (error) {
    if (!one.transfer.signal.aborted) change(nodeId, (list) => uploadFailed(list, id, messageOf(error)));
  }
}

/** The file itself the engine holds under `id`, while this run of the app still has it: a sent picture shows from it at once. */
export const heldFile = (id: string): File | undefined => held.get(id)?.file ?? undefined;

/** What the engine was told of the file it holds under `id`, to keep it across a restart. */
export const fileSent = (id: string) => held.get(id)?.sent;

/** Sends a file up again, after a failure. */
export function retryFile(nodeId: string, id: string) {
  const one = held.get(id);
  const failed = (chatStore.getState().files[nodeId] ?? []).some((file) => file.id === id && file.state.status === "failed");
  if (!failed || !one?.file || refused(one.file, one.sent.type)) return;
  change(nodeId, (list) => retryUpload(list, id));
  void transfer(nodeId, id);
}

/** The pictures of `ids` leave the message being written: so do their references in its words, and the others count on. */
function dropRefs(nodeId: string, ids: ReadonlySet<string>) {
  const { files, drafts, setDraft } = chatStore.getState();
  const pictures = (files[nodeId] ?? []).filter((file) => file.image);
  const before = drafts[nodeId] ?? "";
  // The last first: a number still means the picture it did.
  const after = pictures.reduceRight((text, file, i) => (ids.has(file.id) ? withoutImage(text, i + 1, pictures.length) : text), before);
  if (after !== before) setDraft(nodeId, after);
}

/** Takes a file off the message being written: its transfer stops, and the engine drops what it has of it. */
export function removeFile(nodeId: string, id: string) {
  const file = (chatStore.getState().files[nodeId] ?? []).find((one) => one.id === id);
  dropRefs(nodeId, new Set([id]));
  change(nodeId, (list) => removeAttachment(list, id));
  held.get(id)?.transfer.abort();
  held.delete(id);
  if (file?.state.status !== "ready") return;
  const { uploadedId } = file.state;
  held.delete(uploadedId);
  void engineLink.connection?.call("attachments.delete", { attachmentId: uploadedId }).catch((error: unknown) => console.warn("attachment not deleted", error));
}

/** The files the message being written goes with; null while one is still going up, or failed. */
export function filesToSend(nodeId: string): SentFile[] | null {
  const ready = readyToSend(chatStore.getState().files[nodeId] ?? []);
  if (!("uploadedIds" in ready)) return null;
  return ready.uploadedIds.flatMap((id) => {
    const sent = held.get(id)?.sent;
    return sent ? [{ ...sent, id }] : [];
  });
}

/** The files of a message that came back to the field, before those attached since. */
export function giveBackFiles(nodeId: string, files: readonly SentFile[]) {
  for (const { id, ...sent } of files) if (!held.has(id)) held.set(id, { file: null, sent, transfer: new AbortController() });
  const back = files.map((file): Attachment => ({ id: file.id, name: file.name, ...(file.type === "image" ? { image: true } : {}), state: { status: "ready", uploadedId: file.id } }));
  const known = new Set(files.map((file) => file.id));
  change(nodeId, (list) => [...back, ...list.filter((file) => !known.has(file.id))]);
}

/** Those files went after all, with a message the engine turned out to have: they leave the field, and stay in the engine. */
export function forgetFiles(nodeId: string, files: readonly SentFile[]) {
  const gone = new Set(files.map((file) => file.id));
  dropRefs(nodeId, new Set((chatStore.getState().files[nodeId] ?? []).flatMap((file) => (file.state.status === "ready" && gone.has(file.state.uploadedId) ? [file.id] : []))));
  change(nodeId, (list) => list.filter((file) => file.state.status !== "ready" || !gone.has(file.state.uploadedId)));
}

/** The chat is closed: what was going up for it stops. */
export function dropFiles(nodeId: string) {
  for (const { id } of chatStore.getState().files[nodeId] ?? []) {
    held.get(id)?.transfer.abort();
    held.delete(id);
  }
}
