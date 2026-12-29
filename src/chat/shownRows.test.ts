import { describe, expect, it } from "vitest";
import type { FeedRow } from "@/engine/feed";
import { rowsShown } from "./shownRows";

const step = (id: string, status = "completed") => ({ kind: "tool", id, type: "command_execution", title: id, status, run: 1, at: 0 });
const work = (id: string, steps: ReturnType<typeof step>[], live = false) => ({ kind: "work", id, run: 1, steps, live, files: 0, ms: null }) as unknown as FeedRow;
const said = (id: string, role: "user" | "assistant", run = 1) => ({ kind: "message", id, entry: { kind: "message", id, role, text: id, streaming: false, run, at: 0 } }) as unknown as FeedRow;
const asked = { kind: "request", id: "ask", entry: { requestId: "r" } } as unknown as FeedRow;

const rows = [said("ask it", "user"), said("first words", "assistant"), work("w1", [step("ok"), step("bad"), step("under way", "running")]), asked, work("w2", [step("fine")]), said("the answer", "assistant")];
const failed = (id: string) => id === "bad";
const ids = (shown: readonly FeedRow[]) => shown.map((row) => (row.kind === "work" ? `${row.id}:${row.steps.map((one) => one.id).join(",")}` : row.id));

describe("Settings > Chat > Tool calls, on the card", () => {
  it("draws every row untouched", () => {
    expect(rowsShown(rows, "showAll", failed)).toBe(rows);
  });

  it("hides what succeeded, and keeps a failure and the step under way", () => {
    expect(ids(rowsShown(rows, "hideSuccessful", failed))).toEqual(["ask it", "first words", "w1:bad,under way", "ask", "the answer"]);
  });

  it("hides every step, and keeps the words and the question", () => {
    expect(ids(rowsShown(rows, "hideAll", failed))).toEqual(["ask it", "first words", "ask", "the answer"]);
  });

  it("keeps the last answer of each run alone in zen", () => {
    expect(ids(rowsShown([...rows, said("next", "user", 2), said("and done", "assistant", 2)], "zen", failed))).toEqual(["ask it", "ask", "the answer", "next", "and done"]);
  });

  it("still says that a run at work thinks", () => {
    expect(ids(rowsShown([work("w", [step("ok")], true)], "hideAll", failed))).toEqual(["w:"]);
  });
});
