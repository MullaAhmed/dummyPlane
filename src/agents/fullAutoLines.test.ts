import { beforeEach, describe, expect, it } from "vitest";
import type { FeedRow } from "@/engine/feed";
import { addFullAutoLine, fullAutoLinesOf, fullAutoLinesStore, withFullAutoLines } from "./fullAutoLines";

const message = (id: string, at: number): FeedRow => ({ kind: "message", id, entry: { kind: "message", id, at, run: 1 } as never });
const work = (id: string, at: number): FeedRow => ({ kind: "work", id, run: 1, steps: [{ at } as never], live: false, files: 0, ms: 0 });

describe("Full auto's lines on the canvas card", () => {
  beforeEach(() => fullAutoLinesStore.setState({ lines: {} }));

  it("are made from what Rust let through, per node, in plain words", () => {
    addFullAutoLine({ at: 2_000, node: "n1", tool: "Bash", what: "deleted D:/work/example-project-old, outside its folder (`rm -rf D:/work/example-project-old`)" });
    const [line] = fullAutoLinesOf("n1");
    expect(line!.text).toBe("Full auto let this through: deleted D:/work/example-project-old, outside its folder (`rm -rf D:/work/example-project-old`)");
    expect(fullAutoLinesOf("n2")).toEqual([]);
  });

  it("stand after the row where the step happened, as notices of their own type", () => {
    const rows = [message("m1", 1_000), work("w1", 1_500), message("m2", 3_000)];
    addFullAutoLine({ at: 2_000, node: "n1", tool: "Bash", what: "x" });
    const lines = fullAutoLinesOf("n1");
    const out = withFullAutoLines(rows, lines);
    expect(out.map((row) => row.id)).toEqual(["m1", "w1", lines[0]!.id, "m2"]);
    expect(out[2]).toMatchObject({ kind: "notice", entry: { type: "full-auto" } });
    // The same array, and the same row objects, while nothing changed.
    expect(withFullAutoLines(rows, lines)).toBe(out);
    expect(withFullAutoLines([...rows], lines)[2]).toBe(out[2]);
    expect(withFullAutoLines(rows, [])).toBe(rows);
  });
});
