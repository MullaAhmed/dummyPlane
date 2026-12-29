/**
 * A chat's state, built from the engine's thread stream (`orchestration.subscribeThread`) by pure functions: the first
 * item is a `snapshot` of the thread, then `event`s and `text-delta`s. The shapes are the engine's (orchestration V2,
 * read from a real 4-turn chat: D:/temp/t3/engine/spike/stream.json); everything is read defensively, since a field the
 * engine adds or drops must not break the view.
 */

import { readAttached, type NamedFile } from "./together/attached";
import { ownWords } from "./connection";
import { withoutMark } from "./requests";
import { fromEngine } from "./picked";
import type { SentFile } from "./sentMessages";
import { stopBy, type StopBy } from "./stops";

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
  /** It did not reach the engine, and waits here to be sent again or dropped. Still `pending` too: the engine has no such message. */
  unsent?: true;
  /** Sent while the engine starts: it goes once the chat can talk. Still `pending` too. */
  waits?: true;
  /** The files that went with it. */
  files?: readonly SentFile[];
  /** Files an imported message only names, with the line that does (`./together/attached.ts`). */
  named?: readonly NamedFile[];
  /** Sent by an agent, or by dummyPlane, as the engine keeps it (`creationSource`): not the person's (`./together/sender.ts` says whose). */
  by?: "agent";
  /**
   * The engine does not know who wrote it: a message of a conversation it imported from a saved session
   * (`creationSource` "server"), where the CLI's transcript kept no word of it. `./together/sender.ts` asks what
   * dummyPlane handed (`./together/handed.ts`) before it calls it anyone's.
   */
  origin?: "unknown";
  /** What a sub-agent of the agent's own (its CLI's) answered, which the engine hands it back as a message: whose it is. */
  result?: { name: string; ok: boolean };
  /** When the person or another agent wrote it, as the engine keeps it (ISO): the time under it in the feed. Not kept on a reply: it comes after its first words, and would make a still row new (`./stillChat.ts`). */
  createdAt?: string;
  /**
   * Handed to the agent at work by its hook (`./together/mailbox.ts`): not a message of the engine's, which never
   * echoes it, so it is kept here as it is, where it was read.
   */
  handed?: true;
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
  /** It left the queue, and did not go back to it: one cancelled before that never took place. */
  begun: boolean;
  /** When the engine began it, once it said so. */
  startedAt?: string;
  /** Its turn among the queued runs, when the engine gave one. */
  turn?: number;
  /** The queue does not move until it is resumed. */
  held?: true;
}

/** One of the engine's records as it sent it, read field by field: any of them may be missing. */
export type Raw = Record<string, unknown>;

/** What the engine last said of each of these, whole and by its id: what a view reads beyond the entries (`./chatView.ts`). */
export interface ChatRecords {
  items: Record<string, Raw>;
  requests: Record<string, Raw>;
  checkpoints: Record<string, Raw>;
  plans: Record<string, Raw>;
  subagents: Record<string, Raw>;
  /** The provider's turns (a model request and the tool calls it made): their token usage moves as each message ends. */
  turns: Record<string, Raw>;
  /** The thread's own record: its worktree, its pull requests, who started it. Null until the engine has the thread. */
  thread: Raw | null;
}

export interface ChatState {
  /** In the conversation's order (`ordered`). */
  entries: ChatEntry[];
  /** The person's messages whose run never began: waiting in the queue (`queuedMessages`), or taken out of it. */
  unbegun: ChatMessage[];
  /** The place the engine gave each message, by its id: it may come before or after the message itself. */
  places: Record<string, { run: number; at: number }>;
  records: ChatRecords;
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
  /** The engine left the older turns of a long chat out: `wholeChat` (`./chatSession.ts`) reads them. */
  more?: boolean;
}

/** A message that waits its turn behind the work under way: out of the conversation until its run starts. */
export interface QueuedMessage {
  runId: string;
  messageId: string;
  text: string;
  /** As `ChatMessage.by`. */
  by?: "agent";
  /** What it goes with. */
  files?: readonly SentFile[];
  /** The queue does not move: the run before was stopped, and waits to be resumed. */
  held: boolean;
}

export const emptyChat: ChatState = {
  entries: [],
  unbegun: [],
  places: {},
  records: { items: {}, requests: {}, checkpoints: {}, plans: {}, subagents: {}, turns: {}, thread: null },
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

type Rec = Raw;
const rec = (value: unknown): Rec | undefined => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Rec) : undefined);
const str = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
const num = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);

/** Turn items that are no line of their own: the messages are drawn from `message.updated`, approvals from their requests. */
const NOT_A_LINE = new Set(["user_message", "assistant_message", "reasoning", "approval_request", "checkpoint", "run_interrupt_request"]);
/** Turn items the engine writes in its own words. */
const NOTICES = new Set(["system_notice", "run_interrupt_result"]);
/** Steps that are something even without a word of their own: the view shows what they hold (`./chatView.ts`). */
const WORDLESS = new Set(["subagent", "todo_list", "proposed_plan"]);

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

/**
 * Where a message or a step of the engine's stands. One brought in with a saved session is no run's (t3 0.1.16: an
 * `import:` thread, `runId` none): it was said before every run of the chat's own, never last as one not placed yet.
 */
function orderOf(state: ChatState, raw: Rec): number {
  return !str(raw.runId) && str(raw.threadId)?.startsWith("import:") ? 0 : runOrdinal(state, raw.runId);
}

/** The run took place, and still stands: not taken back by a rewind. */
const stands = (run: ChatRun) => run.begun && run.status !== "rolled_back";

/** The runs a rewind took back, by ordinal: nothing of them is in the conversation any more, whatever still comes of them. */
const undoneRuns = (state: ChatState) => new Set(Object.values(state.runs).filter((run) => run.status === "rolled_back").map((run) => run.ordinal));

/** The run the newest text belongs to: a delta names no run. */
function workingRun(state: ChatState): number {
  const ordinals = Object.values(state.runs).filter(stands).map((run) => run.ordinal);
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
  const index = state.entries.findIndex((one) => one.id === entry.id);
  const previous = index < 0 ? undefined : state.entries[index];
  if (!previous && undoneRuns(state).has(entry.run)) return state;
  const place = at ?? (previous && previous.run === entry.run ? previous.at : guess(state, entry));
  const placed = { ...entry, at: place };
  const entries = previous ? [...state.entries] : [...state.entries, placed];
  if (previous) entries[index] = placed;
  // Text that streams keeps its place: nothing to sort.
  const moved = !previous || previous.run !== placed.run || previous.at !== placed.at;
  return { ...state, entries: moved ? ordered(entries) : entries, seen: previous ? state.seen : state.seen + 1 };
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
  const place = { run: orderOf(state, item), at };
  const move = <T extends ChatEntry>(entry: T): T => (entry.id === id ? { ...entry, ...place } : entry);
  return sorted({ ...state, places: { ...state.places, [id]: place }, entries: ordered(state.entries.map(move)), unbegun: state.unbegun.map(move) });
}

function filesOf(value: unknown): SentFile[] {
  return list(value).flatMap((one) => {
    const raw = rec(one);
    const id = str(raw?.id);
    const name = str(raw?.name);
    return raw && id && name ? [{ type: raw.type === "image" ? ("image" as const) : ("file" as const), id, name, mimeType: str(raw.mimeType) ?? "", sizeBytes: num(raw.sizeBytes) ?? 0 }] : [];
  });
}

/**
 * Whether an agent, or dummyPlane, sent a message. The engine (t3 0.1.16) writes the session's owner as `createdBy` over
 * the "agent" it is sent with, and keeps `creationSource`: "mcp" for each line of ours (`./together/lines.ts`), "web" for
 * what the person writes.
 */
const sentByAgent = (payload: Rec) => payload.creationSource === "mcp" || payload.createdBy === "agent";
/** Imported from a saved session (t3 0.1.16: `createdBy` "system", `creationSource` "server"): whose it is, nobody told the engine. */
const unknownOrigin = (payload: Rec) => payload.creationSource === "server" || payload.createdBy === "system";

/** A message as the engine tells it, at the place it gave it, if any. */
function messageOf(state: ChatState, payload: Rec): ChatMessage | null {
  const id = str(payload.id);
  const role = payload.role === "user" || payload.role === "assistant" ? payload.role : undefined;
  if (!id || !role) return null;
  const place = state.places[id];
  const unknown = role === "user" && !sentByAgent(payload) && unknownOrigin(payload);
  const told = str(payload.text) ?? "";
  // A saved session keeps a file as a line of text: read back as the file, and only there.
  const read = unknown ? readAttached(told) : { text: told };
  // What was picked in the browser, and any link of the chat page's, as this app's own field writes them.
  const own = role === "user" ? fromEngine(read.text, payload.context, filesOf(payload.attachments)) : { text: read.text, files: filesOf(payload.attachments) };
  const files = [...own.files, ...(read.files ?? [])];
  return { kind: "message", id, role, text: own.text, ...(read.named ? { named: read.named } : {}), ...(role === "user" && sentByAgent(payload) ? { by: "agent" as const } : unknown ? { origin: "unknown" as const } : {}), ...(files.length > 0 ? { files } : {}), ...(role === "user" && typeof payload.createdAt === "string" ? { createdAt: payload.createdAt } : {}), streaming: payload.streaming === true, run: place?.run ?? orderOf(state, payload), at: place?.at ?? 0 };
}

function withMessage(state: ChatState, payload: Rec): ChatState {
  const message = messageOf(state, payload);
  if (!message) return state;
  const { id } = message;
  const waiting = state.unbegun.some((one) => one.id === id);
  return sorted(upsert(waiting ? { ...state, unbegun: state.unbegun.filter((one) => one.id !== id) } : state, message, state.places[id]?.at));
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

/** The arguments that say what a tool was used on, the most telling first. */
const TELLING = ["file_path", "notebook_path", "path", "command", "query", "pattern", "url", "description", "prompt", "title"];

/** Text worth a line from a tool's input: a command's line, the argument that says what it was used on, or all of them, cut short. */
function inputText(input: unknown): string | undefined {
  if (typeof input === "string") return input.slice(0, 200);
  if (input === undefined || input === null) return undefined;
  const given = rec(input);
  const telling = TELLING.map((key) => given?.[key]).find((value) => typeof value === "string" && value.trim() !== "");
  if (typeof telling === "string") return telling.slice(0, 200);
  try {
    return JSON.stringify(input).slice(0, 200);
  } catch {
    return undefined;
  }
}

/** The line of the conversation a turn item is, its place aside; null for one that has none. */
function lineOf(state: ChatState, item: Rec): ChatEntry | null {
  const id = str(item.id);
  const type = str(item.type);
  // The engine readies the folder before each run and says so with a command of its own: no step of the agent's.
  if (!id || !type || id.includes("workspace-preparation")) return null;
  const run = orderOf(state, item);
  if (type === "approval_request") {
    const requestId = str(item.requestId);
    const prompt = str(item.prompt);
    return requestId ? { kind: "request", id, requestId, requestKind: str(item.requestKind) ?? "", ...(prompt ? { prompt: withoutMark(prompt) } : {}), run, at: 0 } : null;
  }
  if (NOT_A_LINE.has(type)) return null;
  const status = str(item.status) ?? "";
  if (NOTICES.has(type)) {
    const text = ownWords(str(item.title) ?? str(item.message) ?? "");
    return text ? { kind: "notice", id, type, text, status, run, at: 0 } : null;
  }
  // Why a turn failed, in the engine's words: a line of its own where it happened, never a step folded among the agent's.
  const failure = type === "error" ? str(rec(item.failure)?.message) : undefined;
  if (failure) return { kind: "notice", id, type, text: ownWords(failure), status, run, at: 0 };
  const title = str(item.title) ?? null;
  const toolName = str(item.toolName);
  const fileName = str(item.fileName);
  const input = inputText(item.input);
  // A step with no words to show: one of a newer engine's, say. No blank line for it.
  if (!title && !toolName && !fileName && !input && !WORDLESS.has(type)) return null;
  return { kind: "tool", id, type, title, ...(toolName ? { toolName } : {}), ...(fileName ? { fileName } : {}), ...(input ? { input } : {}), status, run, at: 0 };
}

/** An approval's words and its run, which its turn item says. */
function asked(item: Rec): { requestId: string; prompt?: string; runId?: string } | null {
  const requestId = item.type === "approval_request" ? str(item.requestId) : undefined;
  return requestId ? { requestId, prompt: withoutMark(str(item.prompt) ?? ""), runId: str(item.runId) } : null;
}

const withRecord = (state: ChatState, kind: Exclude<keyof ChatRecords, "thread">, payload: Rec): ChatState => {
  const id = str(payload.id);
  return id ? { ...state, records: { ...state.records, [kind]: { ...state.records[kind], [id]: payload } } } : state;
};

function withTurnItem(before: ChatState, item: Rec): ChatState {
  let state = withRecord(before, "items", item);
  if (item.type === "user_message" || item.type === "assistant_message") return withPlace(state, item);
  const request = asked(item);
  if (request?.prompt) state = { ...state, prompts: { ...state.prompts, [request.requestId]: request.prompt } };
  if (request?.runId) state = { ...state, requestRuns: { ...state.requestRuns, [request.requestId]: request.runId } };
  const line = lineOf(state, item);
  return line ? upsert(state, line, num(item.ordinal)) : state;
}

function withRequest(before: ChatState, payload: Rec): ChatState {
  const id = str(payload.id);
  if (!id) return before;
  const state = withRecord(before, "requests", payload);
  const status = payload.status === "pending" ? "pending" : "resolved";
  const approval: ChatApproval = {
    id,
    kind: str(payload.kind) ?? "",
    status,
    ...(str(payload.decision) ? { decision: str(payload.decision) } : {}),
  };
  return { ...state, approvals: { ...state.approvals, [id]: approval } };
}

/** A run as the engine tells it, over what was known of it. */
function runOf(state: ChatState, payload: Rec): ChatRun | null {
  const id = str(payload.id);
  if (!id) return null;
  const previous = state.runs[id];
  const status = str(payload.status) ?? previous?.status ?? "";
  const ordinal = num(payload.ordinal) ?? previous?.ordinal ?? runOrdinal(state, id);
  const startedAt = str(payload.startedAt) ?? previous?.startedAt;
  // A message handed to the work under way can go back to the queue: where it stands now decides.
  const begun = status === "cancelled" ? previous?.begun === true || startedAt !== undefined : status !== "queued";
  const turn = num(payload.queuePosition);
  return { id, ordinal, status, begun, ...(startedAt !== undefined ? { startedAt } : {}), ...(turn !== undefined ? { turn } : {}), ...(payload.queueHeld === true ? { held: true as const } : {}) };
}

/**
 * A run's news. One that settles ends its Stop and its messages' streaming: an interrupted reply gets no final update.
 * One a rewind took back leaves the conversation with all it holds.
 */
function withRun(state: ChatState, payload: Rec): ChatState {
  const run = runOf(state, payload);
  if (!run) return state;
  const runs = { ...state.runs, [run.id]: run };
  if (!isSettled(run.status)) return sorted({ ...state, runs });
  const stopping = state.stopping.filter((runId) => runId !== run.id);
  if (run.status === "rolled_back") {
    const stays = (entry: ChatEntry) => entry.run !== run.ordinal;
    return sorted({ ...state, runs, stopping, entries: state.entries.filter(stays), unbegun: state.unbegun.filter(stays) });
  }
  const entries = state.entries.map((entry) => (entry.kind === "message" && entry.streaming && entry.run === run.ordinal ? { ...entry, streaming: false } : entry));
  return sorted({ ...state, runs, stopping, entries });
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
      const settled = requestId !== undefined && state.approvals[requestId]?.status === "pending" && payload.status !== "pending";
      return withRequest(settled ? withoutErrors(asked) : asked, payload);
    }
    case "run.created":
    case "run.updated": {
      // The chat went on to other work: what was refused before it is over.
      const next = withRun(state, payload);
      const run = activeRun(next);
      return run && run.id !== activeRun(state)?.id ? withoutErrors(next) : next;
    }
    case "checkpoint.captured":
      return withRecord(state, "checkpoints", payload);
    case "plan.updated":
      return withRecord(state, "plans", payload);
    case "subagent.updated":
      return withRecord(state, "subagents", payload);
    case "provider-turn.updated":
      return withRecord(state, "turns", payload);
    default:
      // Most news of the thread itself (renamed, pinned, settled, its pull requests read again) carry it whole.
      return str(event.type)?.startsWith("thread.") && str(payload.id) && str(payload.projectId) ? { ...state, records: { ...state.records, thread: payload } } : state;
  }
}

/**
 * The chat as the engine's snapshot holds it: its earlier messages, runs, steps and requests. A chat reopened after a
 * restart shows its history from it. What was sent from here and not echoed yet is kept; errors are not.
 */
export function fromSnapshot(previous: ChatState, projection: Rec, snapshotSequence: number, more = false): ChatState {
  // Launched once the engine holds the thread itself; a snapshot without it would have the first message dispatched to nothing.
  const launched = previous.launched || str(rec(projection.thread)?.id) !== undefined;
  const records = (value: unknown) => list(value).map(rec).filter((one): one is Rec => one !== undefined);
  const byId = (all: Rec[]) => Object.fromEntries(all.flatMap((one) => (str(one.id) ? [[one.id as string, one] as [string, Rec]] : [])));
  let state: ChatState = { ...emptyChat, launched, snapshotSequence, ...(more ? { more } : {}) };
  for (const run of records(projection.runs)) state = withRun(state, run);
  for (const request of records(projection.runtimeRequests)) state = withRequest(state, request);
  const items = records(projection.turnItems);
  const places: ChatState["places"] = {};
  const prompts: ChatState["prompts"] = {};
  const requestRuns: ChatState["requestRuns"] = { ...state.requestRuns };
  // A chat can hold thousands of steps: they are put in order once, at the end, not one by one.
  const entries = new Map<string, ChatEntry>();
  const messages = new Map(Object.entries(byId(records(projection.messages))));
  for (const item of items) {
    const at = num(item.ordinal);
    const messageId = item.type === "user_message" || item.type === "assistant_message" ? str(item.messageId) : undefined;
    if (messageId) {
      if (at !== undefined) places[messageId] = { run: orderOf(state, item), at };
      // An item whose message the snapshot leaves out says its words itself.
      if (!messages.has(messageId)) messages.set(messageId, { ...item, id: messageId, role: item.type === "user_message" ? "user" : "assistant" });
      continue;
    }
    const request = asked(item);
    if (request?.prompt) prompts[request.requestId] = request.prompt;
    if (request?.runId) requestRuns[request.requestId] = request.runId;
    const line = lineOf(state, item);
    if (line) entries.set(line.id, { ...line, at: at ?? 0 });
  }
  state = {
    ...state,
    places,
    prompts,
    requestRuns,
    records: {
      items: byId(items),
      requests: byId(records(projection.runtimeRequests)),
      checkpoints: byId(records(projection.checkpoints)),
      plans: byId(records(projection.plans)),
      subagents: byId(records(projection.subagents)),
      turns: byId(records(projection.providerTurns)),
      thread: rec(projection.thread) ?? null,
    },
  };
  const unplaced: Rec[] = [];
  for (const [id, payload] of messages) {
    const message = messageOf(state, payload);
    if (message && places[id]) entries.set(id, message);
    else if (message) unplaced.push(payload);
  }
  const undone = undoneRuns(state);
  const standing = ordered([...entries.values()].filter((entry) => !undone.has(entry.run)));
  // What the working run says is still being written; what a settled one said is not.
  const settled = new Set(Object.values(state.runs).filter((run) => isSettled(run.status)).map((run) => run.ordinal));
  state = sorted({ ...state, seen: standing.length, entries: standing.map((entry) => (entry.kind === "message" && entry.streaming && settled.has(entry.run) ? { ...entry, streaming: false } : entry)) });
  // Messages no item placed: in the order they were made.
  unplaced.sort((a, b) => (str(a.createdAt) ?? "").localeCompare(str(b.createdAt) ?? ""));
  for (const message of unplaced) state = withMessage(state, message);
  const known = new Set([...state.entries, ...state.unbegun].map((entry) => entry.id));
  const unechoed = previous.entries.filter((entry) => entry.kind === "message" && (entry.pending || entry.handed) && !known.has(entry.id));
  const stopping = previous.stopping.filter((id) => state.runs[id] && !isSettled(state.runs[id].status));
  return { ...state, entries: ordered([...state.entries, ...unechoed]), stopping, seen: state.seen + unechoed.length };
}

/** One item of the thread's stream applied to the chat. */
export function applyItem(state: ChatState, raw: unknown): ChatState {
  const item = rec(raw);
  if (!item) return state;
  if (item.kind === "snapshot") {
    const projection = rec(item.projection);
    return projection ? fromSnapshot(state, projection, num(item.snapshotSequence) ?? -1, item.hasMoreHistory === true) : state;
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
export function withSent(state: ChatState, id: string, text: string, files?: readonly SentFile[], by?: "agent"): ChatState {
  return upsert(state, { kind: "message", id, role: "user", text, ...(by ? { by } : {}), ...(files?.length ? { files } : {}), streaming: false, pending: true, run: Number.MAX_SAFE_INTEGER, at: 0 }, undefined);
}

/**
 * Another agent's line its hook handed to the agent at work: shown where it was read, in the run under way, as an
 * agent's message (`./together/sender.ts` says whose).
 */
export function withHanded(state: ChatState, id: string, text: string): ChatState {
  const run = activeRun(state)?.ordinal ?? Number.MAX_SAFE_INTEGER;
  return upsert(state, { kind: "message", id, role: "user", text, by: "agent", handed: true, streaming: false, run, at: 0 }, undefined);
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

/** A message sent while the engine starts (`withSent`) waits for it. */
export function withWaiting(state: ChatState, id: string): ChatState {
  return { ...state, entries: state.entries.map((entry) => (entry.id === id && entry.kind === "message" ? { ...entry, waits: true as const } : entry)) };
}

/** A send that did not reach the engine, whose message stays in view: something else is being written in the field. */
export function withUnsent(state: ChatState, id: string): ChatState {
  return { ...state, entries: state.entries.map((entry) => (entry.id === id && entry.kind === "message" ? { ...entry, waits: undefined, unsent: true as const } : entry)) };
}

/** The engine holds this message: it echoed it, or a snapshot has it. */
export const holdsMessage = (state: ChatState, id: string) =>
  state.unbegun.some((message) => message.id === id) || state.entries.some((entry) => entry.id === id && entry.kind === "message" && !entry.pending);

/** What went wrong, said once however often it is tried again. */
export function withError(state: ChatState, message: string): ChatState {
  return { ...state, errors: [...state.errors.filter((error) => error !== message), message].slice(-3) };
}

/** The errors are over: the chat went on, a later try went through, or the person closed them. */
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
    return message ? [{ runId: run.id, messageId: message.id, text: message.text, ...(message.by ? { by: message.by } : {}), ...(message.files ? { files: message.files } : {}), held: run.held === true }] : [];
  });
}

/** `queued`: nothing works, and a message waits its turn. `stopped`: the person's own Stop ended the last run; `interrupted`: anything else cut it off. */
export type ChatPhase = "idle" | "queued" | "running" | "stopping" | "stopped" | "interrupted" | "failed";

/** The run the chat rests on. */
const lastRun = (state: ChatState) =>
  Object.values(state.runs)
    .filter(stands)
    .sort(newestFirst)[0];

/** Who asked for the stop of the chat's last run, the first to ask; undefined when nobody did. */
export function lastStop(state: ChatState): StopBy | undefined {
  const run = lastRun(state);
  if (!run) return undefined;
  const asked = Object.values(state.records.items)
    .filter((item) => item.type === "run_interrupt_request" && item.runId === run.id && item.status !== "cancelled")
    .sort((a, b) => (num(a.ordinal) ?? 0) - (num(b.ordinal) ?? 0))[0];
  return asked && stopBy(asked.message);
}

/** Where the chat stands: the work under way (or being stopped), what waits to start, else how the last run ended. */
export function chatPhase(state: ChatState): ChatPhase {
  const active = activeRun(state);
  if (active) return state.stopping.includes(active.id) ? "stopping" : "running";
  if (queuedRuns(state).some((run) => !run.held)) return "queued";
  const last = lastRun(state);
  if (last?.status === "failed") return "failed";
  if (last?.status === "interrupted" || last?.status === "cancelled") return lastStop(state) === "person" ? "stopped" : "interrupted";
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
