/*
 * Cases ported from upstream v0.1.16, packages/shared/src/threadFindText.test.ts and apps/web/src/components/chat/threadFind.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { asSearched, asShown, findInChat, matchCount, stepMatch } from "../findText";

const said = (id: string, text: string) => ({ id, text: asSearched(asShown(text)) });
/** How many matches `query` has in one reply that reads `text`. */
const inReply = (text: string, query: string) => findInChat([said("a-1", text)], asSearched(query)).length;

describe("find in a chat", () => {
  it("ignores case and lists every match in the chat's order", () => {
    const texts = [said("m-1", "Run the Tests, then the tests again"), said("a-1", "nothing here"), said("n-1", "TESTS stopped")];
    expect(findInChat(texts, "tests")).toEqual([
      { id: "m-1", occurrence: 0 },
      { id: "m-1", occurrence: 1 },
      { id: "n-1", occurrence: 0 },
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

  it("runs over a line's end, in a paragraph and in code, not from one block into the next", () => {
    expect(inReply("the quick\nbrown fox", "quick brown")).toBe(1);
    expect(inReply("```\none\ntwo\n```", "one two")).toBe(1);
    expect(inReply("- one\n- two", "one two")).toBe(0);
  });

  it("keeps every place where it was, whatever the letters", () => {
    expect(asSearched("\u0130stanbul\tA\u00a0B")).toHaveLength("\u0130stanbul\tA\u00a0B".length);
    expect(inReply("\u0130stanbul and WALNUT", "walnut")).toBe(1);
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
