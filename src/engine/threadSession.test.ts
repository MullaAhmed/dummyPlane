import { describe, expect, it } from "vitest";
import { sessionIn } from "./threadSession";

const claude = (id: string, nativeId: string | null, head: unknown = null, pendingBackgroundTasks: unknown[] = []) => ({
  id,
  driver: "claudeAgent",
  nativeThreadRef: nativeId ? { nativeId } : null,
  nativeConversationHeadRef: head,
  pendingBackgroundTasks,
});

describe("a thread's Claude session", () => {
  it("is named after its first turn, none before", () => {
    expect(sessionIn({ providerThreads: [claude("p1", "s1")] })).toEqual({ sessionId: "s1", rewound: false, background: 0 });
    expect(sessionIn({ providerThreads: [claude("p1", null)] }).sessionId).toBeNull();
    expect(sessionIn({}).sessionId).toBeNull();
    expect(sessionIn(null).sessionId).toBeNull();
  });

  it("is never guessed among several: the active one, else none", () => {
    const two = { providerThreads: [claude("p1", "s1"), claude("p2", "s2")] };
    expect(sessionIn(two).sessionId).toBeNull();
    expect(sessionIn(two, "p2").sessionId).toBe("s2");
    expect(sessionIn({ providerThreads: [claude("p1", "s1"), claude("p2", "s1")] }).sessionId).toBe("s1");
  });

  it("says a rewind not yet followed by a turn, and the background work still counted", () => {
    expect(sessionIn({ providerThreads: [claude("p1", "s1", { nativeId: "m4" })] }).rewound).toBe(true);
    expect(sessionIn({ providerThreads: [claude("p1", "s1", null, [{}, {}])] }).background).toBe(2);
  });

  it("reads Claude's threads only", () => {
    expect(sessionIn({ providerThreads: [{ ...claude("p1", "s1"), driver: "codex" }] }).sessionId).toBeNull();
  });
});
