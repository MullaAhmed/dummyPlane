import { describe, expect, it } from "vitest";
import { compareCells, isNumericColumn, numberOf, sortRows } from "./tableSort";

describe("the numbers of a Table", () => {
  it("reads a number with a unit as a number, signed or not, and nothing else", () => {
    expect([numberOf(12), numberOf("48 s"), numberOf("64%"), numberOf("−6 s"), numberOf("+12"), numberOf("$1,204.50"), numberOf("1.2 MB")]).toEqual([12, 48, 64, -6, 12, 1204.5, 1.2]);
    expect([numberOf("OPE-2"), numberOf("3 failing tests"), numberOf(""), numberOf(null), numberOf(NaN), numberOf("item 10")]).toEqual([null, null, null, null, null, null]);
  });

  it("calls a column numeric when every cell but the blanks is one, or when the Col says so", () => {
    expect(isNumericColumn([12, 340, null])).toBe(true);
    expect(isNumericColumn(["48 s", "6 s", ""])).toBe(true);
    expect(isNumericColumn(["12", "ok"])).toBe(false);
    expect(isNumericColumn([null, ""])).toBe(false);
    expect(isNumericColumn(["a", "b"], "number")).toBe(true);
    expect(isNumericColumn([1, 2], "string")).toBe(false);
  });

  it("sorts numbers by value before words, words as people count, blanks last either way", () => {
    expect(compareCells(9, 10)).toBeLessThan(0);
    expect(compareCells("48 s", "6 s")).toBeGreaterThan(0);
    expect(compareCells(3, "word")).toBeLessThan(0);
    expect(compareCells("item 9", "item 10")).toBeLessThan(0);
    const rows = [["b", 10], ["a", null], ["c", 9], ["item 10", 2], ["item 9", 1]];
    expect(sortRows(rows, { column: 1, descending: false }).map((row) => row[0])).toEqual(["item 9", "item 10", "c", "b", "a"]);
    expect(sortRows(rows, { column: 1, descending: true }).map((row) => row[0])).toEqual(["b", "c", "item 10", "item 9", "a"]);
    expect(sortRows(rows, { column: 0, descending: false }).map((row) => row[0])).toEqual(["a", "b", "c", "item 9", "item 10"]);
    expect(sortRows(rows, null)).toEqual(rows);
  });
});
