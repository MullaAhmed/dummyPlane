import { describe, expect, it } from "vitest";
import raw from "./fixtures/thread-stream.json";
import { feedInput } from "./chatView";
import { feedOf } from "./feed";
import { applyItem, emptyChat, type ChatState } from "./reducer";
import { onlyWords, readStill, wordsOf } from "./stillChat";

let sequence = 0;
const event = (type: string, payload: Record<string, unknown>) => ({ kind: "event", sequence: ++sequence, event: { type, runId: payload.runId, payload } });
const run = (status: string) => event("run.updated", { id: "run-1", ordinal: 1, status });
const reply = (text: string, streaming = true) => event("message.updated", { id: "m", runId: "run-1", role: "assistant", text, streaming });
const piece = (offset: number, chunk: string) => ({ kind: "text-delta", sequence: ++sequence, target: "message", id: "m", offset, chunk });
const apply = (state: ChatState, ...items: unknown[]) => items.reduce<ChatState>(applyItem, state);

describe("a chat, the words being written aside", () => {
  it("is the same object while only words come, and they are read apart", () => {
    const read = readStill();
    const first = apply(emptyChat, run("running"), reply("It"));
    const still = read(first);
    const longer = apply(first, piece(2, " begins"));
    expect(read(longer)).toBe(still);
    expect(read(apply(longer, piece(9, " to write")))).toBe(still);
    expect(wordsOf(longer, "m")).toBe("It begins");
    expect(wordsOf(longer, "gone")).toBeUndefined();
  });

  it("is read anew for anything else: the first word, the reply's end, a step, an error", () => {
    const blank = apply(emptyChat, run("running"), reply(""));
    const began = apply(blank, piece(0, "It"));
    // Its first word gives it a row.
    expect(onlyWords(blank, began)).toBe(false);
    expect(onlyWords(began, apply(began, reply("It ends.", false)))).toBe(false);
    expect(onlyWords(began, apply(began, event("turn-item.updated", { id: "s", type: "command_execution", runId: "run-1", ordinal: 5, status: "running", input: "ls" })))).toBe(false);
    expect(onlyWords(began, { ...began, errors: ["refused"] })).toBe(false);
    // A run that ended: which of its replies fold is told by their words.
    const ended = apply(began, run("completed"));
    const late = apply(ended, piece(2, " late"));
    expect(onlyWords(late, apply(late, piece(7, " again")))).toBe(false);
  });

  it("gives the rows the feed gives, through a whole recorded chat", () => {
    const read = readStill();
    let chat = emptyChat;
    for (const item of raw as unknown[]) {
      chat = applyItem(chat, item);
      const { rows } = read(chat);
      const now = rows.map((row) => (row.kind === "message" && row.entry.streaming ? { ...row, entry: { ...row.entry, text: wordsOf(chat, row.id) } } : row));
      expect(now).toEqual(feedOf(feedInput(chat)));
    }
  });
});
