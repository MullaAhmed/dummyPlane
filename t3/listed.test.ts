import { describe, expect, it } from "vitest";
import { isListed, offCanvas, sameListed, type Listed } from "./listed";

const key = (threadId: string) => `env\u0000${threadId}`;
const listed: Listed = { threads: new Set(["boss", "quill"]), sessions: new Set(["s-1"]) };

describe("the client's lists show the canvas's agents alone", () => {
  it("hides every thread with no card, and keeps T3's own hidden tasks hidden", () => {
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

  it("hides nothing more than T3 does until the app said what is on the canvas", () => {
    const delegated = new Set([key("task")]);
    expect(offCanvas(delegated, null)).toBe(delegated);
  });

  it("tells a change only when the set changed", () => {
    expect(sameListed(listed, { threads: new Set(["quill", "boss"]), sessions: new Set(["s-1"]) })).toBe(true);
    expect(sameListed(listed, { threads: new Set(["boss"]), sessions: new Set(["s-1"]) })).toBe(false);
    expect(sameListed(null, listed)).toBe(false);
  });
});
