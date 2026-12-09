import { expect, it } from "vitest";
import { lineDiff } from "./lineDiff";

const fold = (count: number) => `${count} unchanged lines`;
const shape = (lines: ReturnType<typeof lineDiff>) => lines.map((l) => `${l.kind}:${l.text}`);

it("is empty when the texts have the same lines", () => {
  expect(lineDiff("a\nb\n", "a\nb\n", fold)).toEqual([]);
});

it("marks a line only the disk has as removed and a line only the buffer has as added, numbered on its side", () => {
  const lines = lineDiff("a\nagent\nc", "a\nmine\nc", fold);
  expect(shape(lines)).toEqual(["ctx:a", "del:agent", "add:mine", "ctx:c"]);
  expect(lines[1]).toMatchObject({ old: 2 });
  expect(lines[1].new).toBeUndefined();
  expect(lines[2]).toMatchObject({ new: 2 });
  expect(lines[3]).toMatchObject({ old: 3, new: 3 });
});

it("keeps a line that moved matched with its twin, not as removed and added", () => {
  expect(shape(lineDiff("a\nb\nc\nd", "a\nc\nd\nb", fold))).toEqual(["ctx:a", "del:b", "ctx:c", "ctx:d", "add:b"]);
});

it("folds a long unchanged run to its count and keeps three lines of context beside a change", () => {
  const head = Array.from({ length: 10 }, (_, i) => `h${i}`);
  const tail = Array.from({ length: 10 }, (_, i) => `t${i}`);
  const lines = lineDiff([...head, "agent", ...tail].join("\n"), [...head, "mine", ...tail].join("\n"), fold);
  expect(shape(lines)).toEqual(["hunk:7 unchanged lines", "ctx:h7", "ctx:h8", "ctx:h9", "del:agent", "add:mine", "ctx:t0", "ctx:t1", "ctx:t2", "hunk:7 unchanged lines"]);
});

it("shows a file too long to match line by line as removed then added, and still ends", () => {
  const big = (word: string) => Array.from({ length: 2500 }, (_, i) => `${word}${i}`).join("\n");
  const lines = lineDiff(big("x"), big("y"), fold);
  expect(lines.filter((l) => l.kind === "del")).toHaveLength(2500);
  expect(lines.filter((l) => l.kind === "add")).toHaveLength(2500);
});

it("draws no row for the empty piece after a final newline both files have", () => {
  expect(shape(lineDiff("a\nagent\n", "a\nmine\nmore\n", fold))).toEqual(["ctx:a", "del:agent", "add:mine", "add:more"]);
});

it("tells an emptied or filled file from a changed one", () => {
  expect(shape(lineDiff("", "a", fold))).toEqual(["del:", "add:a"]);
});
