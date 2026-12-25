import { beforeEach, describe, expect, it } from "vitest";
import { feedInput } from "@/engine/chatView";
import { feedOf, type FeedRow } from "@/engine/feed";
import { emptyChat, fromSnapshot, withSent, type ChatState } from "@/engine/reducer";
import { addFullAutoLine, fullAutoLinesOf, fullAutoLinesStore, withFullAutoLines } from "./fullAutoLines";

const T0 = Date.parse("2026-12-26T10:00:00.000Z");
const iso = (s: number) => new Date(T0 + s * 1000).toISOString();
const run = (ordinal: number, startedAt: number) => ({ id: `r${ordinal}`, ordinal, status: "completed", startedAt: iso(startedAt) });
const said = (id: string, role: "user" | "assistant", runId: string, ordinal: number, at: number) => ({ id: `i-${id}`, type: `${role}_message`, messageId: id, runId, ordinal, text: id, startedAt: iso(at), createdAt: iso(at) });
const step = (id: string, runId: string, ordinal: number, at: number) => ({ id, type: "command_execution", title: "rm", input: "rm -rf x", status: "completed", runId, ordinal, startedAt: iso(at), completedAt: iso(at + 1) });

/** As the engine tells it: an item's `ordinal` is its place, a small number, never a time. */
const chatOf = (turnItems: object[], runs: object[]): ChatState => fromSnapshot(emptyChat, { thread: { id: "t" }, runs, turnItems, messages: [] }, 1);
const rowsOf = (chat: ChatState): readonly FeedRow[] => feedOf(feedInput(chat));
const pass = (at: number) => addFullAutoLine({ at: T0 + at * 1000, node: "n1", tool: "Bash", what: "x" });
const shown = (chat: ChatState) => withFullAutoLines(rowsOf(chat), fullAutoLinesOf("n1"), chat).map((row) => (row.kind === "notice" ? "line" : row.id));
const first = [said("m1", "user", "r1", 1, 0), step("s1", "r1", 2, 5), said("a1", "assistant", "r1", 3, 20)];

describe("Full auto's lines on the canvas card", () => {
  beforeEach(() => fullAutoLinesStore.setState({ lines: {} }));

  it("are made from what Rust let through, per node, in plain words", () => {
    addFullAutoLine({ at: 2_000, node: "n1", tool: "Bash", what: "deleted D:/work/example-project-old, outside its folder (`rm -rf D:/work/example-project-old`)" });
    const [line] = fullAutoLinesOf("n1");
    expect(line!.text).toBe("Full auto let this through: deleted D:/work/example-project-old, outside its folder (`rm -rf D:/work/example-project-old`)");
    expect(fullAutoLinesOf("n2")).toEqual([]);
  });

  it("stand after the step they let through, above the reply and the turns that follow", () => {
    const chat = chatOf([...first, said("m2", "user", "r2", 1, 100), said("a2", "assistant", "r2", 2, 110)], [run(1, 0), run(2, 100)]);
    pass(6);
    pass(7);
    expect(shown(chat)).toEqual(["m1", "work:s1", "line", "line", "a1", "m2", "a2"]);
  });

  it("are the same array and the same rows while nothing changed", () => {
    const chat = chatOf(first, [run(1, 0)]);
    const rows = rowsOf(chat);
    pass(6);
    const lines = fullAutoLinesOf("n1");
    const out = withFullAutoLines(rows, lines, chat);
    expect(out[2]).toMatchObject({ kind: "notice", entry: { type: "full-auto", run: 1 } });
    expect(withFullAutoLines(rows, lines, chat)).toBe(out);
    expect(withFullAutoLines([...rows], lines, chat)[2]).toBe(out[2]);
    expect(withFullAutoLines(rows, [], chat)).toBe(rows);
  });

  it("stand above a message just sent, before the engine echoes it", () => {
    pass(30);
    expect(shown(withSent(chatOf(first, [run(1, 0)]), "m2", "next"))).toEqual(["m1", "work:s1", "a1", "line", "m2"]);
  });

  it("stay with their own turn when the next message was written while it still worked", () => {
    pass(30);
    expect(shown(chatOf([...first, said("m2", "user", "r2", 1, 3)], [run(1, 0), run(2, 100)]))).toEqual(["m1", "work:s1", "a1", "line", "m2"]);
  });
});
