// Our layers over upstream's files, carried to a new release: patches re-applied by a 3-way merge, overrides listed with
// the upstream diff of the file each one replaces. Everything runs in the upstream clone's object store (a scratch
// index and `git merge-tree`): no checkout, nothing written to the work tree.
import { execFileSync, spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { applyEdits, editsThatNoLongerFit } from "../edits.mjs";

const IDENTITY = { GIT_AUTHOR_NAME: "t3-update", GIT_AUTHOR_EMAIL: "t3-update@example.invalid", GIT_COMMITTER_NAME: "t3-update", GIT_COMMITTER_EMAIL: "t3-update@example.invalid" };

function gitIn(repo, env = {}) {
  return (args, input) => {
    const r = spawnSync("git", ["-C", repo, ...args], { input, env: { ...process.env, ...IDENTITY, ...env }, maxBuffer: 1 << 28, encoding: "utf8" });
    return { code: r.status, out: r.stdout ?? "", err: r.stderr ?? "" };
  };
}

/** The blob of a path at a commit, or null. */
export function blobAt(repo, commit, file) {
  const r = gitIn(repo)(["rev-parse", "--verify", "--quiet", `${commit}:${file}`]);
  return r.code === 0 ? r.out.trim() : null;
}

/** The files a patch touches (its b/ side, or a/ for a deletion). */
export function patchFiles(text) {
  return [...text.matchAll(/^diff --git a\/(\S+) b\/(\S+)$/gm)].map((m) => (m[2] === "/dev/null" ? m[1] : m[2]));
}

/**
 * Re-applies one patch, written against `oldCommit`, on `newCommit` with a 3-way merge.
 * Returns { state: "clean" | "unchanged" | "conflict" | "broken", files, patch (the new text when clean),
 * conflicts (file names), conflicted (the diff with conflict markers), message }.
 */
export function reapplyPatch(repo, oldCommit, newCommit, patchText) {
  const files = patchFiles(patchText);
  // Beside the clone (t3/.cache), never in the system's temp folder.
  const scratch = fs.mkdtempSync(path.join(path.dirname(path.resolve(repo)), "merge-"));
  const patchFile = path.join(scratch, "p.patch");
  fs.writeFileSync(patchFile, patchText);
  const git = gitIn(repo, { GIT_INDEX_FILE: path.join(scratch, "index") });
  try {
    if (files.every((f) => blobAt(repo, oldCommit, f) === blobAt(repo, newCommit, f))) {
      return { state: "unchanged", files, patch: patchText, conflicts: [] };
    }
    if (git(["read-tree", oldCommit]).code !== 0) throw new Error("read-tree failed");
    const applied = git(["apply", "--cached", "--whitespace=nowarn", patchFile]);
    if (applied.code !== 0) return { state: "broken", files, conflicts: files, message: `does not apply to its own base ${oldCommit.slice(0, 8)}: ${applied.err.trim()}` };
    const tree = git(["write-tree"]).out.trim();
    const ours = git(["commit-tree", tree, "-p", oldCommit, "-m", "patch"]).out.trim();
    const merged = git(["merge-tree", "--write-tree", "--name-only", `--merge-base=${oldCommit}`, newCommit, ours]);
    const lines = merged.out.split(/\r?\n/);
    const resultTree = lines[0].trim();
    const conflicts = [];
    for (const line of lines.slice(1)) {
      if (!line.trim()) break;
      conflicts.push(line.trim());
    }
    const diff = git(["diff", "--binary", "--full-index", newCommit, resultTree, "--", ...files]).out;
    if (merged.code === 0) return { state: "clean", files, patch: diff, conflicts: [] };
    if (merged.code === 1) return { state: "conflict", files, conflicts, conflicted: diff, message: lines.slice(1 + conflicts.length).join("\n").trim() };
    throw new Error(`merge-tree: ${merged.err}`);
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

/** The text of a path at a commit, or null when it has none. */
function textAt(repo, commit, file) {
  const r = gitIn(repo)(["cat-file", "-p", `${commit}:${file}`]);
  return r.code === 0 ? r.out : null;
}

/**
 * Re-applies one patch kept as edits (t3/manifest.json `patches`: `[find, replace]` pairs, as the build applies them,
 * t3/edits.mjs) on the file of `newCommit`. Never drops an edit: "unchanged" (the file did not change), "clean" (every
 * edit fits the new file: `blob` is its new upstream blob), "conflict" (`misfits`: each edit whose find is gone or there
 * twice, with its index and text), "broken" (they did not fit their own base either), "gone" (no such file now).
 */
export function reapplyEdits(repo, oldCommit, newCommit, file, edits) {
  const before = blobAt(repo, oldCommit, file);
  const now = blobAt(repo, newCommit, file);
  if (!now) return { state: "gone", files: [file], conflicts: [file], misfits: [] };
  if (before === now) return { state: "unchanged", files: [file], conflicts: [], blob: now };
  const old = before ? textAt(repo, oldCommit, file) : null;
  if (old === null || !applyEdits(old, edits).ok) {
    return { state: "broken", files: [file], conflicts: [file], misfits: editsThatNoLongerFit(old ?? "", edits), message: `does not apply to its own base ${oldCommit.slice(0, 8)}` };
  }
  const text = textAt(repo, newCommit, file);
  const misfits = editsThatNoLongerFit(text, edits);
  // Each fits alone; together too (a later find may stand in an earlier replacement).
  if (misfits.length === 0 && !applyEdits(text, edits).ok) misfits.push({ ...applyEdits(text, edits), together: true });
  return misfits.length === 0 ? { state: "clean", files: [file], conflicts: [], blob: now } : { state: "conflict", files: [file], conflicts: [file], misfits };
}

/**
 * Every override of the manifest, against the new release: unchanged, changed (with the upstream diff of its file
 * from the blob it was written against), or gone.
 */
export function reviewOverrides(repo, overrides, oldCommit, newCommit) {
  const git = gitIn(repo);
  return Object.entries(overrides).map(([file, rec]) => {
    const now = blobAt(repo, newCommit, file);
    const then = blobAt(repo, oldCommit, file);
    if (now === rec.upstreamBlob) return { file, state: "unchanged", why: rec.why };
    if (!now) return { file, state: "gone", why: rec.why, from: rec.upstreamBlob };
    const known = git(["cat-file", "-e", rec.upstreamBlob]).code === 0;
    const diff = known
      ? git(["diff", "--no-color", rec.upstreamBlob, now]).out.replace(new RegExp(`(a|b)/${rec.upstreamBlob}|(a|b)/${now}`, "g"), (m) => `${m[0]}/${file}`)
      : git(["diff", "--no-color", oldCommit, newCommit, "--", file]).out;
    return { file, state: "changed", why: rec.why, from: rec.upstreamBlob, to: now, baseIsOld: then === rec.upstreamBlob, diff };
  });
}

/** A short stat of the upstream change between two commits for some paths. */
export function diffStat(repo, oldCommit, newCommit, paths) {
  const r = execFileSync("git", ["-C", repo, "diff", "--shortstat", oldCommit, newCommit, "--", ...paths], { encoding: "utf8", maxBuffer: 1 << 26 });
  return r.trim();
}
