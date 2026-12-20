import { describe, expect, it } from "vitest";
import type { FeedRow } from "@/engine/feed";
import { BLOCK_ROWS, blocksOf } from "./blocks";

const row = (id: string): FeedRow => ({ kind: "notice", id, entry: { kind: "notice", id, type: "system_notice", text: id, status: "completed", run: 1, at: 1 } });
const rows = (count: number, name = "r") => Array.from({ length: count }, (_, i) => row(`${name}${i}`));
const told = (blocks: ReturnType<typeof blocksOf>) => blocks.map((block) => `${block.id}: ${block.rows.map(({ id }) => id).join(" ")}`);

describe("a conversation in blocks", () => {
  it("fills one after the other, in order, and the new rows go at the end", () => {
    const home = new Map<string, number>();
    const all = rows(BLOCK_ROWS * 2 + 1);
    const first = blocksOf(all.slice(0, BLOCK_ROWS + 2), home);
    expect(first.map((block) => block.rows.length)).toEqual([BLOCK_ROWS, 2]);
    const then = blocksOf(all, home);
    expect(then.map((block) => block.rows.length)).toEqual([BLOCK_ROWS, BLOCK_ROWS, 1]);
    expect(then.flatMap((block) => block.rows)).toEqual(all);
    expect(then.slice(0, 2).map(({ id }) => id)).toEqual(first.map(({ id }) => id));
  });

  it("never moves a row to another block: one that comes between two others joins the one before it", () => {
    const home = new Map<string, number>();
    const all = rows(BLOCK_ROWS * 2);
    const before = blocksOf(all, home);
    const after = blocksOf([...all.slice(0, 3), row("late"), ...all.slice(3)], home);
    expect(after.map((block) => block.rows.length)).toEqual([BLOCK_ROWS + 1, BLOCK_ROWS]);
    expect(told([after[1]])).toEqual(told([before[1]]));
  });

  it("keeps the others where they are when rows leave: a chat gone back to", () => {
    const home = new Map<string, number>();
    const all = rows(BLOCK_ROWS * 3);
    blocksOf(all, home);
    const left = blocksOf(all.slice(0, BLOCK_ROWS + 1), home);
    expect(left.map((block) => block.rows.length)).toEqual([BLOCK_ROWS, 1]);
    // What is said next does not join rows that are gone.
    expect(blocksOf([...all.slice(0, BLOCK_ROWS + 1), row("next")], home).flatMap((block) => block.rows).at(-1)?.id).toBe("next");
  });

  it("starts again when the rows changed order, so each block is drawn once", () => {
    const home = new Map<string, number>();
    const all = rows(BLOCK_ROWS * 2);
    blocksOf(all, home);
    const turned = [...all.slice(BLOCK_ROWS), ...all.slice(0, BLOCK_ROWS)];
    const mixed = [all[0], all[BLOCK_ROWS], ...turned.filter((one) => one !== all[0] && one !== all[BLOCK_ROWS])];
    const again = blocksOf(mixed, home);
    expect(again.flatMap((block) => block.rows)).toEqual(mixed);
    expect(new Set(again.map(({ id }) => id)).size).toBe(again.length);
  });
});
