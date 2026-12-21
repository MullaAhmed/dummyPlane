import { describe, expect, it } from "vitest";
import { LEAD_WIDTH, planColumns, PROSE_WIDTH, SHORT_CELL, type TableColumn } from "./tableLayout";

const col = (label: string, ...data: unknown[]): TableColumn => ({ label, data });
const tag = (text: string) => ({ type: "element", typeName: "Tag", props: { text } });
const words = (...cols: TableColumn[]) => cols.map(() => false);
const plan = (cols: TableColumn[], available = 0) => planColumns(cols, words(...cols), available);

const PROSE = "A sentence that is far too long to stay on one line of a cell";

/** Three columns of prose (the first holds names long enough to be prose), a short one and one of Tags. */
const FIVE = [
  col("Change", "Cache the parsed catalog", "Split the mission board"),
  col("What you'd see", PROSE, PROSE),
  col("Saves, est.", "a little", "a lot"),
  col("Main risk", PROSE, PROSE),
  col("Call", tag("Do"), tag("Skip")),
];

describe("which column of a Table is what", () => {
  it("passes over a column of codes: the lead and the host are the prose after it", () => {
    const found = plan([col("ID", "COPY-01", "#3"), col("Finding", PROSE, PROSE), col("Call", tag("Fix"), tag("Keep"))]);
    expect(found).toMatchObject({ lead: 1, host: 1, fit: [true, false, true] });
  });

  it("leads with a short column of names, and gives the room to the prose", () => {
    expect(plan([col("Test", "login", "cart"), col("Why", PROSE, PROSE)])).toMatchObject({ lead: 0, host: 1, fit: [true, false] });
  });

  it("hosts on the first column of words when every cell is short", () => {
    const cols = [col("ms", 412, 88), col("Test", "login", "cart"), col("Note", "x".repeat(SHORT_CELL), "")];
    expect(planColumns(cols, [true, false, false], 0)).toMatchObject({ lead: 1, host: 1, fit: [true, true, true] });
  });

  it("has no lead among figures and Tags only, and folds nothing however narrow", () => {
    const cols = [col("ms", 412, 88), col("Call", tag("Do"), tag("Skip")), col("Size", "48 s", "6 s")];
    expect(planColumns(cols, [true, false, true], 10)).toMatchObject({ lead: -1, host: -1, fit: [true, true, true], folded: [] });
  });
});

describe("which columns of a Table fold", () => {
  it("folds none with no width yet, nor with room for all", () => {
    expect(plan(FIVE, 0).folded).toEqual([]);
    expect(plan(FIVE, 912).folded).toEqual([]);
    expect(plan(FIVE, 912)).toMatchObject({ lead: 0, host: 0 });
  });

  it("folds prose from the last column back, one at a time, and says the folded in the written order", () => {
    // Room for the host, one more of prose and the two short columns: only the last prose column goes.
    expect(plan(FIVE, LEAD_WIDTH + PROSE_WIDTH + 250).folded).toEqual([3]);
    expect(plan(FIVE, 528).folded).toEqual([1, 3]);
  });

  it("folds short words only after the prose, and never the host, the lead or a column of Tags", () => {
    expect(plan(FIVE, 340).folded).toEqual([1, 2, 3]);
    expect(plan(FIVE, 1).folded).toEqual([1, 2, 3]);
    const apart = [col("Test", "login"), col("Why", PROSE), col("Fix", PROSE), col("ms", 412)];
    expect(planColumns(apart, [false, false, false, true], 1)).toMatchObject({ lead: 0, host: 1, folded: [2] });
  });

  it("is tight only when what may not fold still asks for more than the width: the host then gives up its floor", () => {
    const run = [col("Test", "keeps the query", "signs out"), col("Status", tag("Failed"), tag("Passed")), col("Time, ms", 412, 88)];
    const at = (width: number) => planColumns(run, [false, false, true], width).tight;
    expect([at(0), at(272), at(528)]).toEqual([false, true, false]);
    // Folding its prose is enough: no need to press the host.
    expect(plan(FIVE, 528).tight).toBe(false);
  });
});
