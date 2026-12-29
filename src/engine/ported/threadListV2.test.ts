/*
 * Cases ported from upstream v0.1.16, packages/client-runtime/src/state/threadListV2.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { buildList } from "../manage/list";
import { chat, ids, NOW } from "./engineRow";

const view = { now: NOW };
const inside = (relationshipToParent: string | null, more: Record<string, unknown> = {}) => ({
  lineage: { parentThreadId: "kept", relationshipToParent, rootThreadId: "kept", ...more },
});

describe("the one list of chats", () => {
  it("puts each chat in one section, and lists them in the order shown", () => {
    const list = buildList(
      [
        chat("done", { settledOverride: "settled", settledAt: NOW }),
        chat("working", { status: "running" }),
        chat("later", { snoozedUntil: "2026-04-11T09:00:00.000Z", snoozedAt: "2026-04-10T09:00:00.000Z", pinnedAt: NOW }),
        chat("kept", { pinnedAt: NOW }),
      ],
      view,
    );
    expect([list.pinned, list.active, list.snoozed, list.settled].map(ids)).toEqual([["kept"], ["working"], ["later"], ["done"]]);
    expect(list.order).toEqual(["kept", "working", "later", "done"]);
  });

  it("leaves out sub-agents, side chats, workflow steps, archived and deleted chats", () => {
    const list = buildList(
      [
        chat("kept"),
        chat("sub", inside("subagent")),
        chat("side", inside("fork", { sideChat: true })),
        chat("step", inside(null, { workflowStep: true })),
        chat("fork", inside("fork")),
        chat("archived", { archivedAt: NOW }),
        chat("deleted", { deletedAt: NOW }),
      ],
      view,
    );
    expect([...list.order].sort()).toEqual(["fork", "kept"]);
  });

  it("counts what is unread and what waits on the person", () => {
    const reply = { status: "completed", latestRunCompletedAt: "2026-04-10T10:00:00.000Z" };
    const list = buildList(
      [
        chat("replied", { ...reply, lastVisitedAt: "2026-04-10T09:00:00.000Z" }),
        chat("read", { ...reply, lastVisitedAt: "2026-04-10T11:00:00.000Z" }),
        chat("asks", { pendingRuntimeRequest: { id: "r", kind: "command", createdAt: NOW } }),
      ],
      view,
    );
    expect([...list.unread]).toEqual(["replied"]);
    expect(list.waiting).toBe(1);
  });

  it("shows one project's chats when asked", () => {
    const list = buildList([chat("here"), chat("there", { projectId: "project-2" })], { ...view, projectId: "project-2" });
    expect(list.order).toEqual(["there"]);
  });
});
