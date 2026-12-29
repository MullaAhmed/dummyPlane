/*
 * Cases ported from upstream v0.1.16, packages/client-runtime/src/state/shellReducer.test.ts and shell-sync.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { applyShellItem, emptyShell, type Shell } from "../shell";

const thread = (id: string, more: Record<string, unknown> = {}) => ({
  id,
  projectId: "project-1",
  title: `Chat ${id}`,
  status: "idle",
  activeRunId: null,
  pendingRuntimeRequest: null,
  lastError: null,
  updatedAt: "2026-12-20T09:00:00.000Z",
  archivedAt: null,
  deletedAt: null,
  ...more,
});
const snapshot = (sequence: number, threads: unknown[], more: Record<string, unknown> = {}) => ({
  kind: "snapshot",
  snapshot: { schemaVersion: 2, snapshotSequence: sequence, threads, archivedThreads: [], projects: [] },
  ...more,
});
const updated = (sequence: number, row: unknown, location = "active") => ({ kind: "thread.updated", sequence, location, thread: row });
const patched = (sequence: number, threadId: string, patch: unknown, location = "active") => ({ kind: "thread.patched", sequence, location, threadId, patch });
const removed = (sequence: number, threadId: string) => ({ kind: "thread.removed", sequence, location: "active", threadId });
const after = (...items: unknown[]) => items.reduce<Shell>(applyShellItem, emptyShell);
const ids = (shell: Shell) => Object.keys(shell.rows);

describe("the engine's list of chats", () => {
  it("reads a chat's row: where it stands, what it waits for, why it failed", () => {
    const shell = after(
      snapshot(4, [
        thread("a", { status: "waiting", activeRunId: "run-1", pendingRuntimeRequest: { id: "request-1", kind: "command", createdAt: "2026-12-20T09:00:00.000Z" } }),
        thread("b", { status: "failed", lastError: "Plan limit reached" }),
      ]),
    );
    expect(shell.sequence).toBe(4);
    expect(shell.rows.a).toEqual({
      id: "a",
      projectId: "project-1",
      title: "Chat a",
      status: "waiting",
      activeRunId: "run-1",
      pendingRequest: { id: "request-1", kind: "command" },
      stopAsked: false,
      lastError: null,
      updatedAt: "2026-12-20T09:00:00.000Z",
    });
    expect(shell.rows.b).toMatchObject({ status: "failed", lastError: "Plan limit reached" });
  });

  it("takes no change older than what it holds", () => {
    const shell = after(snapshot(4, [thread("a", { title: "Newest" })]));
    for (const sequence of [3, 4]) {
      expect(applyShellItem(shell, updated(sequence, thread("a", { title: "Stale" })))).toBe(shell);
      expect(applyShellItem(shell, removed(sequence, "a"))).toBe(shell);
    }
  });

  it("is replaced by a full list, even an older one: the engine is the one that knows", () => {
    const shell = after(snapshot(9, [thread("a", { title: "Ahead" }), thread("only-here")]), snapshot(3, [thread("a", { title: "The engine's" })]));
    expect(shell.sequence).toBe(3);
    expect(ids(shell)).toEqual(["a"]);
    expect(shell.rows.a.title).toBe("The engine's");
  });

  it("loses no chat to the second list the engine sends, which holds its projects' details alone", () => {
    const shell = after(snapshot(5, [thread("a"), thread("b")]));
    expect(applyShellItem(shell, snapshot(5, [], { resolvedRepositoryIdentityRoots: ["C:/Work/example-project"] }))).toBe(shell);
  });

  it("keeps the same objects when nothing changed, through a new list too: nothing is drawn again", () => {
    const shell = after(snapshot(5, [thread("a"), thread("b")]));
    const again = applyShellItem(shell, snapshot(6, [thread("a"), thread("b", { title: "Renamed" })]));
    expect(again.rows.a).toBe(shell.rows.a);
    expect(again.rows.b.title).toBe("Renamed");
    const same = applyShellItem(shell, updated(7, thread("a")));
    expect(same.rows).toBe(shell.rows);
    expect(same.sequence).toBe(7);
  });

  it("follows a run of changes in order: renamed, removed, back, put in the archive, new", () => {
    const shell = after(
      snapshot(4, [thread("a"), thread("b"), thread("c")]),
      updated(5, thread("b", { title: "Renamed" })),
      removed(6, "a"),
      updated(7, thread("a")),
      updated(8, thread("b"), "archive"),
      updated(9, thread("new")),
      removed(10, "never-here"),
    );
    expect(ids(shell)).toEqual(["c", "a", "new"]);
    expect(shell.sequence).toBe(10);
  });

  it("changes only what a patch names, and takes an archived chat out", () => {
    const shell = after(
      snapshot(4, [thread("a", { title: "Login bug" }), thread("b")]),
      { kind: "cursor", sequence: 5 },
      patched(6, "a", { status: "running", activeRunId: "run-2" }),
      patched(7, "a", { status: "running" }),
      patched(8, "b", { archivedAt: "2026-12-20T10:00:00.000Z" }, "archive"),
    );
    expect(shell.rows.a).toMatchObject({ title: "Login bug", status: "running", activeRunId: "run-2" });
    expect(ids(shell)).toEqual(["a"]);
    expect(shell.sequence).toBe(8);
  });

  it("says it missed something when a change names a chat it does not have, and stays where it was", () => {
    const shell = after(snapshot(4, [thread("a")]));
    const missed = applyShellItem(shell, patched(5, "ghost", { title: "Ghost" }));
    expect(missed).toMatchObject({ sequence: 4, missed: true });
    expect(missed.rows).toBe(shell.rows);
    // A stale one says nothing, and the next full list settles it.
    expect(applyShellItem(shell, patched(4, "ghost", { title: "Stale" }))).toBe(shell);
    expect(applyShellItem(missed, snapshot(6, [thread("a"), thread("ghost")]))).toMatchObject({ sequence: 6, missed: false });
  });

  it("skips what it does not know, and what it cannot read", () => {
    const shell = after(snapshot(4, [thread("a"), null, { title: "no id" }]));
    expect(ids(shell)).toEqual(["a"]);
    for (const item of [{ kind: "thread.from-a-future-engine", sequence: 5 }, { kind: "snapshot" }, { kind: "synchronized" }, null, 3]) {
      expect(applyShellItem(shell, item).rows).toBe(shell.rows);
    }
  });
});
