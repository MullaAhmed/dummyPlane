/**
 * A chat's state, built from the engine's thread stream (`orchestration.subscribeThread`) by pure functions: the first
 * item is a `snapshot` of the thread, then `event`s and `text-delta`s. The shapes are the engine's (orchestration V2,
 * read from a real 4-turn chat: D:/temp/t3/engine/spike/stream.json); everything is read defensively, since a field the
 * engine adds or drops must not break the view.
 */

/**
 * A message of the conversation. `pending`: sent from here, not echoed by the engine yet. Every entry has `run`, the
 * ordinal of its run, and `at`, its place in it: the engine's own number (`ordinal`), or the best guess until it says it.
 */
export interface ChatMessage {
  kind: "message";
  id: string;
  role: "user" | "assistant";
  text: string;
  streaming: boolean;
  pending?: true;
  run: number;
  at: number;
}

/** What the agent did between its words: a tool call, a file it changed, a command it ran. One quiet line each. */
export interface ChatTool {
  kind: "tool";
  id: string;
  type: string;
  title: string | null;
  toolName?: string;
  fileName?: string;
  input?: string;
  status: string;
  run: number;
  at: number;
}

/** A line the engine wrote itself: a notice (a tool server that needs a sign-in), the end of an interrupted run. */
export interface ChatNotice {
  kind: "notice";
  id: string;
  type: string;
  text: string;
  status: string;
  run: number;
  at: number;
}

/**
 * The transcript's record of what the agent asked leave for, where it asked: the request itself is answered on a card
 * pinned out of the list (`ChatNode`), where rows arriving above cannot move it under the pointer.
 */
export interface ChatRequestLine {
  kind: "request";
  id: string;
  requestId: string;
  requestKind: string;
  prompt?: string;
  run: number;
  at: number;
}

export type ChatEntry = ChatMessage | ChatTool | ChatNotice | ChatRequestLine;

/** What the agent asks leave for. Its words (`prompt`) come on a turn item of their own, an event after the request. */
export interface ChatApproval {
  id: string;
  kind: string;
  status: "pending" | "resolved";
  decision?: string;
  prompt?: string;
}

export interface ChatRun {
  id: string;
  ordinal: number;
  status: string;
  /** It left the queue: one cancelled before that never took place. */
  begun: boolean;
  /** Its turn among the queued runs, when the engine gave one. */
  turn?: number;
  /** The queue does not move until it is resumed. */
  held?: true;
}

export interface ChatState {
  /** In the conversation's order (`ordered`). */
  entries: ChatEntry[];
  /** The person's messages whose run never began: waiting in the queue (`queuedMessages`), or taken out of it. */
  unbegun: ChatMessage[];
  /** The place the engine gave each message, by its id: it may come before or after the message itself. */
  places: Record<string, { run: number; at: number }>;
  approvals: Record<string, ChatApproval>;
  /** An approval's words by request id, kept apart: they may come before or after the request itself. */
  prompts: Record<string, string>;
  /** The run each request was asked in: a request left pending by a run that settled waits on nothing any more. */
  requestRuns: Record<string, string>;
  runs: Record<string, ChatRun>;
  /** The runs a Stop was asked for, until each settles: the engine can take seconds, and its text goes on meanwhile. */
  stopping: string[];
  errors: string[];
  /** The engine knows this thread: a snapshot of it came. Until then the first message launches it. */
  launched: boolean;
  /** Items at or under it are in the snapshot already: a replayed one is not applied twice. */
  snapshotSequence: number;
  /** Arrival counter: the order of what the engine gave no place yet. */
  seen: number;
  /** A piece of live text was lost: what is shown is right but not whole, and the thread must be read again. */
  missed: boolean;
}

/** A message that waits its turn behind the work under way: out of the conversation until its run starts. */
export interface QueuedMessage {
  runId: string;
  messageId: string;
  text: string;
  /** The queue does not move: the run before was stopped, and waits to be resumed. */
  held: boolean;
}

export const emptyChat: ChatState = {
  entries: [],
  unbegun: [],
  places: {},
  approvals: {},
  prompts: {},
  requestRuns: {},
  runs: {},
  stopping: [],
  errors: [],
  launched: false,
  snapshotSequence: -1,
  seen: 0,
  missed: false,
};

/** A run that ended: everything else (queued, preparing, starting, running, waiting, or a status not known yet) still runs. */
const SETTLED = new Set(["completed", "interrupted", "failed", "cancelled", "rolled_back"]);
export const isSettled = (status: string) => SETTLED.has(status);

type Rec = Record<string, unknown>;
const rec = (value: unknown): Rec | undefined => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Rec) : undefined);
const str = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
const num = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** Turn items that are no line of their own: the messages are drawn from `message.updated`, approvals from their requests. */
const NOT_A_LINE = new Set(["user_message", "assistant_message", "reasoning", "approval_request", "checkpoint", "run_interrupt_request"]);
/** Turn items the engine writes in its own words. */
const NOTICES = new Set(["system_notice", "run_interrupt_result"]);

/**
 * A run's ordinal: from its record, else from its id, which the engine writes `run:thread:<id>:ordinal:<n>`. A message
 * of a run not known yet goes last.
 */
function runOrdinal(state: ChatState, runId: unknown): number {
  const id = str(runId);
  if (!id) return Number.MAX_SAFE_INTEGER;
  const known = state.runs[id]?.ordinal;
  if (known !== undefined) return known;
  const match = /:ordinal:(\d+)$/.exec(id);
  return match ? Number(match[1]) : Number.MAX_SAFE_INTEGER;
}

/** The run the newest text belongs to: a delta names no run. */
function workingRun(state: ChatState): number {
  const ordinals = Object.values(state.runs).filter((run) => run.begun).map((run) => run.ordinal);
  return ordinals.length > 0 ? Math.max(...ordinals) : Number.MAX_SAFE_INTEGER;
}

/** The conversation's order: run by run, then by the engine's own places. */
export function ordered(entries: readonly ChatEntry[]): ChatEntry[] {
  return [...entries].sort((a, b) => a.run - b.run || a.at - b.at);
}

/** Between two of the engine's places, which are whole numbers. */
const STEP = 0.001;

/** Where an entry the engine gave no place yet goes: a message of the person's opens its run, the rest comes last in it. */
function guess(state: ChatState, entry: ChatEntry): number {
  if (entry.run === Number.MAX_SAFE_INTEGER) return state.seen;
  if (entry.kind === "message" && entry.role === "user") return 0;
  return Math.max(0, ...state.entries.filter((other) => other.run === entry.run).map((other) => other.at)) + STEP;
}

/** `state` with `entry` in place of the entry of the same id, or added. `at` is its place when the engine said it. */
function upsert(state: ChatState, entry: ChatEntry, at: number | undefined): ChatState {
  const previous = state.entries.find((one) => one.id === entry.id);
  const place = at ?? (previous && previous.run === entry.run ? previous.at : guess(state, entry));
  const placed = { ...entry, at: place };
  const entries = previous ? state.entries.map((one) => (one === previous ? placed : one)) : [...state.entries, placed];
  return { ...state, entries: ordered(entries), seen: previous ? state.seen : state.seen + 1 };
}

/**
 * The runs whose message is out of the conversation, by ordinal: taken out of the queue, or waiting in it. One with
 * nothing ahead of it starts at once: its message stays in view, rather than leave and come back.
 */
function unbegunRuns(state: ChatState): Set<number> {
  const next = activeRun(state) ? undefined : queuedRuns(state).find((run) => !run.held);
  return new Set(Object.values(state.runs).filter((run) => !run.begun && run !== next).map((run) => run.ordinal));
}

/** Moves the person's messages in and out of the conversation as their runs begin. */
function sorted(state: ChatState): ChatState {
  const out = unbegunRuns(state);
  const leaving = state.entries.filter((entry): entry is ChatMessage => entry.kind === "message" && entry.role === "user" && out.has(entry.run));
  const coming = state.unbegun.filter((entry) => !out.has(entry.run));
  if (leaving.length === 0 && coming.length === 0) return state;
  const entries = ordered([...state.entries.filter((entry) => !leaving.includes(entry as ChatMessage)), ...coming]);
  return { ...state, entries, unbegun: [...state.unbegun.filter((entry) => !coming.includes(entry)), ...leaving] };
}

/** The place the engine gives a message, on a turn item of its own which names it. */
function withPlace(state: ChatState, item: Rec): ChatState {
  const id = str(item.messageId);
  const at = num(item.ordinal);
  if (!id || at === undefined) return state;
  const place = { run: runOrdinal(state, item.runId), at };
  const move = <T extends ChatEntry>(entry: T): T => (entry.id === id ? { ...entry, ...place } : entry);
  return sorted({ ...state, places: { ...state.places, [id]: place }, entries: ordered(state.entries.map(move)), unbegun: state.unbegun.map(move) });
}

function withMessage(state: ChatState, payload: Rec): ChatState {
  const id = str(payload.id);
  const role = payload.role === "user" || payload.role === "assistant" ? payload.role : undefined;
  if (!id || !role) return state;
  const place = state.places[id];
  const message: ChatMessage = {
    kind: "message",
    id,
    role,
    text: str(payload.text) ?? "",
    streaming: payload.streaming === true,
    run: place?.run ?? runOrdinal(state, payload.runId),
    at: 0,
  };
  const waiting = state.unbegun.some((one) => one.id === id);
  return sorted(upsert(waiting ? { ...state, unbegun: state.unbegun.filter((one) => one.id !== id) } : state, message, place?.at));
}

/**
 * A delta appends at `offset`: from before the end, the engine sends a piece again, and the text is cut there first. From
 * past the end, a piece in between was lost: what is here stays as it is, and the thread is to be read again (`missed`).
 */
function withDelta(state: ChatState, item: Rec): ChatState {
  const id = str(item.id);
  const offset = num(item.offset) ?? 0;
  if (!id) return state;
  const entry = state.entries.find((one) => one.id === id);
  const message = entry?.kind === "message" ? entry : undefined;
  const before = message?.text ?? "";
  if (offset > before.length) return state.missed ? state : { ...state, missed: true };
  const place = state.places[id];
  return upsert(
    state,
    {
      kind: "message",
      id,
      role: message?.role ?? "assistant",
      text: before.slice(0, offset) + (str(item.chunk) ?? ""),
      streaming: item.done !== true,
      run: place?.run ?? message?.run ?? workingRun(state),
      at: 0,
    },
    place?.at ?? message?.at,
  );
}

/** Text worth a line from a tool's input: a command's line, or its arguments, cut short. */
function inputText(input: unknown): string | undefined {
  if (typeof input === "string") return input.slice(0, 200);
  if (input === undefined || input === null) return undefined;
  try {
    return JSON.stringify(input).slice(0, 200);
  } catch {
    return undefined;
  }
}

function withTurnItem(state: ChatState, item: Rec): ChatState {
  const id = str(item.id);
  const type = str(item.type);
  const at = num(item.ordinal);
  if (!id || !type) return state;
  if (type === "approval_request") {
    const requestId = str(item.requestId);
    if (!requestId) return state;
    const prompt = str(item.prompt);
    const runId = str(item.runId);
    const noted: ChatState = {
      ...state,
      ...(prompt ? { prompts: { ...state.prompts, [requestId]: prompt } } : {}),
      ...(runId ? { requestRuns: { ...state.requestRuns, [requestId]: runId } } : {}),
    };
    const requestKind = str(item.requestKind) ?? "";
    return upsert(noted, { kind: "request", id, requestId, requestKind, ...(prompt ? { prompt } : {}), run: runOrdinal(state, item.runId), at: 0 }, at);
  }
  if (type === "user_message" || type === "assistant_message") return withPlace(state, item);
  if (NOT_A_LINE.has(type)) return state;
  // The engine readies the folder before each run and says so with a command of its own: no step of the agent's.
  if (id.includes("workspace-preparation")) return state;
  const run = runOrdinal(state, item.runId);
  const status = str(item.status) ?? "";
  if (NOTICES.has(type)) {
    const text = str(item.title) ?? str(item.message) ?? "";
    if (!text) return state;
    return upsert(state, { kind: "notice", id, type, text, status, run, at: 0 }, at);
  }
  const title = str(item.title) ?? null;
  const toolName = str(item.toolName);
  const fileName = str(item.fileName);
  const input = inputText(item.input);
  // A step with no words to show: one of a newer engine's, say. No blank line for it.
  if (!title && !toolName && !fileName && !input) return state;
  const tool: ChatTool = {
    kind: "tool",
    id,
    type,
    title,
    ...(toolName ? { toolName } : {}),
    ...(fileName ? { fileName } : {}),
    ...(input ? { input } : {}),
    status,
    run,
    at: 0,
  };
  return upsert(state, tool, at);
}

function withRequest(state: ChatState, payload: Rec): ChatState {
  const id = str(payload.id);
  if (!id) return state;
  const status = payload.status === "pending" ? "pending" : "resolved";
  const approval: ChatApproval = {
    id,
    kind: str(payload.kind) ?? "",
    status,
    ...(str(payload.decision) ? { decision: str(payload.decision) } : {}),
  };
  return { ...state, approvals: { ...state.approvals, [id]: approval } };
}

/** A run's news. One that settles ends its Stop and its messages' streaming: an interrupted reply gets no final update. */
function withRun(state: ChatState, payload: Rec): ChatState {
  const id = str(payload.id);
  if (!id) return state;
  const previous = state.runs[id];
  const status = str(payload.status) ?? previous?.status ?? "";
  const ordinal = num(payload.ordinal) ?? previous?.ordinal ?? runOrdinal(state, id);
  const begun = previous?.begun === true || (status !== "queued" && status !== "cancelled") || str(payload.startedAt) !== undefined;
  const turn = num(payload.queuePosition);
  const run: ChatRun = { id, ordinal, status, begun, ...(turn !== undefined ? { turn } : {}), ...(payload.queueHeld === true ? { held: true as const } : {}) };
  const runs = { ...state.runs, [id]: run };
  if (!isSettled(status)) return sorted({ ...state, runs });
  const entries = state.entries.map((entry) => (entry.kind === "message" && entry.streaming && entry.run === ordinal ? { ...entry, streaming: false } : entry));
  return sorted({ ...state, runs, entries, stopping: state.stopping.filter((runId) => runId !== id) });
}

function withEvent(state: ChatState, event: Rec): ChatState {
  const payload = rec(event.payload);
  if (!payload) return state;
  switch (event.type) {
    case "message.updated":
      return withMessage(state, payload);
    case "turn-item.updated":
      return withTurnItem(state, payload);
    case "runtime-request.updated": {
      // The request names no run; its event does.
      const requestId = str(payload.id);
      const runId = str(event.runId);
      const asked = requestId && runId ? { ...state, requestRuns: { ...state.requestRuns, [requestId]: runId } } : state;
      return withRequest(asked, payload);
    }
    case "run.created":
    case "run.updated":
      return withRun(state, payload);
    default:
      return state;
  }
}

/**
 * The chat as the engine's snapshot holds it: its earlier messages, runs, steps and requests. A chat reopened after a
 * restart shows its history from it. What was sent from here and not echoed yet is kept; errors are not.
 */
export function fromSnapshot(previous: ChatState, projection: Rec, snapshotSequence: number): ChatState {
  // Launched once the engine holds the thread itself; a snapshot without it would have the first message dispatched to nothing.
  const launched = previous.launched || str(rec(projection.thread)?.id) !== undefined;
  let state: ChatState = { ...emptyChat, launched, snapshotSequence };
  for (const run of list(projection.runs)) {
    const r = rec(run);
    if (r) state = withRun(state, r);
  }
  const messages = new Map<string, Rec>();
  for (const message of list(projection.messages)) {
    const m = rec(message);
    const id = m && str(m.id);
    if (m && id) messages.set(id, m);
  }
  // The turn items say the order; a message is drawn where its item stands, with the message's own latest text.
  const items = list(projection.turnItems)
    .map(rec)
    .filter((item): item is Rec => item !== undefined)
    .sort((a, b) => (num(a.ordinal) ?? 0) - (num(b.ordinal) ?? 0));
  for (const item of items) {
    const messageId = str(item.messageId);
    if ((item.type === "user_message" || item.type === "assistant_message") && messageId) {
      const message = messages.get(messageId) ?? { ...item, id: messageId, role: item.type === "user_message" ? "user" : "assistant" };
      messages.delete(messageId);
      state = withMessage(withPlace(state, item), message);
    } else {
      state = withTurnItem(state, item);
    }
  }
  // Messages no item placed: in the order they were made.
  const rest = [...messages.values()].sort((a, b) => (str(a.createdAt) ?? "").localeCompare(str(b.createdAt) ?? ""));
  for (const message of rest) state = withMessage(state, message);
  for (const request of list(projection.runtimeRequests)) {
    const r = rec(request);
    if (r) state = withRequest(state, r);
  }
  const known = new Set([...state.entries, ...state.unbegun].map((entry) => entry.id));
  const unechoed = previous.entries.filter((entry) => entry.kind === "message" && entry.pending && !known.has(entry.id));
  const stopping = previous.stopping.filter((id) => state.runs[id] && !isSettled(state.runs[id].status));
  return { ...state, entries: ordered([...state.entries, ...unechoed]), stopping, seen: state.seen + unechoed.length };
}

/** One item of the thread's stream applied to the chat. */
export function applyItem(state: ChatState, raw: unknown): ChatState {
  const item = rec(raw);
  if (!item) return state;
  if (item.kind === "snapshot") {
    const projection = rec(item.projection);
    return projection ? fromSnapshot(state, projection, num(item.snapshotSequence) ?? -1) : state;
  }
  // Already in the snapshot: a stream resumed after it replays from its sequence.
  const sequence = num(item.sequence);
  if (sequence !== undefined && sequence <= state.snapshotSequence) return state;
  if (item.kind === "event") {
    const event = rec(item.event);
    return event ? withEvent(state, event) : state;
  }
  // Deltas of a turn item are the agent's thinking: not drawn.
  if (item.kind === "text-delta" && item.target === "message") return withDelta(state, item);
  return state;
}

/** A message sent from here, drawn at once, last; the engine's echo of the same id takes its place. */
export function withSent(state: ChatState, id: string, text: string): ChatState {
  return upsert(state, { kind: "message", id, role: "user", text, streaming: false, pending: true, run: Number.MAX_SAFE_INTEGER, at: 0 }, undefined);
}

/** A Stop was asked for `runId`: it reads "Stopping…" until that run settles. */
export function withStopAsked(state: ChatState, runId: string): ChatState {
  return state.stopping.includes(runId) ? state : { ...state, stopping: [...state.stopping, runId] };
}

/** A Stop that did not reach the engine: the run goes on, and no longer reads as stopping. */
export function withStopFailed(state: ChatState, runId: string): ChatState {
  return { ...state, stopping: state.stopping.filter((id) => id !== runId) };
}

/** A send that did not reach the engine: its message is taken back, so the text can be sent again. */
export function withSendFailed(state: ChatState, id: string): ChatState {
  return { ...state, entries: state.entries.filter((entry) => entry.id !== id) };
}

export function withError(state: ChatState, message: string): ChatState {
  return { ...state, errors: [...state.errors, message].slice(-3) };
}

export function withoutErrors(state: ChatState): ChatState {
  return state.errors.length === 0 ? state : { ...state, errors: [] };
}

/** The engine has the thread now (its launch answered): later messages are dispatched to it, not launched. */
export function withLaunched(state: ChatState): ChatState {
  return state.launched ? state : { ...state, launched: true };
}

const newestFirst = (a: ChatRun, b: ChatRun) => b.ordinal - a.ordinal;

/** The run that works now, the one a Stop stops: never a message queued behind it. A late update of an older run changes nothing. */
export function activeRun(state: ChatState): ChatRun | undefined {
  return Object.values(state.runs)
    .filter((run) => run.begun && !isSettled(run.status))
    .sort(newestFirst)[0];
}

const queuedRuns = (state: ChatState) =>
  Object.values(state.runs)
    .filter((run) => run.status === "queued")
    .sort((a, b) => (a.turn ?? a.ordinal) - (b.turn ?? b.ordinal));

/** The messages that wait their turn, in the order they will run. */
export function queuedMessages(state: ChatState): QueuedMessage[] {
  return queuedRuns(state).flatMap((run) => {
    const message = state.unbegun.find((one) => one.run === run.ordinal);
    return message ? [{ runId: run.id, messageId: message.id, text: message.text, held: run.held === true }] : [];
  });
}

/** `queued`: nothing works, and a message waits its turn. */
export type ChatPhase = "idle" | "queued" | "running" | "stopping" | "interrupted" | "failed";

/** Where the chat stands: the work under way (or being stopped), what waits to start, else how the last run ended. */
export function chatPhase(state: ChatState): ChatPhase {
  const active = activeRun(state);
  if (active) return state.stopping.includes(active.id) ? "stopping" : "running";
  if (queuedRuns(state).some((run) => !run.held)) return "queued";
  const last = Object.values(state.runs)
    .filter((run) => run.begun)
    .sort(newestFirst)[0];
  if (last?.status === "failed") return "failed";
  if (last?.status === "interrupted" || last?.status === "cancelled") return "interrupted";
  return "idle";
}

/**
 * The approvals the agent waits on, oldest first, each with its words when they came. One whose run settled (stopped
 * while it asked) waits on nothing: it is no longer offered, whatever the engine left its status at.
 */
export function pendingApprovals(state: ChatState): ChatApproval[] {
  const runSettled = (id: string) => {
    const run = state.runs[state.requestRuns[id] ?? ""];
    return run !== undefined && isSettled(run.status);
  };
  return Object.values(state.approvals)
    .filter((approval) => approval.status === "pending" && !runSettled(approval.id))
    .map((approval) => (state.prompts[approval.id] ? { ...approval, prompt: state.prompts[approval.id] } : approval));
}
