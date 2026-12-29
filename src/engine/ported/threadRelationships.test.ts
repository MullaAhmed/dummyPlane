/*
 * Cases ported from upstream v0.1.16, packages/client-runtime/src/state/threadRelationships.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { childThreads, sourceOf } from "../together/subagents";

const chat = (id: string, parentThreadId: string | null = null, relationshipToParent: string | null = null) => ({ id, title: id, forkedFrom: null, lineage: { rootThreadId: "root", parentThreadId, relationshipToParent } });
const rows = (...chats: ReturnType<typeof chat>[]) => Object.fromEntries(chats.map((one) => [one.id, one]));

describe("where a chat comes from", () => {
  it("is its parent, for a fork and for a sub-agent's session", () => {
    expect(sourceOf(chat("child", "parent", "fork"))).toEqual({ threadId: "parent", kind: "fork", title: null });
    expect(sourceOf(chat("child", "parent", "subagent"))).toEqual({ threadId: "parent", kind: "subagent", title: null });
    expect(sourceOf(chat("alone"))).toBeNull();
    expect(sourceOf(undefined)).toBeNull();
  });

  it("is the chat a fork was taken from, over the parent it hangs under", () => {
    const fork = { ...chat("fork", "parent", "fork"), forkedFrom: { type: "run", threadId: "source", runId: "run-1" } };
    expect(sourceOf(fork)).toEqual({ threadId: "source", kind: "fork", title: null });
  });

  it("names the chat of another computer that delegated the task", () => {
    const delegated = { ...chat("here"), delegatedFrom: { environmentId: "laptop", threadId: "there", title: "Ship it" } };
    expect(sourceOf(delegated)).toEqual({ threadId: "there", kind: "delegated", title: "Ship it" });
  });

  it("puts a sub-agent's sessions and theirs below a chat, its forks apart", () => {
    const list = rows(chat("parent"), chat("fork", "parent", "fork"), chat("child", "parent", "subagent"), chat("grand", "child", "subagent"), chat("other", "elsewhere", "subagent"));
    expect(childThreads(list, "parent")).toEqual(["child", "grand"]);
    expect(childThreads(list, "grand")).toEqual([]);
  });
});
