/**
 * The messages a person sent that the engine does not hold yet, and the field they are typed in. A message is drawn from
 * here until the engine's own copy (same message id) arrives, and comes back to the field when it did not arrive. Also
 * the editing of a message still queued. Plain data in, plain data out: the caller makes the ids and the engine's calls.
 */

export interface MessageIds {
  messageId: string;
  commandId: string;
}

export interface SentMessage extends MessageIds {
  text: string;
  /** `cut`: the connection was lost under its call, so nobody knows yet whether it arrived. `failed`: it did not. */
  state: "sending" | "cut" | "failed";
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
 * so the engine never takes one message twice; changed text is a new message under `fresh`. `message` is what to call
 * the engine with, null when there is nothing to send.
 */
export function send(_state: Sending, _fresh: MessageIds): { state: Sending; message: SentMessage | null } {
  throw new Error("send is not written yet");
}

/** The engine holds these message ids: their copies here go, and so does the field's text if it came back from one. */
export function confirmed(_state: Sending, _engineIds: readonly string[]): Sending {
  throw new Error("confirmed is not written yet");
}

/**
 * The call for `messageId` failed and it did not arrive. Its text goes back to an empty field; with something else typed
 * there, the message stays in `sent` as failed.
 */
export function notArrived(_state: Sending, _messageId: string): Sending {
  throw new Error("notArrived is not written yet");
}

/** The connection was lost under the call for `messageId`: it waits for the next snapshot to be settled. */
export function callCut(_state: Sending, _messageId: string): Sending {
  throw new Error("callCut is not written yet");
}

/** A snapshot came: a cut message it holds has arrived, one it lacks did not (`notArrived`). */
export function snapshotCame(_state: Sending, _engineIds: readonly string[]): Sending {
  throw new Error("snapshotCame is not written yet");
}

/** Sends a failed message again, under its own ids. `message` is null unless it is one that failed. */
export function sendAgain(_state: Sending, _messageId: string): { state: Sending; message: SentMessage | null } {
  throw new Error("sendAgain is not written yet");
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

export function editQueued(_queued: { messageId: string; runId: string; text: string }): QueuedEdit {
  throw new Error("editQueued is not written yet");
}

/**
 * The engine's runs changed (null: not known yet). Once the edited message's run is queued no more, the edit ends: a
 * changed text moves to the empty field. A save under way holds the edit until it ends.
 */
export function runsChanged(_edit: QueuedEdit, _runs: readonly QueuedRun[] | null, _field: string): EditOutcome {
  throw new Error("runsChanged is not written yet");
}

/** Claims the edit for a save; null while one is already under way. */
export function startSave(_edit: QueuedEdit): QueuedEdit | null {
  throw new Error("startSave is not written yet");
}

/** The save ended. Saved: the edit is over. Not saved: it stays open, or ends as `runsChanged` says if its run left. */
export function saveEnded(_edit: QueuedEdit, _saved: boolean, _runs: readonly QueuedRun[] | null, _field: string): EditOutcome {
  throw new Error("saveEnded is not written yet");
}
