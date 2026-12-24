import { describe, expect, it } from "vitest";
import { piecesOf, refBeside, refsToInsert, withoutImage, withoutImages } from "./imageRefs";

describe("the references to a message's pictures", () => {
  it("are those with a picture behind them; any other stays plain words", () => {
    const text = "See [Image 1], not [Image 3] nor [image 1] nor [Image 0]";
    expect(piecesOf(text, 2)).toEqual([
      { text: "See ", at: 0 },
      { text: "[Image 1]", at: 4, image: 1 },
      { text: ", not [Image 3] nor [image 1] nor [Image 0]", at: 13 },
    ]);
    expect(piecesOf(text, 0)).toEqual([{ text, at: 0 }]);
    expect(piecesOf("", 1)).toEqual([]);
  });

  it("count on when a picture is taken off, and leave no hole in the words", () => {
    expect(withoutImage("[Image 1] is old, [Image 2] is new, [Image 1] again", 1, 2)).toBe("is old, [Image 1] is new, again");
    expect(withoutImage("a [Image 2] b", 2, 2)).toBe("a b");
    expect(withoutImage("[Image 1] [Image 2] [Image 3]", 2, 3)).toBe("[Image 1] [Image 2]");
    expect(withoutImage("line\n[Image 1] next", 1, 1)).toBe("line\nnext");
  });

  it("leave alone what only looks like one", () => {
    expect(withoutImage("[Image 1] and [Image 7]", 1, 2)).toBe("and [Image 7]");
    expect(withoutImage("[Image 1]", 3, 2)).toBe("[Image 1]");
  });

  it("all go when the words come back without the pictures", () => {
    expect(withoutImages("Look at [Image 2] beside [Image 1], not [Image 4]", 2)).toBe("Look at beside, not [Image 4]");
  });

  it("are put in apart from the words around the cursor, numbered after those there", () => {
    expect(refsToInsert("", 0, 0, 0, 1)).toBe("[Image 1] ");
    expect(refsToInsert("see", 3, 3, 1, 2)).toBe(" [Image 2] [Image 3] ");
    expect(refsToInsert("see this", 3, 3, 0, 1)).toBe(" [Image 1]");
  });

  it("go whole under a Backspace or a Delete, and only from their own edge or inside", () => {
    const text = "a [Image 1] b";
    expect(refBeside(text, 11, 1, true)).toEqual({ start: 2, end: 11 });
    expect(refBeside(text, 2, 1, false)).toEqual({ start: 2, end: 11 });
    expect(refBeside(text, 2, 1, true)).toBeNull();
    expect(refBeside(text, 12, 1, true)).toBeNull();
    expect(refBeside(text, 11, 0, true)).toBeNull();
  });
});
