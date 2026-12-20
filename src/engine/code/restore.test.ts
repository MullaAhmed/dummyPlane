import { describe, expect, it } from "vitest";
import { changesOf } from "./changes";
import { restoreList } from "./restore";

const added = (path: string) => `diff --git a/${path} b/${path}\nnew file mode 100644\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1 @@\n+x\n`;
const deleted = (path: string) => `diff --git a/${path} b/${path}\ndeleted file mode 100644\n--- a/${path}\n+++ /dev/null\n@@ -1 +0,0 @@\n-x\n`;
const edited = (path: string) => `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1 +1 @@\n-x\n+y\n`;
const renamed = (from: string, to: string) => `diff --git a/${from} b/${to}\nsimilarity index 100%\nrename from ${from}\nrename to ${to}\n`;
const changes = (...parts: string[]) => changesOf({ diff: parts.join("") });
const file = (path: string, changeType: string, previousPath: string | null = null) => ({ path, previousPath, changeType, additions: 1, deletions: 0 });
const working = (files: unknown[], truncated = false) => ({ sources: [{ kind: "working-tree", truncated, files }] });

describe("what a person is shown before files are restored", () => {
  // The real probe: turn 1 made new.txt and added a line to a.txt; turn 2, with files made by hand before it, removed
  // new.txt and gone.txt and renamed a file; then after.txt was made and a.txt edited by hand.
  const probed = () => restoreList({
    before: changes(edited("a.txt"), added("new.txt")),
    since: changes(added("hand made.txt"), deleted("gone.txt"), deleted("new.txt"), renamed("with space.txt", "renamed file.txt"), edited("ws.txt")),
    uncommitted: working([
      file("a.txt", "change"),
      file("after.txt", "new"),
      file("gone.txt", "deleted"),
      file("hand made.txt", "new"),
      file("renamed file.txt", "rename-pure", "with space.txt"),
      file("ws.txt", "change"),
    ]),
  });
  const paths = (files: { path: string }[]) => files.map((each) => each.path);

  it("names what comes back or changes, and apart what is deleted, as the engine then did", () => {
    const list = probed();
    expect(paths(list.changed)).toEqual(["a.txt", "gone.txt", "new.txt", "with space.txt", "ws.txt"]);
    expect(paths(list.deleted)).toEqual(["after.txt", "hand made.txt", "renamed file.txt"]);
    expect(list.complete).toBe(true);
  });

  it("is sure of what the turns did, and says when it goes only by the file being uncommitted", () => {
    const list = probed();
    expect(list.deleted).toEqual([
      { path: "after.txt", sure: false },
      { path: "hand made.txt", sure: true },
      { path: "renamed file.txt", sure: true },
    ]);
    expect(list.changed[0]).toEqual({ path: "a.txt", sure: false });
    expect(list.changed[4]).toEqual({ path: "ws.txt", sure: true });
  });

  it("does not call an untracked file deleted when it was there at that point", () => {
    const at = restoreList({ before: changes(added("kept.txt")), since: null, uncommitted: working([file("kept.txt", "new")]) });
    expect(at.deleted).toEqual([]);
    expect(at.changed).toEqual([{ path: "kept.txt", sure: false }]);
  });

  it("warns of every untracked file when going back to the chat's start, for none is known to have been there", () => {
    const start = restoreList({ before: null, since: null, uncommitted: working([file("mine.txt", "new")]) });
    expect(start.deleted).toEqual([{ path: "mine.txt", sure: false }]);
  });

  it("says the list may be short when the engine sent only part of it", () => {
    expect(restoreList({ before: null, since: null, uncommitted: working([], true) }).complete).toBe(false);
    expect(restoreList({ before: null, since: null, uncommitted: { sources: [{ kind: "working-tree", truncated: false }] } }).complete).toBe(false);
    expect(restoreList({ before: null, since: null, uncommitted: null }).complete).toBe(false);
    const cut = changesOf({ diff: `${edited("a.txt")}\n\n[truncated]` });
    expect(restoreList({ before: null, since: cut, uncommitted: working([]) }).complete).toBe(false);
  });
});
