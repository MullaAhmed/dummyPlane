import type { Turn } from "@/engine/code/changes";
import type { FeedRow } from "@/engine/feed";

/** A turn that changed files, as its line in the conversation says it. */
export interface TurnLine {
  turn: number;
  files: number;
}

const NONE: ReadonlyMap<string, TurnLine> = new Map();

/** The row each such turn ends at, under which its line stands: the last one of its run. */
export function turnLines(rows: readonly FeedRow[], turns: readonly Turn[]): ReadonlyMap<string, TurnLine> {
  const changed = turns.filter((turn) => turn.fileCount > 0);
  if (changed.length === 0) return NONE;
  const ends = new Map<number, string>();
  for (const row of rows) {
    // The plan is of no run.
    if (row.kind === "plan") continue;
    ends.set("entry" in row ? row.entry.run : row.run, row.id);
  }
  return new Map(
    changed.flatMap(({ turn, fileCount }): [string, TurnLine][] => {
      const id = ends.get(turn);
      return id === undefined ? [] : [[id, { turn, files: fileCount }]];
    }),
  );
}
