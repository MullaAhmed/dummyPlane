/**
 * The engine's patch of several files (`orchestration.getTurnDiff`), split into one patch per file, each as
 * `parseDiff` of `@/review/review` reads it.
 */
import { unquoteGitPatchPath } from "../ported/gitPatchPath";

/** Ends a patch the engine cut at its size limit. */
const ENGINE_CUT = "\n\n[truncated]";
/** The diff view's own words for a cut file. */
const VIEW_CUT = "[diff truncated]";

export interface FileChange {
  path: string;
  /** Where it was before, for a renamed file. */
  previousPath: string | null;
  kind: "added" | "deleted" | "modified" | "renamed";
  binary: boolean;
  additions: number;
  deletions: number;
  /** This file's part of the patch. */
  patch: string;
  /** The engine's size limit cut this file's patch short. */
  cut: boolean;
}

export interface Patch {
  files: FileChange[];
  /** The engine cut the patch: files may be missing, and the last one here is not whole. */
  truncated: boolean;
}

/** A path as a `---` or `+++` line names it: null for the side a new or deleted file does not have. */
function side(token: string): string | null {
  // Git ends the line with a tab when the name holds a space.
  const path = token.replace(/\t$/, "");
  return path === "/dev/null" ? null : unquoteGitPatchPath(path).replace(/^[ab]\//, "");
}

/** The name in a `diff --git` line, for a file with no other line that says it (binary, empty, a mode change). */
function headerPath(header: string): string | null {
  const rest = header.slice("diff --git ".length);
  const quoted = /"(?:[^"\\]|\\.)*"$/.exec(rest)?.[0];
  if (quoted) return side(quoted);
  // `a/name b/name`: a name may hold " b/" itself, so two equal halves are read as such first.
  const half = (rest.length - 5) / 2;
  if (Number.isInteger(half) && half > 0 && rest.slice(2, 2 + half) === rest.slice(-half)) return rest.slice(-half);
  const at = rest.lastIndexOf(" b/");
  return at < 0 ? null : rest.slice(at + 3);
}

function fileOf(part: string, cut: boolean): FileChange | null {
  const lines = part.replace(/\n$/, "").split("\n");
  // Cut inside its very first line: what names it may be half a name.
  if (cut && lines.length < 2) return null;
  let kind: FileChange["kind"] = "modified";
  let from: string | null = null;
  let to: string | null = null;
  let binary = false;
  let additions = 0;
  let deletions = 0;
  let inHunk = false;
  for (const line of lines) {
    if (line.startsWith("@@")) inHunk = true;
    else if (inHunk) {
      // In a hunk a line that looks like a header is the file's own words.
      if (line.startsWith("+")) additions++;
      else if (line.startsWith("-")) deletions++;
    } else if (line.startsWith("new file mode")) kind = "added";
    else if (line.startsWith("deleted file mode")) kind = "deleted";
    else if (line.startsWith("rename from ")) {
      kind = "renamed";
      from = unquoteGitPatchPath(line.slice(12));
    } else if (line.startsWith("rename to ")) to = unquoteGitPatchPath(line.slice(10));
    else if (line.startsWith("--- ")) from = side(line.slice(4));
    else if (line.startsWith("+++ ")) to = side(line.slice(4));
    else if (line.startsWith("Binary files ")) binary = true;
  }
  // Cut before its first hunk, its `---` and `+++` lines may hold half a name: the first line, which is whole, says it.
  const path = (cut && !inHunk ? headerPath(lines[0]) : null) ?? (kind === "deleted" ? from : to) ?? headerPath(lines[0]);
  if (path === null) return null;
  const patch = lines.join("\n") + (cut ? `\n${VIEW_CUT}` : "") + "\n";
  return { path, previousPath: kind === "renamed" ? from : null, kind, binary, additions, deletions, patch, cut };
}

export function splitPatch(patch: string): Patch {
  const truncated = patch.endsWith(ENGINE_CUT);
  const parts = (truncated ? patch.slice(0, -ENGINE_CUT.length) : patch).split(/^(?=diff --git )/m).filter((part) => part.startsWith("diff --git "));
  const files = parts.flatMap((part, at) => fileOf(part, truncated && at === parts.length - 1) ?? []);
  return { files, truncated };
}
