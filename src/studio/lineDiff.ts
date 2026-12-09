import type { DiffLine } from "@/review/review";

/** Lines kept around a change; a longer run of unchanged lines is folded into one row. */
const CONTEXT = 3;

/** Above this many lines on each side of the common ends, the middle is shown as removed then added, not matched. */
const MATCH_LIMIT = 2000;

/** The lines between the common start and the common end, matched by their longest common run. */
function matchMiddle(a: string[], b: string[]): ("ctx" | "del" | "add")[] {
  const n = a.length;
  const m = b.length;
  if (n === 0 || m === 0 || n > MATCH_LIMIT || m > MATCH_LIMIT) {
    return [...a.map(() => "del" as const), ...b.map(() => "add" as const)];
  }
  // lcs[i][j]: the longest common run of a[i..] and b[j..].
  const lcs: Uint32Array[] = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const steps: ("ctx" | "del" | "add")[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      steps.push("ctx");
      i++;
      j++;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      steps.push("del");
      i++;
    } else {
      steps.push("add");
      j++;
    }
  }
  for (; i < n; i++) steps.push("del");
  for (; j < m; j++) steps.push("add");
  return steps;
}

/**
 * Two texts as the lines of a diff, the way the review shows one: `disk` is the old side (a removed line is only
 * there), `mine` the new (an added line is only in the buffer). A run of unchanged lines longer than the context
 * is folded into one row naming how many it holds (`fold`). Empty when the texts have the same lines.
 */
export function lineDiff(disk: string, mine: string, fold: (count: number) => string): DiffLine[] {
  const a = disk.split("\n");
  const b = mine.split("\n");
  // A file ends with its newline: the empty piece after it is no line of either, and no row.
  if (a.length > 1 && b.length > 1 && a[a.length - 1] === "" && b[b.length - 1] === "") {
    a.pop();
    b.pop();
  }
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const middle = matchMiddle(a.slice(start, a.length - end), b.slice(start, b.length - end));
  if (middle.every((step) => step === "ctx")) return [];

  const all: DiffLine[] = [];
  let old = 1;
  let next = 1;
  const keep = (text: string) => all.push({ kind: "ctx", text, old: old++, new: next++ });
  for (let k = 0; k < start; k++) keep(a[k]);
  let ai = start;
  let bi = start;
  for (const step of middle) {
    if (step === "ctx") {
      keep(a[ai++]);
      bi++;
    } else if (step === "del") all.push({ kind: "del", text: a[ai++], old: old++ });
    else all.push({ kind: "add", text: b[bi++], new: next++ });
  }
  for (let k = a.length - end; k < a.length; k++) keep(a[k]);

  // Fold the long runs of unchanged lines, keeping the context beside every change.
  const near = new Set<number>();
  all.forEach((line, index) => {
    if (line.kind === "ctx") return;
    for (let k = Math.max(0, index - CONTEXT); k <= Math.min(all.length - 1, index + CONTEXT); k++) near.add(k);
  });
  const lines: DiffLine[] = [];
  let hidden = 0;
  all.forEach((line, index) => {
    if (near.has(index)) {
      if (hidden > 0) lines.push({ kind: "hunk", text: fold(hidden) });
      hidden = 0;
      lines.push(line);
    } else hidden++;
  });
  if (hidden > 0) lines.push({ kind: "hunk", text: fold(hidden) });
  return lines;
}
