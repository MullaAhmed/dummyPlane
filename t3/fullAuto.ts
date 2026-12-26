// Full auto's quiet lines in the page's timeline (the app's src/agents/fullAutoLines.ts): the app sends them with each chat's
// agent (`agents`, `fullAuto`), and the timeline's patch (t3/manifest.json, MessagesTimeline.tsx) lays them among its rows
// here. The page neither makes nor changes one: each comes from the app's own judge of a call it let through.

/** One line as the app sends it. */
export type FullAutoLine = { id: string; at: number; text: string };

/** The row the patch draws for a line. */
export type FullAutoRow = { kind: "dp-full-auto"; id: string; createdAt: string; text: string };

const rowOfLine = new Map<string, FullAutoRow>();
const merged = new WeakMap<readonly object[], { lines: readonly FullAutoLine[]; rows: object[] }>();

const isLine = (line: unknown): line is FullAutoLine =>
  typeof line === "object" && line !== null && typeof (line as FullAutoLine).id === "string" && Number.isFinite((line as FullAutoLine).at) && typeof (line as FullAutoLine).text === "string";

/** The lines of an agent as the app sent them, the malformed left out. */
export const linesOf = (sent: unknown): FullAutoLine[] => (Array.isArray(sent) ? sent.filter(isLine) : []);

function rowOf(line: FullAutoLine): FullAutoRow {
  let row = rowOfLine.get(line.id);
  if (!row) {
    row = { kind: "dp-full-auto", id: line.id, createdAt: new Date(line.at).toISOString(), text: line.text };
    rowOfLine.set(line.id, row);
  }
  return row;
}

/**
 * The page's rows with the lines among them: each after the last row that began before it, where the step it let through is.
 * The same array back while there is nothing to add or nothing changed.
 */
export function withFullAutoRows<T extends object>(rows: T[], lines: readonly FullAutoLine[]): T[] {
  if (lines.length === 0) return rows;
  const known = merged.get(rows);
  if (known?.lines === lines) return known.rows as T[];
  const ordered = [...lines].sort((a, b) => a.at - b.at);
  const out: object[] = [];
  let next = 0;
  for (const row of rows) {
    const created = (row as { createdAt?: unknown }).createdAt;
    const start = typeof created === "string" ? Date.parse(created) : Number.NaN;
    while (Number.isFinite(start) && next < ordered.length && ordered[next]!.at < start) out.push(rowOf(ordered[next++]!));
    out.push(row);
  }
  while (next < ordered.length) out.push(rowOf(ordered[next++]!));
  merged.set(rows, { lines, rows: out });
  return out as T[];
}

/** The thread a path of the client names (`/<environment>/<thread>`). */
export function threadOfPath(path: string): string | undefined {
  const parts = path.split("/").filter(Boolean);
  return parts.length === 2 ? decodeURIComponent(parts[1]!) : undefined;
}
