import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { errorWords } from "../src/chat/plainError";
import { errorKind, sameWords } from "../src/engine/errorKinds";
import { errorsOf } from "./errors";

const SAID = "API Error: 400 The request was refused: the model is not available to this account.";
const row = (id: string, type: string, more: object = {}) => ({ item: { id, type, runId: "r1", ...more } });
const error = (id: string, message = SAID) => row(id, "error", { failure: { class: "provider_error", message } });
const read = () => {
  const errors = errorsOf(errorKind, sameWords);
  errors.words({ ...errorWords(), other: { title: "The agent stopped on an error", next: "Send a message to try again" } });
  return errors;
};

describe("a failed turn in the page", () => {
  it("leaves out the reply that says what the error after it says, and no other", () => {
    const errors = read();
    expect([...errors.repeats([row("a", "user_message", { text: "Go" }), row("b", "assistant_message", { text: `${SAID}\n` }), error("c")])]).toEqual(["b"]);
    expect([...errors.repeats([row("b", "assistant_message", { text: "I looked first." }), error("c")])]).toEqual([]);
    expect([...errors.repeats([row("b", "assistant_message", { text: SAID }), row("d", "command_execution"), error("c")])]).toEqual([]);
    expect([...errors.repeats([row("b", "assistant_message", { text: SAID, runId: "r0" }), error("c")])]).toEqual([]);
  });

  it("is one row, with what happened, its own words and what to do next", () => {
    const next = "Pick another model under the message field, then send your message again";
    expect(read().shown(SAID)).toEqual({ label: "This model cannot be used with your account", detail: `${SAID}\n${next}`, next, known: true });
    // One the app has no words for keeps its own in sight.
    expect(read().shown("exit 1")).toEqual({ label: "The agent stopped on an error", detail: "exit 1\nSend a message to try again", next: "Send a message to try again", known: false });
  });

  it("stays the page's own row before the app gave its words", () => expect(errorsOf(errorKind, sameWords).shown(SAID)).toBeNull());

  it("has no banner while a row says it", () => {
    expect(read().inRows([error("c")], SAID)).toBe(true);
    expect(read().inRows([error("c", "another")], SAID)).toBe(false);
    expect(read().inRows([row("b", "assistant_message", { text: SAID })], SAID)).toBe(false);
  });

  it("is drawn as on the card: the octagon and the words, no box", () => {
    const { patches } = JSON.parse(readFileSync(join(__dirname, "manifest.json"), "utf8")) as { patches: Record<string, { edits: [string, string][] }> };
    const page = patches["apps/web/src/components/chat/TimelineWorkEntryRow.tsx"]!.edits.map(([, to]) => to).join("\n");
    const card = readFileSync(join(__dirname, "../src/chat/ErrorWords.tsx"), "utf8");
    expect(card).toContain("<OctagonX ");
    expect(page).toContain("<OctagonXIcon ");
    for (const words of [card, page]) expect(words).not.toMatch(/TriangleAlert|bg-(?:dp-)?(?:danger|destructive)/);
  });
});
