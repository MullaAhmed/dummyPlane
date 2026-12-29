/*
 * Cases ported from upstream v0.1.16, packages/client-runtime/src/state/archivedThreads.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { archivedList } from "../manage/list";
import { chat, ids } from "./engineRow";

const then = { archivedAt: "2026-04-02T09:00:00.000Z" };
const since = { archivedAt: "2026-04-03T09:00:00.000Z" };

describe("the archive", () => {
  it("drops a chat brought back elsewhere, and takes what was archived since it was read", () => {
    const list = archivedList([chat("back", then), chat("old", then)], {
      archived: [chat("new", since), chat("old", { ...then, title: "Renamed" })],
      active: [chat("back")],
    });
    expect(list.map((one) => [one.id, one.title])).toEqual([
      ["new", "new"],
      ["old", "Renamed"],
    ]);
  });

  it("hides an archived task of a tagged chat, whether that one is archived or not", () => {
    const task = chat("task", { ...then, delegatedFrom: { threadId: "parent" } });
    const tagged = { tags: ["private"] };
    expect(ids(archivedList([task], { archived: [], active: [chat("parent", tagged)] }, ["private"]))).toEqual([]);
    expect(ids(archivedList([task, chat("parent", { ...then, ...tagged })], { archived: [], active: [] }, ["private"]))).toEqual([]);
    expect(ids(archivedList([task], { archived: [], active: [chat("parent")] }, ["private"]))).toEqual(["task"]);
  });
});
