/**
 * The quiet lines Full auto leaves in a chat: one for each call it let through, where the step happened, in the canvas
 * card and in T3's view. They come from Rust's own judge alone (`full-auto-passed`, src-tauri/src/agents/full_auto.rs),
 * never from words an agent writes, and are never sent to the agent. Held while the app runs: after a reopen the record
 * is in Settings > Agents > Auto mode.
 */
import { createStore, useStore } from "zustand";
import { messages } from "@/i18n";
import type { FeedRow } from "@/engine/feed";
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

/** When a row of the feed began, as far as it says: none for a row with no time. */
function startOf(row: FeedRow): number | undefined {
  switch (row.kind) {
    case "message":
    case "notice":
    case "request":
      return row.entry.at || undefined;
    case "work":
      return row.steps[0]?.at || undefined;
    default:
      return undefined;
  }
}

/** One row object per line, kept across calls so that nothing redraws for it. */
const rowOfLine = new Map<string, FeedRow>();
function lineRow(line: FullAutoLine, run: number): FeedRow {
  const known = rowOfLine.get(line.id);
  if (known) return known;
  const row: FeedRow = { kind: "notice", id: line.id, entry: { kind: "notice", id: line.id, type: "full-auto", text: line.text, status: "completed", run, at: line.at } };
  rowOfLine.set(line.id, row);
  return row;
}

const merged = new WeakMap<readonly FeedRow[], { lines: readonly FullAutoLine[]; rows: FeedRow[] }>();

/**
 * The feed's rows with Full auto's lines among them, each after the last row that began before it: the step it let
 * through is in that row. The same array back while nothing changed.
 */
export function withFullAutoLines(rows: readonly FeedRow[], lines: readonly FullAutoLine[]): readonly FeedRow[] {
  if (lines.length === 0) return rows;
  const known = merged.get(rows);
  if (known?.lines === lines) return known.rows;
  const out: FeedRow[] = [];
  let next = 0;
  const ordered = [...lines].sort((a, b) => a.at - b.at);
  let run = 0;
  for (const row of rows) {
    const start = startOf(row);
    while (start !== undefined && next < ordered.length && ordered[next]!.at < start) out.push(lineRow(ordered[next++]!, run));
    if ("run" in row && typeof row.run === "number") run = row.run;
    else if (row.kind !== "plan" && "entry" in row) run = row.entry.run;
    out.push(row);
  }
  while (next < ordered.length) out.push(lineRow(ordered[next++]!, run));
  merged.set(rows, { lines, rows: out });
  return out;
}
