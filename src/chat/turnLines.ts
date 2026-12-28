import type { Turn } from "@/engine/code/changes";
import type { FeedRow } from "@/engine/feed";

/** A turn that changed files, as its line in the conversation says it. */
export interface TurnLine {
  turn: number;
  files: number;
}

const NONE: ReadonlyMap<string, TurnLine> = new Map();

/**
 * The row each such turn ends at, under which its line stands: the last one of its run. `before`, the last answer, is
 * the answer again while it says the same: what is drawn from it is not drawn anew for a piece of text.
 */
export function turnLines(rows: readonly FeedRow[], turns: readonly Turn[], before: ReadonlyMap<string, TurnLine> = NONE): ReadonlyMap<string, TurnLine> {
  const changed = turns.filter((turn) => turn.fileCount > 0);
  if (changed.length === 0) return NONE;
  const ends = new Map<number, string>();
  for (const row of rows) {
    // The list of steps is of no run.
    if (row.kind === "plan") continue;
    ends.set("entry" in row ? row.entry.run : row.run, row.id);
  }
  const lines = new Map(
    changed.flatMap(({ turn, fileCount }): [string, TurnLine][] => {
      const id = ends.get(turn);
      return id === undefined ? [] : [[id, { turn, files: fileCount }]];
    }),
  );
  const same = lines.size === before.size && [...lines].every(([id, { turn, files }]) => before.get(id)?.turn === turn && before.get(id)?.files === files);
  return same ? before : lines;
}
