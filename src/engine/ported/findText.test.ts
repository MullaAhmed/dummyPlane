/*
 * Cases ported from T3 Code v0.1.16, packages/shared/src/threadFindText.test.ts and apps/web/src/components/chat/threadFind.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { findInChat, matchCount, stepMatch } from "../findText";
import type { ChatEntry } from "../reducer";

const said = (id: string, text: string, role: "user" | "assistant" = "assistant"): ChatEntry => ({ kind: "message", id, role, text, streaming: false, run: 1, at: 0 });
/** How many matches `query` has in one reply that reads `text`. */
const inReply = (text: string, query: string) => findInChat([said("a-1", text)], query).length;

describe("find in a chat", () => {
  it("ignores case and lists every match in the chat's order, tool lines and notices included", () => {
    const entries: ChatEntry[] = [
      said("m-1", "Run the Tests, then the tests again", "user"),
      { kind: "tool", id: "t-1", type: "command_execution", title: "Ran the tests", status: "completed", run: 1, at: 1 },
      said("a-1", "nothing here"),
      { kind: "notice", id: "n-1", type: "system_notice", text: "TESTS stopped", status: "completed", run: 1, at: 3 },
    ];
    expect(findInChat(entries, "tests")).toEqual([
      { entryId: "m-1", occurrence: 0 },
      { entryId: "m-1", occurrence: 1 },
      { entryId: "t-1", occurrence: 0 },
      { entryId: "n-1", occurrence: 0 },
    ]);
  });

  it("finds words across bold, code and link marks, as they are shown", () => {
    expect(inReply("the **quick** _brown_ `fox` ~~jumps~~", "the quick brown fox jumps")).toBe(1);
    expect(inReply("read [the guide](https://example.com/hidden-path) first", "the guide first")).toBe(1);
    // A link's address is not on screen.
    expect(inReply("read [the guide](https://example.com/hidden-path) first", "hidden-path")).toBe(0);
    // Marks that are part of a name or of code are shown, so they are found.
    expect(inReply("call my_file_name now", "my_file_name")).toBe(1);
    expect(inReply("```\nx = 2 ** 8\n```", "2 ** 8")).toBe(1);
  });

  it("counts which match of how many, and nothing for a blank query", () => {
    expect(matchCount(0, 5)).toBe("1/5");
    expect(matchCount(4, 5)).toBe("5/5");
    expect(matchCount(9, 5)).toBe("5/5");
    expect(matchCount(0, 0)).toBe("0/0");
    for (const query of ["", "   ", "absent"]) expect(findInChat([said("a-1", "some words")], query)).toEqual([]);
  });

  it("steps to the next and the previous match, round both ends", () => {
    expect(stepMatch(0, 3, 1)).toBe(1);
    expect(stepMatch(2, 3, 1)).toBe(0);
    expect(stepMatch(0, 3, -1)).toBe(2);
    expect(stepMatch(0, 0, 1)).toBe(0);
  });
});
