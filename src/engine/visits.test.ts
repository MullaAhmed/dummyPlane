import { describe, expect, it } from "vitest";
import type { FeedRow } from "./feed";
import { emptyChat, type ChatState } from "./reducer";
import { visitParts, VISIT_NOTICE, withVisits } from "./visits";

const message = (id: string, run: number): FeedRow => ({ kind: "message", id, entry: { kind: "message", id, role: "user", text: id, streaming: false, run, at: 0 } });
const state: ChatState = {
  ...emptyChat,
  runs: {
    a: { id: "a", ordinal: 1, status: "completed", begun: true, startedAt: "2026-12-22T14:00:00.000Z" },
    b: { id: "b", ordinal: 2, status: "completed", begun: true, startedAt: "2026-12-22T15:00:00.000Z" },
  },
};
const visit = (from: string, turns = 1) => ({ from, to: from, turns, text: "> hi\nhello" });

describe("a chat's visits to its terminal view", () => {
  it("leaves a chat with none as it is", () => {
    const rows = [message("m1", 1)];
    expect(withVisits(rows, state, undefined)).toBe(rows);
  });

  it("sits after the turns begun before it went, before those after it came back", () => {
    const rows = withVisits([message("m1", 1), message("m2", 2)], state, [visit("2026-12-22T14:30:00.000Z")]);
    expect(rows.map((row) => row.id)).toEqual(["m1", "visit:2026-12-22T14:30:00.000Z:0", "m2"]);
    const row = rows[1] as Extract<FeedRow, { kind: "notice" }>;
    expect(row.entry.type).toBe(VISIT_NOTICE);
    expect(visitParts(row.entry.text)).toEqual({ marker: expect.stringMatching(/^Went on in terminal view, .+ to .+, 1 turn$/), said: "> hi\nhello" });
  });

  it("comes last when nothing began after it, and two in a row keep their order", () => {
    const rows = withVisits([message("m1", 1), message("m2", 2)], state, [visit("2026-12-22T16:00:00.000Z"), visit("2026-12-22T16:30:00.000Z", 3)]);
    expect(rows.map((row) => row.id)).toEqual(["m1", "m2", "visit:2026-12-22T16:00:00.000Z:0", "visit:2026-12-22T16:30:00.000Z:1"]);
  });
});
