/** One line of a file's diff, numbered on its side. */
export interface DiffLine {
  kind: "add" | "del" | "ctx" | "hunk" | "meta";
  text: string;
  old?: number;
  new?: number;
}

const HUNK = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

/** A unified diff as lines to show: hunks, added, removed and kept lines; the headers before the first hunk are left out. */
export function parseDiff(diff: string): { lines: DiffLine[]; binary: boolean } {
  const lines: DiffLine[] = [];
  let binary = false;
  let old = 0;
  let next = 0;
  let inHunk = false;
  for (const raw of diff.split("\n")) {
    const text = raw.replace(/\r$/, "");
    const hunk = HUNK.exec(text);
    if (hunk) {
      inHunk = true;
      old = Number(hunk[1]);
      next = Number(hunk[2]);
      lines.push({ kind: "hunk", text });
    } else if (text === "[diff truncated]") {
      lines.push({ kind: "meta", text });
    } else if (!inHunk) {
      if (/^Binary files .* differ$/.test(text)) binary = true;
    } else if (text.startsWith("+")) {
      lines.push({ kind: "add", text: text.slice(1), new: next++ });
    } else if (text.startsWith("-")) {
      lines.push({ kind: "del", text: text.slice(1), old: old++ });
    } else if (text.startsWith(" ")) {
      lines.push({ kind: "ctx", text: text.slice(1), old: old++, new: next++ });
    } else if (text.startsWith("\\")) {
      lines.push({ kind: "meta", text });
    } else if (text.startsWith("diff --git")) {
      // The next file of a diff of several: its headers come before its hunks.
      inHunk = false;
    }
  }
  return { lines, binary };
}
