/*
 * Cases ported from upstream v0.1.16, packages/client-runtime/src/state/threadInbox.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { createInbox, sortInbox } from "../manage/inbox";
import { sortActive } from "../manage/order";
import type { ListChat } from "../manage/chat";
import { chatStatus } from "../manage/status";
import { chat, ids, NOW } from "./engineRow";

const done = (id: string, at: string, more: Record<string, unknown> = {}) =>
  chat(id, { latestRunId: "run", status: "completed", latestRunRequestedAt: at, latestRunCompletedAt: at, ...more });
const group = { id: "g", name: "Group" };
const byReturn = (rows: ListChat[]) => ids(sortInbox(rows, rows, createInbox()));

describe("a chat going to the top as it comes back", () => {
  it("puts the one that finished last on top, whatever its age", () => {
    const rows = [
      done("young", "2026-04-02T10:00:00.000Z", { createdAt: "2026-04-02T09:00:00.000Z" }),
      done("old", "2026-04-03T10:00:00.000Z", { createdAt: "2026-03-01T09:00:00.000Z" }),
    ];
    expect(byReturn(rows)).toEqual(["old", "young"]);
    expect(ids(sortActive(rows))).toEqual(["young", "old"]);
  });

  it("keeps a place given by hand until the chat comes back again", () => {
    const hand = { activeOrderAt: "2026-04-02T00:00:00.000Z" };
    const moved = chat("moved", { ...hand, activeOrderKey: "t" });
    const top = chat("top", { ...hand, activeOrderKey: "0n" });
    const middle = chat("middle");
    expect(byReturn([moved, middle, top])).toEqual(["top", "middle", "moved"]);
    const back = done("moved", "2026-04-03T00:00:00.000Z", { ...hand, activeOrderKey: "t" });
    expect(byReturn([middle, top, back])).toEqual(["moved", "top", "middle"]);
  });

  it("holds a group at its oldest chat's place, whatever its other chats do", () => {
    const first = done("first", "2026-04-02T09:00:00.000Z", { group });
    const other = chat("other", { createdAt: "2026-04-01T10:00:00.000Z" });
    const child = chat("child", { createdAt: "2026-04-05T12:00:00.000Z", group });
    expect(byReturn([child, other, first])).toEqual(["first", "child", "other"]);
    expect(ids(sortActive([child, other, first]))).toEqual(["other", "first", "child"]);
  });
});

describe("what a chat's row says", () => {
  const status = (more: Record<string, unknown>) => chatStatus(chat("a", more));
  const asks = (kind: string) => ({ pendingRuntimeRequest: { id: "r", kind, createdAt: NOW } });

  it("says an approval or a question before working", () => {
    expect(status({ ...asks("command"), status: "running" })).toBe("approval");
    expect(status({ ...asks("user_input"), status: "running" })).toBe("question");
    expect(status({ status: "running", pendingBackgroundTasks: [{ kind: "command", needsUserAction: true, needsUserActionAt: NOW }] })).toBe("question");
  });

  it("says working while a run is readied, and failed only while the latest run failed", () => {
    expect(status({ status: "preparing" })).toBe("working");
    expect(status({ activityRunStatus: "running" })).toBe("working");
    expect(status({ status: "failed", lastError: "boom" })).toBe("failed");
    expect(status({ status: "completed", lastError: "kept from before" })).toBe("ready");
  });

  it("says waiting for a chat that waits on its own background work, not on a dev server it left running", () => {
    const after = (task: Record<string, unknown>) => status({ status: "completed", pendingBackgroundTasks: [task] });
    expect(after({ kind: "subagent" })).toBe("waiting");
    expect(after({ kind: "command" })).toBe("ready");
    expect(after({ kind: "command", awaited: true })).toBe("waiting");
  });
});
