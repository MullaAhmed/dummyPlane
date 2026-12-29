/*
 * Cases ported from upstream v0.1.16, packages/client-runtime/src/state/threadTagFilter.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { buildList, groupsOf, hiddenByTags, tagsOf } from "../manage/list";
import { chat, NOW } from "./engineRow";

const under = (parentThreadId: string, relationshipToParent: string, more: Record<string, unknown> = {}) => ({
  lineage: { parentThreadId, relationshipToParent, rootThreadId: parentThreadId, ...more },
});
const tagged = { tags: ["private"] };
const chats = () => [
  chat("private", tagged),
  chat("private-subagent", under("private", "subagent")),
  chat("private-fork", under("private", "fork")),
  chat("plain"),
  chat("plain-side", { ...tagged, ...under("plain", "fork", { sideChat: true }) }),
  chat("handed", { delegatedFrom: { threadId: "private" } }),
];

describe("hiding tagged chats", () => {
  it("hides them with their sub-agents and handed-over tasks, not their forks", () => {
    expect([...hiddenByTags(chats(), ["private"])].sort()).toEqual(["handed", "private", "private-subagent"]);
    expect([...hiddenByTags(chats(), null)]).toEqual([]);
  });

  it("keeps a task whose parent is not here hidden while the filter is on", () => {
    const orphan = chat("orphan", { delegatedFrom: { threadId: "gone" } });
    expect([...hiddenByTags([orphan], ["private"])]).toEqual(["orphan"]);
    expect([...hiddenByTags([orphan], null)]).toEqual([]);
  });

  it("leaves the hidden ones out of the list", () => {
    expect([...buildList(chats(), { now: NOW, hiddenTags: ["private"] }).order].sort()).toEqual(["plain", "private-fork"]);
  });

  it("lists the tags and the groups in use, by name", () => {
    expect(tagsOf([chat("a", { tags: ["work", "art"] }), chat("b", { tags: ["work"] })])).toEqual(["art", "work"]);
    const zoo = { id: "1", name: "Zoo" };
    const ant = { id: "2", name: "Ant" };
    expect(groupsOf([chat("a", { group: zoo }), chat("b", { group: ant }), chat("c", { group: zoo })])).toEqual([ant, zoo]);
  });
});
