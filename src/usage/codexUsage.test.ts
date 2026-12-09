import { beforeEach, describe, expect, it } from "vitest";
import type { CodexUsageEvent } from "@/ipc/usage";
import { asLimit, codexUsageStore, threadsTotal } from "./codexUsage";

const event = (patch: Partial<CodexUsageEvent> = {}): CodexUsageEvent => ({
  nodeId: "n1",
  sessionId: "t1",
  planType: "plus",
  primary: { usedPercent: 12.5, windowMinutes: 300, resetsAt: 1_796_860_000_000 },
  secondary: { usedPercent: 40, windowMinutes: 10080, resetsAt: null },
  tokens: { input: 900, cachedInput: 400, output: 100, reasoning: 30, total: 1000 },
  contextWindow: 400_000,
  ...patch,
});

beforeEach(() => codexUsageStore.setState({ plan: null, threads: {} }));

describe("Codex's usage as its rollouts report it", () => {
  it("keeps the plan's windows in Codex's order and each thread's tokens", () => {
    codexUsageStore.getState().apply(event(), 100);
    const { plan, threads } = codexUsageStore.getState();
    expect(plan?.planType).toBe("plus");
    expect(plan?.windows.map((w) => w.windowMinutes)).toEqual([300, 10080]);
    expect(threads.t1).toEqual({ nodeId: "n1", total: 1000, at: 100 });
  });

  it("leaves the plan as it was when a turn carried tokens and no window, and the other way round", () => {
    const { apply } = codexUsageStore.getState();
    apply(event(), 100);
    apply(event({ primary: null, secondary: null, tokens: { input: 1, cachedInput: 0, output: 1, reasoning: 0, total: 2000 } }), 200);
    expect(codexUsageStore.getState().plan?.at).toBe(100);
    expect(codexUsageStore.getState().threads.t1.total).toBe(2000);
    apply(event({ sessionId: "t2", tokens: null, planType: "pro", secondary: null }), 300);
    expect(codexUsageStore.getState().plan).toMatchObject({ planType: "pro", at: 300 });
    expect(codexUsageStore.getState().plan?.windows).toHaveLength(1);
    expect(codexUsageStore.getState().threads.t2).toBeUndefined();
  });

  it("adds the threads of this run, and turns a window into the bar's limit", () => {
    const { apply } = codexUsageStore.getState();
    apply(event(), 1);
    apply(event({ sessionId: "t2", nodeId: "n2", tokens: { input: 1, cachedInput: 0, output: 1, reasoning: 0, total: 500 } }), 2);
    expect(threadsTotal(codexUsageStore.getState().threads)).toBe(1500);
    expect(asLimit({ usedPercent: 12.5, windowMinutes: 300, resetsAt: 7 })).toEqual({ usedPercent: 12.5, resetsAt: 7 });
  });
});
