import { beforeEach, describe, expect, it } from "vitest";
import type { GeminiUsageEvent } from "@/ipc/usage";
import { geminiTokens, geminiUsageStore } from "./geminiUsage";

const event = (patch: Partial<GeminiUsageEvent> = {}): GeminiUsageEvent => ({
  nodeId: "n1",
  sessionId: "s1",
  tokens: { input: 100, output: 20, cached: 10, thoughts: 5, tool: 0, total: 125 },
  model: "gemini-3-pro",
  ...patch,
});

beforeEach(() => geminiUsageStore.setState({ sessions: {} }));

describe("Gemini's usage as its session files report it", () => {
  it("keeps each conversation's total so far, the last read replacing the one before", () => {
    const { apply } = geminiUsageStore.getState();
    apply(event(), 1);
    apply(event({ tokens: { input: 300, output: 70, cached: 10, thoughts: 5, tool: 0, total: 375 } }), 2);
    expect(geminiUsageStore.getState().sessions.s1).toEqual({ nodeId: "n1", total: 375, model: "gemini-3-pro", at: 2 });
  });

  it("adds the conversations of this run", () => {
    const { apply } = geminiUsageStore.getState();
    apply(event(), 1);
    apply(event({ sessionId: "s2", nodeId: "n2", tokens: { input: 1, output: 1, cached: 0, thoughts: 0, tool: 0, total: 500 } }), 2);
    expect(geminiTokens(geminiUsageStore.getState().sessions)).toBe(625);
  });
});
