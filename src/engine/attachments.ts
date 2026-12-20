/**
 * The files attached to a message being written, and whether it may go yet. Only the state: the caller runs the
 * transfers and says what happened to each.
 */

export type UploadState =
  /** `progress` runs from 0 to 1. */
  | { status: "uploading"; progress: number }
  | { status: "ready"; uploadedId: string }
  | { status: "failed"; reason: string };

export interface Attachment {
  id: string;
  name: string;
  state: UploadState;
}

/** A file picked: it starts uploading. The same id again changes nothing. */
export function attach(_list: readonly Attachment[], _file: { id: string; name: string }): Attachment[] {
  throw new Error("attach is not written yet");
}

/** News of a transfer under way. An upload that ended, or a file taken off, is left as it is. */
export function uploadProgress(_list: readonly Attachment[], _id: string, _progress: number): Attachment[] {
  throw new Error("uploadProgress is not written yet");
}

export function uploadDone(_list: readonly Attachment[], _id: string, _uploadedId: string): Attachment[] {
  throw new Error("uploadDone is not written yet");
}

export function uploadFailed(_list: readonly Attachment[], _id: string, _reason: string): Attachment[] {
  throw new Error("uploadFailed is not written yet");
}

/** Starts a failed upload again, from nothing. */
export function retryUpload(_list: readonly Attachment[], _id: string): Attachment[] {
  throw new Error("retryUpload is not written yet");
}

export function removeAttachment(_list: readonly Attachment[], _id: string): Attachment[] {
  throw new Error("removeAttachment is not written yet");
}

/**
 * The uploaded ids a message goes with, in the order attached; else why it waits: a failure, which needs the person, is
 * said before an upload still running.
 */
export function readyToSend(_list: readonly Attachment[]): { uploadedIds: string[] } | { waitsFor: "uploading" | "failed" } {
  throw new Error("readyToSend is not written yet");
}
