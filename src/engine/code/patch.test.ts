import { describe, expect, it } from "vitest";
import { parseDiff } from "@/review/review";
import { changesOf } from "./changes";
import { splitPatch } from "./patch";
// What the engine answered for a real turn: two new files (one with an accent in its name, one with a space), two
// deleted, a binary one, a renamed one and one whose spaces alone changed.
import recorded from "./turn2.diff.json";

const one = (path: string, ...hunk: string[]) => [`diff --git a/${path} b/${path}`, `--- a/${path}`, `+++ b/${path}`, ...hunk, ""].join("\n");

describe("a patch of several files", () => {
  const named = (path: string) => splitPatch(recorded.diff).files.find((file) => file.path === path);

  it("is split into its files, each under its own name and what happened to it", () => {
    const { files, truncated } = splitPatch(recorded.diff);
    expect(truncated).toBe(false);
    expect(files.map((file) => [file.path, file.kind, file.previousPath, file.additions, file.deletions, file.binary])).toEqual([
      ["café.txt", "added", null, 1, 0, false],
      ["gone.txt", "deleted", null, 0, 1, false],
      ["hand made.txt", "added", null, 1, 0, false],
      ["new.txt", "deleted", null, 0, 1, false],
      ["pic.bin", "added", null, 0, 0, true],
      ["renamed file.txt", "renamed", "with space.txt", 0, 0, false],
      ["ws.txt", "modified", null, 1, 1, false],
    ]);
  });

  it("gives each file the part the diff view reads", () => {
    expect(parseDiff(named("ws.txt")!.patch).lines.map((line) => [line.kind, line.text])).toEqual([
      ["hunk", "@@ -1 +1 @@"],
      ["del", "alpha beta"],
      ["add", "alpha    beta"],
    ]);
    expect(parseDiff(named("pic.bin")!.patch).binary).toBe(true);
  });

  it("does not take a removed or added line that looks like a header for a name", () => {
    const patch = one("notes.md", "@@ -1,2 +1,2 @@", "--- a/other.md", "-rename to x", "+++ b/other.md", "+diff --git a/x b/x");
    expect(splitPatch(patch).files).toMatchObject([{ path: "notes.md", kind: "modified", additions: 2, deletions: 2 }]);
  });

  it("says when the engine cut it, on the file that is not whole, in words the diff view shows", () => {
    const cut = splitPatch(`${one("a.ts", "@@ -1 +1 @@", "-a", "+b")}${one("b.ts", "@@ -1,9 +1,9 @@", " kept", "+half a li")}\n\n[truncated]`);
    expect(cut.truncated).toBe(true);
    expect(cut.files.map((file) => [file.path, file.cut])).toEqual([["a.ts", false], ["b.ts", true]]);
    expect(parseDiff(cut.files[1].patch).lines.pop()).toEqual({ kind: "meta", text: "[diff truncated]" });
    expect(cut.files[1].patch).not.toContain("[truncated]");
  });

  it("leaves out a file cut before it was named, and still says it was cut", () => {
    const cut = splitPatch(`${one("a.ts", "@@ -1 +1 @@", "-a", "+b")}diff --git a/very/lo\n\n[truncated]`);
    expect(cut.truncated).toBe(true);
    expect(cut.files.map((file) => file.path)).toEqual(["a.ts"]);
  });

  it("does not take half a name from a line the cut went through", () => {
    const cut = splitPatch("diff --git a/src/long-name.ts b/src/long-name.ts\n--- a/src/long-name.ts\n+++ b/src/lo\n\n[truncated]");
    expect(cut.files).toMatchObject([{ path: "src/long-name.ts", cut: true }]);
  });

  it("is nothing for an empty diff", () => {
    expect(splitPatch("")).toEqual({ files: [], truncated: false });
  });
});

describe("what a chat changed", () => {
  it("lists the files to review a source before what uses it, and as a tree with their counts", () => {
    const imports = one("src/app.ts", "@@ -0,0 +1 @@", '+import { add } from "./sum";');
    const changes = changesOf({ diff: `${imports}${one("src/app.test.ts", "@@ -0,0 +1 @@", "+test")}${one("src/sum.ts", "@@ -0,0 +1 @@", "+add")}` });
    expect(changes.files.map((file) => file.path)).toEqual(["src/sum.ts", "src/app.ts", "src/app.test.ts"]);
    expect(changes.tree).toMatchObject([{ kind: "directory", path: "src", stat: { additions: 3, deletions: 0 } }]);
    expect(changes.repositories).toEqual([]);
  });

  it("keeps the changes of each repository the chat reaches apart, each cut saying so", () => {
    const changes = changesOf({ diff: "", repositories: [{ name: "site", relativePath: "../site", diff: `${one("a.ts", "@@ -1 +1 @@", "-a", "+b")}\n\n[truncated]` }] });
    expect(changes.truncated).toBe(false);
    expect(changes.repositories).toMatchObject([{ name: "site", relativePath: "../site", truncated: true, files: [{ path: "a.ts", cut: true }] }]);
  });

  it("is empty for an answer it cannot read", () => {
    expect(changesOf(null)).toEqual({ files: [], tree: [], truncated: false, repositories: [] });
  });
});
