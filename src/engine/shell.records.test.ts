import { describe, expect, it } from "vitest";
import { applyShellItem, emptyShell } from "./shell";

const thread = (id: string, more = {}) => ({ id, projectId: "p", title: id, status: "idle", pinnedAt: null, ...more });
const list = (...threads: unknown[]) => applyShellItem(emptyShell, { kind: "snapshot", snapshot: { snapshotSequence: 1, threads } });
const updated = (sequence: number, value: unknown, location = "active") => ({ kind: "thread.updated", sequence, location, thread: value });
const patched = (sequence: number, threadId: string, patch: unknown, location = "active") => ({ kind: "thread.patched", sequence, location, threadId, patch });

describe("the engine's whole rows", () => {
  it("are kept beside ours, and follow each change", () => {
    const shell = list(thread("a", { tags: ["x"] }));
    expect(shell.records.a).toEqual(thread("a", { tags: ["x"] }));
    const pinned = applyShellItem(shell, patched(2, "a", { pinnedAt: "2026-06-20" }));
    expect(pinned.records.a).toEqual(thread("a", { tags: ["x"], pinnedAt: "2026-06-20" }));
    // Nothing of our own row changed: it stays the same object.
    expect(pinned.rows).toBe(shell.rows);
  });

  it("move to the archived ones and back, and go when the chat is deleted", () => {
    const shell = applyShellItem(list(thread("a"), thread("b")), patched(2, "a", { archivedAt: "2026-06-20" }, "archive"));
    expect([Object.keys(shell.rows), Object.keys(shell.records), shell.archived]).toEqual([["b"], ["b"], { a: thread("a", { archivedAt: "2026-06-20" }) }]);
    const back = applyShellItem(shell, updated(3, thread("a")));
    expect([Object.keys(back.records).sort(), back.archived]).toEqual([["a", "b"], {}]);
    const gone = applyShellItem(applyShellItem(back, updated(4, thread("a"), "archive")), { kind: "thread.removed", sequence: 5, location: "archive", threadId: "a" });
    expect([Object.keys(gone.records), gone.archived]).toEqual([["b"], {}]);
  });
});

describe("the engine's projects", () => {
  const project = (id: string, more = {}) => ({ id, title: id, workspaceRoot: `C:/Work/${id}`, scripts: [], ...more });
  const held = (id: string, more = {}) => ({ id, title: id, workspaceRoot: `C:/Work/${id}`, ...more });
  const first = applyShellItem(emptyShell, { kind: "snapshot", snapshot: { snapshotSequence: 1, threads: [], projects: [project("one"), project("two")] } });

  it("come with the full list, and follow each change", () => {
    expect(first.projects).toEqual({ one: held("one"), two: held("two") });
    const renamed = applyShellItem(first, { kind: "project.updated", sequence: 2, project: project("one", { title: "Example" }) });
    expect([renamed.projects.one, renamed.sequence]).toEqual([held("one", { title: "Example" }), 2]);
    const gone = applyShellItem(renamed, { kind: "project.removed", sequence: 3, projectId: "one" });
    expect(gone.projects).toEqual({ two: held("two") });
  });

  it("keep their object when nothing shown of them changed", () => {
    expect(applyShellItem(first, { kind: "project.updated", sequence: 2, project: project("one", { scripts: ["x"] }) }).projects).toBe(first.projects);
    expect(applyShellItem(first, { kind: "snapshot", snapshot: { snapshotSequence: 5, threads: [], projects: [project("one"), project("two")] } }).projects).toBe(first.projects);
  });

  it("are left as they are by a change that cannot be read, which is passed all the same", () => {
    const next = applyShellItem(first, { kind: "project.updated", sequence: 2, project: { id: "three" } });
    expect([next.projects, next.sequence]).toEqual([first.projects, 2]);
  });
});
