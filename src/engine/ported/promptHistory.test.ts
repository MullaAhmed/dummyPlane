/*
 * Cases ported from upstream v0.1.16, apps/web/src/components/chat/composerPromptHistory.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { describe, expect, it } from "vitest";
import { recallPrompt, type PastPosition } from "../promptHistory";
import type { ChatEntry } from "../reducer";

const said = (id: string, role: "user" | "assistant", text: string): ChatEntry => ({ kind: "message", id, role, text, streaming: false, run: 1, at: 0 });
const chat = [said("m-1", "user", "first"), said("a-1", "assistant", "reply"), said("m-2", "user", "second"), said("m-3", "user", "third")];

/** Presses the arrows one after the other, from `position` and `field`; gives each step's text, null where nothing happened. */
function press(entries: readonly ChatEntry[], arrows: ("up" | "down")[], position: PastPosition | null = null, field = "") {
  return arrows.map((arrow) => {
    const step = recallPrompt(entries, position, arrow, field);
    if (!step) return null;
    position = step.position;
    field = step.text;
    return step.text;
  });
}

describe("the arrows in the message field", () => {
  it("go back from the newest message sent, and stop at the oldest", () => {
    expect(press(chat, ["up", "up", "up", "up"])).toEqual(["third", "second", "first", null]);
  });

  it("go forward again, and past the newest the field empties", () => {
    expect(press(chat, ["up", "up", "down", "down", "down"])).toEqual(["third", "second", "third", "", null]);
    // A message sent meanwhile does not move the place held.
    const more = [...chat, said("m-4", "user", "fourth")];
    expect(press(more, ["up"], { entryId: "m-2", recalled: "second" }, "second")).toEqual(["first"]);
  });

  it("never replace a half-written message", () => {
    expect(recallPrompt(chat, null, "up", "half a thought")).toBeNull();
    expect(recallPrompt(chat, null, "down", "half a thought")).toBeNull();
    expect(recallPrompt(chat, null, "down", "")).toBeNull();
  });

  it("leave a recalled message alone once it is edited, and start again from an emptied field", () => {
    const position = { entryId: "m-2", recalled: "second" };
    expect(recallPrompt(chat, position, "up", "second, edited")).toBeNull();
    expect(recallPrompt(chat, position, "down", "second, edited")).toBeNull();
    expect(recallPrompt(chat, position, "up", "")?.text).toBe("third");
  });

  it("recall only what the person sent, a repeat counted once", () => {
    const mixed: ChatEntry[] = [
      said("m-1", "user", "typed"),
      said("a-1", "assistant", "reply"),
      { kind: "tool", id: "t-1", type: "command_execution", title: "Ran the tests", status: "completed", run: 1, at: 0 },
      said("m-2", "user", "again"),
      said("m-3", "user", "again"),
      said("m-4", "user", "[dummyPlane] Message from a linked agent: done"),
    ];
    expect(press(mixed, ["up", "up", "up"])).toEqual(["again", "typed", null]);
  });

  it("bring code back with its first line's indentation", () => {
    const code = '    if ready:\n        print("go")';
    expect(press([said("m-1", "user", code)], ["up"])).toEqual([code]);
  });
});
