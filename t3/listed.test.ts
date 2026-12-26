import { describe, expect, it } from "vitest";
import { isListed, offCanvas, sameListed, unloadedListed, type Listed } from "./listed";

const key = (threadId: string) => `env\u0000${threadId}`;
const listed: Listed = { threads: new Set(["boss", "quill"]), sessions: new Set(["s-1"]), parents: new Map([["quill", "boss"]]) };

describe("the client's lists show the canvas's agents alone", () => {
  it("hides every thread with no card, and keeps the page's own hidden tasks hidden", () => {
    const hidden = offCanvas(new Set([key("task")]), listed);
    expect(hidden.size).toBeGreaterThan(0);
    expect(hidden.has(key("boss"))).toBe(false);
    expect(hidden.has(key("quill"))).toBe(false);
    // A sub-agent closed on the canvas: its card is gone, its thread is still the engine's.
    expect(hidden.has(key("old-sub-agent"))).toBe(true);
    expect(hidden.has(key("task"))).toBe(true);
  });

  it("lists a terminal agent's imported thread by its session", () => {
    expect(isListed(listed, "import:claudeAgent:s-1")).toBe(true);
    expect(isListed(listed, "import:claudeAgent:s-2")).toBe(false);
  });

  it("hides nothing more than the page does until the app said what is on the canvas", () => {
    const delegated = new Set([key("task")]);
    expect(offCanvas(delegated, null)).toBe(delegated);
  });

  it("tells a change only when the set changed", () => {
    const parents = new Map([["quill", "boss"]]);
    expect(sameListed(listed, { threads: new Set(["quill", "boss"]), sessions: new Set(["s-1"]), parents })).toBe(true);
    expect(sameListed(listed, { threads: new Set(["boss"]), sessions: new Set(["s-1"]), parents })).toBe(false);
    expect(sameListed(listed, { threads: new Set(["quill", "boss"]), sessions: new Set(["s-1"]), parents: new Map() })).toBe(false);
    expect(sameListed(null, listed)).toBe(false);
  });

  it("counts as 'N more' only the threads with a card the list has not loaded", () => {
    // boss loaded, quill not: one more, whatever the engine counts.
    expect(unloadedListed(listed, [{ id: "boss" }, { id: "old-sub-agent" }], 7)).toBe(1);
    expect(unloadedListed(listed, [], 1)).toBe(1);
  });
});
