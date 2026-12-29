/*
 * Code from upstream v0.1.16, apps/web/src/components/chat/optimisticUserMessages.ts and
 * packages/client-runtime/src/queuedRunEdit.ts, rewritten for dummyPlane.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */

/**
 * The messages a person sent that the engine does not hold yet, and the field they are typed in. A message is drawn from
 * here until the engine's own copy (same message id) arrives, and comes back to the field when it did not arrive. Also
 * the editing of a message still queued. Plain data in, plain data out: the caller makes the ids and the engine's calls.
 */

import type { Picked } from "./picked";

export interface MessageIds {
  messageId: string;
  commandId: string;
}

/** A file that went with a message: the engine has it, under `id`. */
export interface SentFile {
  type: "image" | "file";
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  /** Not up in the engine yet: `id` is the app's own, and its bytes are in this run of the app alone (`./chatFiles.ts`). */
  here?: true;
  /** Something picked in the browser: what this picture is of (`./picked.ts`). */
  pick?: Picked;
}

export interface SentMessage extends MessageIds {
  text: string;
  files?: readonly SentFile[];
  /**
   * `cut`: the connection was lost under its call, so nobody knows yet whether it arrived. `failed`: it did not.
   * `waiting`: sent while the engine starts, and handed to nobody yet: it goes once the chat can talk.
   */
  state: "sending" | "cut" | "failed" | "waiting";
}

export interface MessageField {
  text: string;
  /** The message that did not arrive, when the field's text came back from it. */
  returned?: SentMessage;
}

export interface Sending {
  field: MessageField;
  /** Drawn after the engine's own messages, in the order sent. */
  sent: readonly SentMessage[];
}

/**
 * Sends the field's text: the field empties and the message joins `sent`. Text that came back unchanged keeps its ids,
 * so the engine never takes one message twice; changed text, or other `files`, make a new message under `fresh`.
 * `message` is what to call the engine with, null when there is nothing to send.
 */
export function send(state: Sending, fresh: MessageIds, files: readonly SentFile[] = []): { state: Sending; message: SentMessage | null } {
  const { text, returned } = state.field;
  if (!text.trim() && files.length === 0) return { state, message: null };
  const same = returned?.text === text && (returned.files ?? []).map((file) => file.id).join() === files.map((file) => file.id).join();
  const { messageId, commandId } = same ? returned : fresh;
  const message: SentMessage = { messageId, commandId, text, ...(files.length > 0 ? { files } : {}), state: "sending" };
  return { state: { field: { text: "" }, sent: [...state.sent, message] }, message };
}

/** The engine holds these message ids: their copies here go, and so does the field's text if it came back from one. */
export function confirmed(state: Sending, engineIds: readonly string[]): Sending {
  const held = new Set(engineIds);
  const sent = state.sent.filter((message) => !held.has(message.messageId));
  const { text, returned } = state.field;
  // Edited since, the text stays, but as a message of its own: the old ids are taken.
  const field = returned && held.has(returned.messageId) ? { text: text === returned.text ? "" : text } : state.field;
  return field === state.field && sent.length === state.sent.length ? state : { field, sent };
}

const withState = (state: Sending, message: SentMessage, next: SentMessage["state"]): Sending => ({
  ...state,
  sent: state.sent.map((other) => (other === message ? { ...message, state: next } : other)),
});

/**
 * The call for `messageId` failed and it did not arrive. Its text goes back to an empty field; with something else typed
 * there, the message stays in `sent` as failed.
 */
export function notArrived(state: Sending, messageId: string): Sending {
  const message = state.sent.find((other) => other.messageId === messageId);
  if (!message) return state;
  if (state.field.text.trim()) return withState(state, message, "failed");
  return { field: { text: message.text, returned: { ...message, state: "failed" } }, sent: state.sent.filter((other) => other !== message) };
}

/** The message `messageId`, about to go, waits for the engine to have started instead. */
export function hold(state: Sending, messageId: string): Sending {
  const message = state.sent.find((other) => other.messageId === messageId && other.state === "sending");
  return message ? withState(state, message, "waiting") : state;
}

/** The first message that waits goes now. In one step: it is never taken twice. */
export function release(state: Sending): { state: Sending; message: SentMessage | null } {
  const first = state.sent.find((message) => message.state === "waiting");
  if (!first) return { state, message: null };
  const next = withState(state, first, "sending");
  return { state: next, message: next.sent.find((message) => message.messageId === first.messageId) ?? null };
}

/** The files of `messageId` are up: it names them by the engine's ids. */
export function withFiles(state: Sending, messageId: string, files: readonly SentFile[]): Sending {
  return { ...state, sent: state.sent.map((message) => (message.messageId === messageId ? { ...message, files } : message)) };
}

/** The connection was lost under the call for `messageId`: it waits for the next snapshot to be settled. */
export function callCut(state: Sending, messageId: string): Sending {
  const message = state.sent.find((other) => other.messageId === messageId && other.state === "sending");
  return message ? withState(state, message, "cut") : state;
}

/** A snapshot came: a cut message it holds has arrived, one it lacks did not (`notArrived`). */
export function snapshotCame(state: Sending, engineIds: readonly string[]): Sending {
  const settled = confirmed(state, engineIds);
  return settled.sent.filter((message) => message.state === "cut").reduce((next, message) => notArrived(next, message.messageId), settled);
}

/** Sends a failed message again, under its own ids. `message` is null unless it is one that failed. */
export function sendAgain(state: Sending, messageId: string): { state: Sending; message: SentMessage | null } {
  const failed = state.sent.find((message) => message.messageId === messageId && message.state === "failed");
  if (!failed) return { state, message: null };
  const next = withState(state, failed, "sending");
  return { state: next, message: next.sent.find((message) => message.messageId === messageId) ?? null };
}

/** Drops a message that did not arrive, or that waits for the engine, for good. */
export function discard(state: Sending, messageId: string): Sending {
  const sent = state.sent.filter((message) => message.messageId !== messageId || (message.state !== "failed" && message.state !== "waiting"));
  return sent.length === state.sent.length ? state : { ...state, sent };
}

/** A queued message open for editing. `before` is its text when the edit began. */
export interface QueuedEdit {
  messageId: string;
  runId: string;
  before: string;
  text: string;
  saving: boolean;
}

export interface QueuedRun {
  id: string;
  status: string;
}

export interface EditOutcome {
  /** The edit still open, null once it ended. */
  edit: QueuedEdit | null;
  /** The message field after it. */
  field: string;
  /** Changed text that had no empty field to go to: for the caller to put aside, never to drop. */
  aside: string | null;
}

export function editQueued({ messageId, runId, text }: { messageId: string; runId: string; text: string }): QueuedEdit {
  return { messageId, runId, before: text, text, saving: false };
}

/**
 * The engine's runs changed (null: not known yet). Once the edited message's run is queued no more, the edit ends: a
 * changed text moves to the empty field. A save under way holds the edit until it ends.
 */
export function runsChanged(edit: QueuedEdit, runs: readonly QueuedRun[] | null, field: string): EditOutcome {
  const waits = edit.saving || runs === null || runs.some((run) => run.id === edit.runId && run.status === "queued");
  if (waits) return { edit, field, aside: null };
  // An edit cleared to nothing has nothing to put back.
  if (edit.text === edit.before || !edit.text.trim()) return { edit: null, field, aside: null };
  return field.trim() ? { edit: null, field, aside: edit.text } : { edit: null, field: edit.text, aside: null };
}

/** Claims the edit for a save; null while one is already under way. */
export function startSave(edit: QueuedEdit): QueuedEdit | null {
  return edit.saving ? null : { ...edit, saving: true };
}

/** The save ended. Saved: the edit is over. Not saved: it stays open, or ends as `runsChanged` says if its run left. */
export function saveEnded(edit: QueuedEdit, saved: boolean, runs: readonly QueuedRun[] | null, field: string): EditOutcome {
  return saved ? { edit: null, field, aside: null } : runsChanged({ ...edit, saving: false }, runs, field);
}
