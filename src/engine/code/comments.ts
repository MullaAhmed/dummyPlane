/*
 * Parts copied from upstream v0.1.16, apps/web/src/reviewCommentContext.ts and packages/shared/src/diffExcerpt.ts,
 * rewritten for dummyPlane's own diff rows.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
/**
 * A remark on lines of a diff, or of a file, that goes to the agent with the code it is about.
 */
import type { DiffLine } from "@/review/review";

export interface LineComment {
  id: string;
  path: string;
  of: "diff" | "file";
  /** The lines' numbers: `+2`, `-3 to -5` in a diff (by change), `L2 to L4` in a file. */
  range: string;
  /** What the person wrote; empty to quote the code alone. */
  note: string;
  /** Diff rows under their `@@` headers, or the file's own lines. */
  code: string;
  /** The first row it quoted, to find it again once the diff is read again: its place among the rows, and its number. */
  at: number;
  line: number;
}

const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

/** A row of a diff that is code, with its number on each side and its place in the rows given. */
interface Row {
  row: number;
  change: "context" | "add" | "delete";
  oldLineNumber: number | null;
  newLineNumber: number | null;
  /** Where the row sits on each side, the side it takes no line of included. */
  oldPosition: number;
  newPosition: number;
  content: string;
}

function codeRows(lines: readonly DiffLine[]): Row[] {
  const rows: Row[] = [];
  let old = 1;
  let next = 1;
  lines.forEach((line, row) => {
    if (line.kind === "hunk") {
      const hunk = HUNK.exec(line.text);
      // A side with no lines names the line before the hunk.
      old = Number(hunk?.[1] ?? 0) + (hunk?.[2] === "0" ? 1 : 0);
      next = Number(hunk?.[3] ?? 0) + (hunk?.[4] === "0" ? 1 : 0);
    } else if (line.kind !== "meta") {
      const change = line.kind === "add" ? "add" : line.kind === "del" ? "delete" : "context";
      rows.push({ row, change, oldLineNumber: change === "add" ? null : old, newLineNumber: change === "delete" ? null : next, oldPosition: old, newPosition: next, content: line.text });
      if (change !== "add") old++;
      if (change !== "delete") next++;
    }
  });
  return rows;
}

const MARKS = { add: "+", delete: "-", context: " " } as const;
const marked = (row: Row) => `${MARKS[row.change]}${row.content}`;
const numberOf = (row: Row) => row.newLineNumber ?? row.oldLineNumber ?? 0;

/** The rows as a unified diff. A selection may span hunks, so each unbroken run gets a header of its own. */
function excerpt(rows: readonly Row[]): string {
  const runs: Row[][] = [];
  let previous: Row | undefined;
  for (const row of rows) {
    const follows =
      previous !== undefined &&
      row.oldPosition === previous.oldPosition + (previous.oldLineNumber === null ? 0 : 1) &&
      row.newPosition === previous.newPosition + (previous.newLineNumber === null ? 0 : 1);
    if (follows) runs[runs.length - 1].push(row);
    else runs.push([row]);
    previous = row;
  }
  return runs
    .flatMap((run) => {
      const range = (old: boolean) => {
        const count = run.filter((row) => (old ? row.oldLineNumber : row.newLineNumber) !== null).length;
        const start = old ? run[0].oldPosition : run[0].newPosition;
        return `${count === 0 ? start - 1 : start},${count}`;
      };
      return [`@@ -${range(true)} +${range(false)} @@`, ...run.map(marked)];
    })
    .join("\n");
}

/** `+2`, `-3 to -5`, `3`: signed when every line was added, or every one removed. */
function rangeOf(rows: readonly Row[]): string {
  const [first, last] = [rows[0], rows[rows.length - 1]];
  if (numberOf(first) > numberOf(last)) return `${rows.length} lines`;
  const sign = first.change !== "context" && rows.every((row) => row.change === first.change) ? MARKS[first.change] : "";
  return numberOf(first) === numberOf(last) ? `${sign}${numberOf(first)}` : `${sign}${numberOf(first)} to ${sign}${numberOf(last)}`;
}

/** `from` and `to` are rows of `lines`, either way round. Null when they hold no line of code. */
export function commentOnDiff({ id, path, lines, from, to, note }: { id: string; path: string; lines: readonly DiffLine[]; from: number; to: number; note: string }): LineComment | null {
  const rows = codeRows(lines);
  const picked = rows.filter((row) => row.row >= Math.min(from, to) && row.row <= Math.max(from, to));
  if (picked.length === 0) return null;
  return { id, path, of: "diff", range: rangeOf(picked), note: note.trim(), code: excerpt(picked), at: rows.indexOf(picked[0]), line: numberOf(picked[0]) };
}

export function commentOnFile({ id, path, contents, startLine, endLine, note }: { id: string; path: string; contents: string; startLine: number; endLine: number; note: string }): LineComment {
  const start = Math.max(1, Math.min(startLine, endLine));
  const end = Math.max(start, startLine, endLine);
  // Lines break where an editor breaks them: at `\n`, `\r\n` and a lone `\r`.
  const code = contents.split(/\r\n|\r|\n/).slice(start - 1, end).join("\n");
  return { id, path, of: "file", range: start === end ? `L${start}` : `L${start} to L${end}`, note: note.trim(), code, at: start - 1, line: start };
}

/** The rows a diff comment is about, in the same file's diff read again; null when its code is gone. */
export function followComment(lines: readonly DiffLine[], comment: LineComment): { from: number; to: number } | null {
  if (comment.of !== "diff") return null;
  const rows = codeRows(lines);
  const quoted = comment.code.split("\n").filter((line) => !line.startsWith("@@"));
  const starts = rows.flatMap((_, start) => (quoted.every((text, offset) => rows[start + offset] !== undefined && marked(rows[start + offset]) === text) ? [start] : []));
  // Lines that kept their number stay put, even with a copy nearer the old place; else the nearest copy.
  const unmoved = starts.filter((start) => numberOf(rows[start]) === comment.line);
  const [found] = (unmoved.length > 0 ? unmoved : starts).sort((a, b) => Math.abs(a - comment.at) - Math.abs(b - comment.at));
  return found === undefined ? null : { from: rows[found].row, to: rows[found + quoted.length - 1].row };
}

/** The language a fence names for a file's lines, from its extension. */
function languageOf(path: string): string {
  const name = path.slice(path.replace(/\\/g, "/").lastIndexOf("/") + 1).toLowerCase();
  const dot = name.lastIndexOf(".");
  const language = dot >= 0 && dot < name.length - 1 ? name.slice(dot + 1) : "text";
  return /[\s`]/.test(language) ? "text" : language;
}

function block({ path, range, note, of, code }: LineComment): string {
  // Longer than any run of backticks in the code, which then cannot close it.
  const fence = "`".repeat(Math.max(3, ...Array.from(code.matchAll(/`+/g), (match) => match[0].length + 1)));
  return [`${path}, ${range}${note ? `: ${note}` : ""}`, `${fence}${of === "diff" ? "diff" : languageOf(path)}`, code.replace(/\n+$/, ""), fence].join("\n");
}

/** What the agent is sent. */
export function commentsMessage(comments: readonly LineComment[]): string {
  return comments.map(block).join("\n\n");
}
