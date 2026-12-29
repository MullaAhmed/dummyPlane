/**
 * The files attached to a message being written, and whether it may go yet. Only the state: the caller runs the
 * transfers and says what happened to each.
 */

import type { Picked } from "./picked";

export type UploadState =
  /** `progress` runs from 0 to 1. */
  | { status: "uploading"; progress: number }
  | { status: "ready"; uploadedId: string }
  /** `final`: the file itself is why, or it is not here any more. Sending it again would do nothing. */
  | { status: "failed"; reason: string; final?: true };

export interface Attachment {
  id: string;
  name: string;
  /** The agent can look at it: it has a place among the message's pictures (`./imageRefs.ts`). */
  image?: boolean;
  /** Something picked in the browser: what this picture is of (`./picked.ts`). */
  pick?: Picked;
  state: UploadState;
}

const start: UploadState = { status: "uploading", progress: 0 };

/** The file `id` moved on from `from`. In any other state, or taken off meanwhile, nothing changes. */
function move(list: readonly Attachment[], id: string, from: UploadState["status"], state: UploadState): Attachment[] {
  return list.map((file) => (file.id === id && file.state.status === from ? { ...file, state } : file));
}

/** A file picked: it starts uploading. The same id again changes nothing. */
export function attach(list: readonly Attachment[], file: { id: string; name: string; image?: boolean; pick?: Picked }): Attachment[] {
  return list.some((other) => other.id === file.id) ? [...list] : [...list, { id: file.id, name: file.name, ...(file.image ? { image: true } : {}), ...(file.pick ? { pick: file.pick } : {}), state: start }];
}

/** News of a transfer under way. An upload that ended, or a file taken off, is left as it is. */
export function uploadProgress(list: readonly Attachment[], id: string, progress: number): Attachment[] {
  const bounded = Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : 0;
  return move(list, id, "uploading", { status: "uploading", progress: bounded });
}

export function uploadDone(list: readonly Attachment[], id: string, uploadedId: string): Attachment[] {
  return move(list, id, "uploading", { status: "ready", uploadedId });
}

export function uploadFailed(list: readonly Attachment[], id: string, reason: string, final = false): Attachment[] {
  return move(list, id, "uploading", { status: "failed", reason, ...(final ? { final } : {}) });
}

/** Starts a failed upload again, from nothing. */
export function retryUpload(list: readonly Attachment[], id: string): Attachment[] {
  return move(list, id, "failed", start);
}

export function removeAttachment(list: readonly Attachment[], id: string): Attachment[] {
  return list.filter((file) => file.id !== id);
}

/**
 * The uploaded ids a message goes with, in the order attached; else why it waits: a failure, which needs the person, is
 * said before an upload still running.
 */
export function readyToSend(list: readonly Attachment[]): { uploadedIds: string[] } | { waitsFor: "uploading" | "failed" } {
  if (list.some((file) => file.state.status === "failed")) return { waitsFor: "failed" };
  const uploadedIds: string[] = [];
  for (const { state } of list) {
    if (state.status !== "ready") return { waitsFor: "uploading" };
    uploadedIds.push(state.uploadedId);
  }
  return { uploadedIds };
}
