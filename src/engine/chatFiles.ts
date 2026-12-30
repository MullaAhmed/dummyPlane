import { messages } from "@/i18n";
import { attach, readyToSend, removeAttachment, retryUpload, uploadDone, uploadFailed, uploadProgress, type Attachment } from "./attachments";
import { chatStore } from "./chatStore";
import { messageOf } from "./connection";
import { engineLink } from "./link";
import { refsToInsert, shiftImages, withoutImage } from "./imageRefs";
import { engineMessages } from "./messages";
import type { Picked } from "./picked";
import type { SentFile } from "./sentMessages";
import type { DraftFile } from "@/chat/client/draftWords";
import { uploadBytes } from "./upload";

/**
 * The files attached to the message being written in each chat. Each goes up to the engine as soon as it is attached, and
 * the message then names it. Its state is in the store (`files`), its bytes and its transfer here.
 */
interface Held {
  /** The draft it is attached to: it may move to another while it goes up (`moveDraft`). */
  at: string;
  /** Null for one that came back with its message: it is up already. */
  file: File | null;
  sent: Omit<SentFile, "id">;
  transfer: AbortController;
  /** The Chat view's page sends it up, not this. */
  fromPage?: boolean;
  /** Its way up, once begun: the engine's id for it. */
  up?: Promise<string>;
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

/** Attaches a file to the message being written in the chat, and sends it up. Returns the id it is known by. `pick`: what it is the picture of. */
export function attachFile(nodeId: string, file: File, pick?: Picked): string {
  const id = pick?.id ?? crypto.randomUUID();
  const type = isPicture(file) ? "image" : "file";
  held.set(id, { at: nodeId, file, sent: { type, name: file.name.slice(0, 255) || "file", mimeType: file.type || "application/octet-stream", sizeBytes: file.size, ...(pick ? { pick } : {}) }, transfer: new AbortController() });
  change(nodeId, (list) => attach(list, { id, name: file.name, image: type === "image", pick }));
  const why = refused(file, type);
  if (why) change(nodeId, (list) => uploadFailed(list, id, why, true));
  else void transfer(nodeId, id);
  return id;
}

/** Attaches what the person picked in the browser, and names it at the end of what they wrote: the field on screen, the card's or the Chat view's, shows both. */
export function attachPicked(nodeId: string, picture: File, pick: Picked) {
  const { drafts, files, setDraft } = chatStore.getState();
  const text = drafts[nodeId] ?? "";
  const have = (files[nodeId] ?? []).filter((file) => file.image).length;
  attachFile(nodeId, picture, pick);
  setDraft(nodeId, text + refsToInsert(text, text.length, text.length, have, 1));
}

/** The engine starts, for chat `nodeId`: what is written and attached now goes once it is there. */
export const isStarting = (nodeId: string) => {
  const state = chatStore.getState().links[nodeId]?.state;
  return state === "connecting" || state === "getting";
};

/** The connection, waited for while the engine starts. Null when it is out of reach, or the file was taken off meanwhile. */
function connected(nodeId: string, signal: AbortSignal): Promise<typeof engineLink.connection> {
  if (engineLink.connection || !isStarting(nodeId)) return Promise.resolve(engineLink.connection);
  return new Promise((resolve) => {
    const done = () => {
      unhear();
      signal.removeEventListener("abort", done);
      resolve(signal.aborted ? null : engineLink.connection);
    };
    const unhear = engineLink.onChange((link) => link.phase === "connected" && done());
    signal.addEventListener("abort", done);
  });
}

async function sendUp(nodeId: string, id: string, one: Held, file: File): Promise<string> {
  const connection = await connected(nodeId, one.transfer.signal);
  if (!connection?.url) throw new Error(messages(engineMessages).outOfReach);
  const { pick: _, ...about } = one.sent;
  const { attachmentId, relativeUrl } = await connection.call<{ attachmentId: string; relativeUrl: string }>("attachments.createUploadUrl", about);
  if (one.transfer.signal.aborted) throw new Error("taken off");
  await uploadBytes(connection.url + relativeUrl, file, (share) => change(one.at, (list) => uploadProgress(list, id, share)), one.transfer.signal);
  // Known by the engine's id from here on too: a message names it so.
  held.set(attachmentId, one);
  return attachmentId;
}

async function transfer(nodeId: string, id: string): Promise<void> {
  const one = held.get(id);
  if (!one?.file) return;
  one.fromPage = false;
  one.up = sendUp(nodeId, id, one, one.file);
  try {
    const attachmentId = await one.up;
    change(one.at, (list) => uploadDone(list, id, attachmentId));
  } catch (error) {
    if (!one.transfer.signal.aborted) change(one.at, (list) => uploadFailed(list, id, messageOf(error)));
  }
}

/** The file itself the engine holds under `id`, while this run of the app still has it: a sent picture shows from it at once. */
export const heldFile = (id: string): File | undefined => held.get(id)?.file ?? undefined;

/** The bytes of a file the engine holds under `id`: this run's own, else the engine's, asked for as the chat page asks (`assets.createUrl`). */
export async function fetchFile({ id, name, mimeType = held.get(id)?.sent.mimeType }: Pick<SentFile, "id" | "name"> & Partial<Pick<SentFile, "mimeType">>): Promise<Blob> {
  const connection = engineLink.connection;
  if (!connection?.url) throw new Error("no engine");
  const { relativeUrl } = await connection.call<{ relativeUrl: string }>("assets.createUrl", {
    resource: { _tag: "attachment", attachmentId: id, fileName: name, ...(mimeType ? { mimeType } : {}), disposition: "inline" },
  });
  const answer = await fetch(connection.url + relativeUrl);
  if (!answer.ok) throw new Error(`picture ${answer.status}`);
  return answer.blob();
}

/** Gets the bytes of a picture put back after a restart, and holds them as those of one attached now. */
export async function holdBytes(id: string): Promise<void> {
  const one = held.get(id);
  if (!one || one.file) return;
  const blob = await fetchFile({ id, name: one.sent.name });
  one.file ??= new File([blob], one.sent.name, { type: one.sent.mimeType });
}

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

/**
 * A waiting message being changed has files of its own, beside those of the field: under this name in the same store, so
 * they are attached, sent up and counted as the field's are.
 */
export const editOf = (runId: string) => `edit:${runId}`;

/** Begins the change of a waiting message, with the words and the files it has. */
export function beginEdit(runId: string, text: string, files: readonly SentFile[]) {
  chatStore.getState().setDraft(editOf(runId), text);
  giveBackFiles(editOf(runId), files);
}

/** Takes a file off a message being changed. One the message has stays in the engine: the change may still be dropped. */
export function removeEditFile(runId: string, id: string, own: readonly SentFile[]) {
  if (!own.some((file) => file.id === id)) return removeFile(editOf(runId), id);
  dropRefs(editOf(runId), new Set([id]));
  change(editOf(runId), (list) => removeAttachment(list, id));
}

/** The change ends. Not `saved`, what was attached for it leaves the engine; what the message has is left alone. */
export function endEdit(runId: string, own: readonly SentFile[], saved: boolean) {
  const at = editOf(runId);
  if (!saved) for (const { id } of chatStore.getState().files[at] ?? []) if (!own.some((file) => file.id === id)) removeFile(at, id);
  change(at, () => []);
  chatStore.getState().setDraft(at, "");
}

/** What is written and attached at `from` goes after what is at `to`, its pictures counted on from there. */
export function moveDraft(from: string, to: string) {
  const { drafts, files, setDraft, setFiles } = chatStore.getState();
  const [there, moved] = [files[to] ?? [], files[from] ?? []];
  const count = (list: readonly Attachment[]) => list.filter((file) => file.image).length;
  const words = shiftImages(drafts[from] ?? "", count(there), count(moved));
  for (const { id } of moved) {
    const one = held.get(id);
    if (one) one.at = to;
  }
  setFiles(from, []);
  setDraft(from, "");
  setFiles(to, [...there, ...moved]);
  if (words.trim()) setDraft(to, drafts[to]?.trim() ? `${drafts[to]}\n\n${words}` : words);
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

/** The same for a message that waits for the engine to start: those not up yet go with it as they are (`here`). Null after a failure. */
export function filesToHold(nodeId: string): SentFile[] | null {
  const files = chatStore.getState().files[nodeId] ?? [];
  if (files.some((file) => file.state.status === "failed")) return null;
  return files.flatMap(({ id, state }): SentFile[] => {
    const known = state.status === "ready" ? state.uploadedId : id;
    const sent = held.get(known)?.sent;
    return sent ? [{ ...sent, id: known, ...(state.status === "ready" ? {} : { here: true }) }] : [];
  });
}

/** `files` with those that were still here up in the engine, under its ids. Rejects when one cannot go up. */
export function filesUp(nodeId: string, files: readonly SentFile[]): Promise<SentFile[]> {
  return Promise.all(
    files.map(async ({ here, ...file }) => {
      if (!here) return file;
      const one = held.get(file.id);
      if (!one?.file) throw new Error(messages(engineMessages).files.notKept);
      // One that failed goes up again, as its own press would have it.
      const id = await (one.up ??= sendUp(nodeId, file.id, one, one.file)).catch((error: unknown) => {
        one.up = undefined;
        throw error;
      });
      return { ...file, id };
    }),
  );
}

/** The files of a message that came back to the field, before those attached since. One not up yet waits there to be sent up again. */
export function giveBackFiles(nodeId: string, files: readonly SentFile[]) {
  for (const { id, here, ...sent } of files) if (!held.has(id) && !here) held.set(id, { at: nodeId, file: null, sent, transfer: new AbortController() });
  const t = messages(engineMessages);
  const back = files.map((file): Attachment => ({
    id: file.id,
    name: file.name,
    ...(file.type === "image" ? { image: true } : {}),
    ...(file.pick ? { pick: file.pick } : {}),
    state: file.here ? (held.get(file.id)?.file ? { status: "failed", reason: t.outOfReach } : { status: "failed", reason: t.files.notKept, final: true }) : { status: "ready", uploadedId: file.id },
  }));
  const known = new Set(files.map((file) => file.id));
  change(nodeId, (list) => [...back, ...list.filter((file) => !known.has(file.id))]);
}

/** A sent file read again, for its message to come back to the field: null for one that cannot be. */
export interface ReadBack {
  sent: SentFile;
  file: File | null;
}

/**
 * Reads the files of a sent message, before the chat goes back to before it: what the engine keeps of a message taken back
 * is its own affair, so they are attached anew, as the Chat view's page does.
 */
export const readBack = (files: readonly SentFile[]): Promise<ReadBack[]> =>
  Promise.all(
    files.map(async (sent) => {
      const file = heldFile(sent.id) ?? (await fetchFile(sent).then((blob) => new File([blob], sent.name, { type: sent.mimeType || blob.type })).catch((error: unknown) => (console.warn("a sent file could not be read", error), null)));
      return { sent, file };
    }),
  );

/** Attaches those files after what the field has. One that could not be read stands there too, and says so: its message named it. */
export function attachBack(nodeId: string, files: readonly ReadBack[]) {
  for (const { sent, file } of files) {
    if (file) attachFile(nodeId, file);
    else {
      const id = crypto.randomUUID();
      change(nodeId, (list) => uploadFailed(attach(list, { id, name: sent.name, image: sent.type === "image" }), id, messages(engineMessages).files.notRead, true));
    }
  }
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

/**
 * The files of the chat's draft as the Chat view's field has them now (`@/chat/client/drafts`). One taken off there was let go
 * of there, or went with its message: it only leaves this field. One still going up from here was not known there, and stays.
 */
export function takeFiles(nodeId: string, files: readonly DraftFile[], known: (file: Attachment) => boolean) {
  const before = chatStore.getState().files[nodeId] ?? [];
  const next = files.map(({ id, type, name, mimeType, sizeBytes, uploadedId, bytes, failed, pick: told }): Attachment => {
    const had = before.find((file) => file.id === id);
    const pick = had?.pick ?? told;
    const one = held.get(id) ?? held.get(had?.state.status === "ready" ? had.state.uploadedId : (uploadedId ?? id)) ?? { at: nodeId, file: null, sent: { type, name: name.slice(0, 255) || "file", mimeType, sizeBytes, ...(pick ? { pick } : {}) }, transfer: new AbortController(), fromPage: true };
    if (bytes) one.file ??= bytes;
    held.set(id, one);
    if (had?.state.status === "ready") return had;
    const as = { id, name, ...(type === "image" ? { image: true } : {}), ...(pick ? { pick } : {}) };
    if (uploadedId) {
      held.set(uploadedId, one);
      return { ...as, state: { status: "ready", uploadedId } };
    }
    if (had) return had;
    return { ...as, state: failed === undefined ? { status: "uploading", progress: 0 } : { status: "failed", reason: failed } };
  });
  const there = new Set(files.map((file) => file.id));
  const own = before.filter((file) => !there.has(file.id) && !known(file));
  for (const file of before) if (!there.has(file.id) && known(file) && file.state.status !== "ready") held.get(file.id)?.transfer.abort();
  change(nodeId, () => [...next, ...own]);
}

/** Whether a file goes up from here, and not from the Chat view's page. */
export const goesUpHere = ({ id, state }: Attachment) => state.status === "uploading" && !held.get(id)?.fromPage;

/** The Chat view's page is gone, with what it was sending up: that goes up from here. */
export function takeOverUploads() {
  for (const [nodeId, files] of Object.entries(chatStore.getState().files)) for (const file of files) if (file.state.status === "uploading" && !goesUpHere(file)) void transfer(nodeId, file.id);
}
