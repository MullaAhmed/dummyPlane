/*
 * Its rules follow upstream v0.1.16, packages/client-runtime/src/work-log/threadFeed.ts and presentation.ts,
 * written anew for dummyPlane's own shapes.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
/**
 * What the chat view lists, made from a chat's state by a pure function: the engine's order, the steps between two
 * messages in one row, sub-agents and the plan on rows of their own. What `ChatState` does not hold comes beside it,
 * keyed by the id of the entry it belongs to, so that an entry keeps giving the row its place.
 */
import { sameWords } from "./errorKinds";
import { activeRun, isSettled, type ChatMessage, type ChatNotice, type ChatRequestLine, type ChatState, type ChatTool } from "./reducer";

export type FeedRow =
  | { kind: "message"; id: string; entry: ChatMessage }
  /**
   * The steps between two messages, folded into one row; live while its run works and nothing came after it. A live row
   * with no step is the run's "Thinking": shown only while the run has nothing else to show.
   */
  | { kind: "work"; id: string; run: number; steps: ChatTool[]; live: boolean; files: number; ms: number | null }
  /** Neighbouring sub-agents of one run. */
  | { kind: "agents"; id: string; run: number; agents: FeedAgent[] }
  | { kind: "notice"; id: string; entry: ChatNotice }
  | { kind: "request"; id: string; entry: ChatRequestLine }
  | { kind: "plan"; id: string; steps: { title: string; state: "todo" | "doing" | "done" }[] }
  /** The plan the agent proposes, in Markdown, for the person to say yes to or to change (Plan only). */
  | { kind: "proposal"; id: string; run: number; markdown: string };

export interface FeedAgent {
  id: string;
  title: string;
  status: "running" | "done" | "failed";
  childThreadId: string | null;
  /** What it was asked, and what it answered: "" until there is one. */
  prompt: string;
  result: string;
}

export interface FeedInput {
  state: ChatState;
  /** Entries of type "subagent": these of the turn item (`turn-item.updated`). The status is the entry's. */
  agents?: Readonly<Record<string, { title: string; childThreadId: string | null; prompt?: string; result?: string }>>;
  /** Messages that are a sub-agent's answer handed back to the agent, by message id: whose, and whether it did its work. */
  results?: Readonly<Record<string, NonNullable<ChatMessage["result"]>>>;
  /** Entries of type "todo_list": the `steps` of the turn item (`turn-item.updated`), or of its plan (`plan.updated`). */
  plans?: Readonly<Record<string, readonly { text: string; status: "pending" | "running" | "completed" }[]>>;
  /** The plans the agent proposed, by entry: null for a call whose plan has an entry of its own, and is no step either. */
  proposals?: Readonly<Record<string, string | null>>;
  /** `startedAt` and `completedAt` of an entry's turn item (`turn-item.updated`). `ChatEntry.at` is a place, not a time. */
  times?: Readonly<Record<string, { startedAt: string | null; completedAt: string | null }>>;
  /** Entries of type "file_change": the `changes[].path` of the turn item. Without it, the entry's `fileName` is the one file. */
  changes?: Readonly<Record<string, readonly string[]>>;
}

/** Command titles that say nothing of the command. */
const WORDLESS = new Set(["Ran command", "Run command", "Command"]);
const COMMAND_STANDS: Record<string, string> = { completed: "Ran command", failed: "Failed command", cancelled: "Stopped command", interrupted: "Stopped command" };
const AGENT_STANDS: Record<string, FeedAgent["status"]> = { completed: "done", idle: "done", failed: "failed", cancelled: "failed", interrupted: "failed" };
const PLAN_STATE = { pending: "todo", running: "doing", completed: "done" } as const;

/** The steps made here rather than taken as they are, by their entry: the same object on each call, so its row is kept. */
const made = new WeakMap<ChatTool, ChatTool>();

function asStep(entry: ChatTool): ChatTool {
  const known = made.get(entry);
  if (known) return known;
  if (entry.type !== "command_execution" || entry.input?.trim() || (entry.title !== null && !WORDLESS.has(entry.title))) return entry;
  const step = { ...entry, title: COMMAND_STANDS[entry.status] ?? "Running command" };
  made.set(entry, step);
  return step;
}

/** The messages marked here as a sub-agent's answer: the same object while nothing changed, so its row is kept. */
const answered = new WeakMap<ChatMessage, ChatMessage>();

function withResult(entry: ChatMessage, result: ChatMessage["result"]): ChatMessage {
  if (!result) return entry;
  let marked = answered.get(entry);
  if (marked?.result?.name !== result.name || marked.result.ok !== result.ok) answered.set(entry, (marked = { ...entry, result }));
  return marked;
}

/** From the first step's start to the last one's end, or to the end of the reply that closes them. */
function elapsed(steps: readonly ChatTool[], closing: ChatMessage | undefined, times: NonNullable<FeedInput["times"]>): number | null {
  let from = Infinity;
  let to = -Infinity;
  for (const step of steps) {
    const span = times[step.id];
    if (span?.startedAt) from = Math.min(from, Date.parse(span.startedAt));
    if (span?.completedAt) to = Math.max(to, Date.parse(span.completedAt));
  }
  const closed = closing && times[closing.id]?.completedAt;
  if (closed) to = Math.max(to, Date.parse(closed));
  return from <= to ? to - from : null;
}

function filesOf(steps: readonly ChatTool[], changes: NonNullable<FeedInput["changes"]>): number {
  const paths = new Set<string>();
  for (const step of steps) {
    if (step.type !== "file_change") continue;
    const listed = changes[step.id];
    if (listed?.length) for (const path of listed) paths.add(path);
    else if (step.fileName) paths.add(step.fileName);
  }
  return paths.size;
}

const alike = <T>(a: readonly T[], b: readonly T[], one: (x: T, y: T) => boolean) => a.length === b.length && a.every((x, index) => one(x, b[index]));

/** Nothing a person would see changed from `old` to `row`, two rows of one id. */
function same(old: FeedRow, row: FeedRow): boolean {
  switch (row.kind) {
    case "work":
      return old.kind === "work" && old.run === row.run && old.live === row.live && old.files === row.files && old.ms === row.ms && alike(old.steps, row.steps, (a, b) => a === b);
    case "agents":
      return old.kind === "agents" && old.run === row.run && alike(old.agents, row.agents, (a, b) => a.id === b.id && a.title === b.title && a.status === b.status && a.childThreadId === b.childThreadId && a.prompt === b.prompt && a.result === b.result);
    case "plan":
      return old.kind === "plan" && alike(old.steps, row.steps, (a, b) => a.title === b.title && a.state === b.state);
    case "proposal":
      return old.kind === "proposal" && old.run === row.run && old.markdown === row.markdown;
    default:
      return old.kind === row.kind && "entry" in old && old.entry === row.entry;
  }
}

/** `previous`: the rows of the last call. A row nothing changed in is that same object. */
export function feedOf(input: FeedInput, previous: readonly FeedRow[] = []): FeedRow[] {
  const { state, agents = {}, results = {}, plans = {}, proposals = {}, times = {}, changes = {} } = input;
  const runs = new Map(Object.values(state.runs).map((run) => [run.ordinal, run]));
  let newest = 0;
  for (const run of runs.values()) if (run.begun && run.ordinal > newest) newest = run.ordinal;
  const before = new Map(previous.map((row) => [row.id, row]));
  const rows: FeedRow[] = [];
  const push = (row: FeedRow) => {
    const old = before.get(row.id);
    rows.push(old && same(old, row) ? old : row);
  };
  const thinking = (run: number) => push({ kind: "work", id: `work:thinking:${run}`, run, steps: [], live: true, files: 0, ms: null });
  /** The working run, until its place in the list is met: it may have no entry yet. */
  let unmet = activeRun(state)?.ordinal;

  const entries = state.entries;
  for (let from = 0, to = 0; from < entries.length; from = to) {
    const run = entries[from].run;
    while (to < entries.length && entries[to].run === run) to++;
    // What was just sent has no run yet (the highest number): the working run's Thinking still comes after it.
    if (unmet !== undefined && run > unmet && run !== Number.MAX_SAFE_INTEGER) {
      thinking(unmet);
      unmet = undefined;
    }
    const slice = entries.slice(from, to);
    const known = runs.get(run);
    const live = known !== undefined && known.begun && !isSettled(known.status);
    let steps: ChatTool[] = [];
    let group: FeedAgent[] = [];
    /** Nothing has shown since the person last spoke. */
    let quiet = true;
    /** `last`: nothing came after it yet. Steps that something followed are over, unless one of them still runs. */
    const close = (closing?: ChatMessage, last = false) => {
      const going = live && (last || steps.some(({ status }) => !isSettled(status)));
      if (steps.length > 0) push({ kind: "work", id: `work:${steps[0].id}`, run, steps, live: going, files: filesOf(steps, changes), ms: going ? null : elapsed(steps, closing, times) });
      if (group.length > 0) push({ kind: "agents", id: `agents:${group[0].id}`, run, agents: group });
      steps = [];
      group = [];
    };

    for (const entry of slice) {
      if (entry.kind === "message") {
        const reply = entry.role === "assistant";
        if (reply && !entry.text.trim()) continue;
        // Every word the agent said stays in view, a finished run's too: only its steps fold.
        close(reply ? entry : undefined);
        push({ kind: "message", id: entry.id, entry: withResult(entry, results[entry.id]) });
        quiet = !reply;
      } else if (entry.kind === "notice") {
        close();
        // What stopped the agent, which its CLI also wrote as a reply right before: said once, as the error it is.
        const last = rows.at(-1);
        if (entry.type === "error" && last?.kind === "message" && last.entry.role === "assistant" && last.entry.run === run && sameWords(last.entry.text, entry.text)) rows.pop();
        push({ kind: "notice", id: entry.id, entry });
      } else if (entry.kind === "request") {
        close();
        push({ kind: "request", id: entry.id, entry });
        quiet = false;
      } else if (proposals[entry.id] !== undefined || entry.type === "proposed_plan") {
        const markdown = proposals[entry.id];
        if (!markdown) continue;
        close();
        push({ kind: "proposal", id: entry.id, run, markdown });
        quiet = false;
      } else if (entry.type === "todo_list") {
        const plan = plans[entry.id];
        if (!plan?.length) continue;
        close();
        push({ kind: "plan", id: entry.id, steps: plan.map(({ text, status }) => ({ title: text, state: PLAN_STATE[status] ?? "todo" })) });
        quiet = false;
      } else if (entry.type === "subagent") {
        if (steps.length > 0) close();
        const agent = agents[entry.id];
        group.push({ id: entry.id, title: agent?.title || entry.title || "Sub-agent", status: AGENT_STANDS[entry.status] ?? "running", childThreadId: agent?.childThreadId ?? null, prompt: agent?.prompt ?? "", result: agent?.result ?? "" });
        quiet = false;
      } else {
        if (group.length > 0) close();
        steps.push(asStep(entry));
        quiet = false;
      }
    }
    close(undefined, true);
    if (run === unmet) {
      if (quiet) thinking(run);
      unmet = undefined;
    }
  }
  if (unmet !== undefined) thinking(unmet);
  return rows;
}
