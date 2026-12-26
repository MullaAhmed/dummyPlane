/**
 * The quiet lines Full auto leaves in a chat: one for each call it let through, where the step happened, in the canvas
 * card and in the page's view. They come from Rust's own judge alone (`full-auto-passed`, src-tauri/src/agents/full_auto.rs),
 * never from words an agent writes, and are never sent to the agent. Held while the app runs: after a reopen the record
 * is in Settings > Agents > Auto mode.
 */
import { createStore, useStore } from "zustand";
import { messages } from "@/i18n";
import { feedInput } from "@/engine/chatView";
import type { FeedInput, FeedRow } from "@/engine/feed";
import type { ChatState } from "@/engine/reducer";
import type { FullAutoPassed } from "@/ipc/fullAuto";
import { fullAutoMessages } from "./fullAutoMessages";

export interface FullAutoLine {
  id: string;
  /** Milliseconds since 1970. */
  at: number;
  text: string;
}

/** The most lines kept for one chat. */
const MOST = 200;

export const fullAutoLinesStore = createStore<{ lines: Readonly<Record<string, readonly FullAutoLine[]>> }>()(() => ({ lines: {} }));

const NONE: readonly FullAutoLine[] = [];
export const useFullAutoLines = (nodeId: string) => useStore(fullAutoLinesStore, (state) => state.lines[nodeId] ?? NONE);
export const fullAutoLinesOf = (nodeId: string) => fullAutoLinesStore.getState().lines[nodeId] ?? NONE;

let count = 0;

/** A call let through: a line for its node. */
export function addFullAutoLine(passed: FullAutoPassed): void {
  if (!passed.node) return;
  const line: FullAutoLine = { id: `full-auto:${passed.at}:${++count}`, at: passed.at, text: messages(fullAutoMessages).line(passed.what) };
  const { lines } = fullAutoLinesStore.getState();
  const kept = [...(lines[passed.node] ?? []), line];
  fullAutoLinesStore.setState({ lines: { ...lines, [passed.node]: kept.length > MOST ? kept.slice(kept.length - MOST) : kept } });
}

const timeOf = (iso: string | null | undefined): number | undefined => {
  const at = iso ? Date.parse(iso) : Number.NaN;
  return Number.isNaN(at) ? undefined : at;
};

/** The run a row is of; none for the plan. */
const runOf = (row: FeedRow): number | undefined => ("run" in row ? row.run : "entry" in row ? row.entry.run : undefined);

/**
 * When a row began, by the engine's own times: `entry.at` is a place in its run, not a time. A row that says none began
 * no sooner than its run. None when neither is known.
 */
function startOf(row: FeedRow, times: NonNullable<FeedInput["times"]>, runs: ReadonlyMap<number, number>): number | undefined {
  const run = runOf(row);
  const began = run === undefined ? undefined : runs.get(run);
  if (row.kind === "message") {
    const own = timeOf(times[row.id]?.startedAt);
    // Just sent, or being written and not placed yet: all that was let through came before it.
    if (row.entry.pending || (row.entry.streaming && own === undefined)) return Infinity;
    if (row.entry.role === "user") {
      // One that waited in the queue was written during the turn before: it stands where its own turn began.
      const known = [own, timeOf(row.entry.createdAt), began].filter((at) => at !== undefined);
      return known.length > 0 ? Math.max(...known) : undefined;
    }
    return own ?? began;
  }
  const first = row.kind === "work" ? row.steps[0]?.id : row.kind === "agents" ? row.agents[0]?.id : row.id;
  return timeOf(first === undefined ? undefined : times[first]?.startedAt) ?? began;
}

/** One row object per line, kept across calls so that nothing redraws for it. */
const rowOfLine = new Map<string, Extract<FeedRow, { kind: "notice" }>>();
function lineRow(line: FullAutoLine, run: number): FeedRow {
  const known = rowOfLine.get(line.id);
  if (known?.entry.run === run) return known;
  const row = { kind: "notice" as const, id: line.id, entry: { kind: "notice" as const, id: line.id, type: "full-auto", text: line.text, status: "completed", run, at: 0 } };
  rowOfLine.set(line.id, row);
  return row;
}

const merged = new WeakMap<readonly FeedRow[], readonly FeedRow[]>();

/**
 * The feed's rows with Full auto's lines among them, each after the last row that began before it: the step it let
 * through is in that row, and what is said next comes under it. The same array back while nothing changed.
 */
export function withFullAutoLines(rows: readonly FeedRow[], lines: readonly FullAutoLine[], state: ChatState): readonly FeedRow[] {
  if (lines.length === 0) return rows;
  const { times = {} } = feedInput(state);
  const runs = new Map<number, number>();
  for (const run of Object.values(state.runs)) {
    const at = timeOf(run.startedAt);
    if (at !== undefined) runs.set(run.ordinal, at);
  }
  const out: FeedRow[] = [];
  let next = 0;
  const ordered = [...lines].sort((a, b) => a.at - b.at);
  let run = 0;
  for (const row of rows) {
    const start = startOf(row, times, runs);
    while (start !== undefined && next < ordered.length && ordered[next]!.at < start) out.push(lineRow(ordered[next++]!, run));
    run = runOf(row) ?? run;
    out.push(row);
  }
  while (next < ordered.length) out.push(lineRow(ordered[next++]!, run));
  const known = merged.get(rows);
  if (known?.length === out.length && known.every((row, i) => row === out[i])) return known;
  merged.set(rows, out);
  return out;
}
