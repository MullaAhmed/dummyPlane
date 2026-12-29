import { describe, expect, it } from "vitest";
import { co2Grams, currentLimit, formatTokens, limitTone, layLimits, liveCacheSessions, nodeSession, readStatus, totals, formatUsd, type Limits, type SessionUsage } from "./usage";

/** A status line's JSON as Claude Code 2.1.304 sent it in dummyPlane, after one answer. */
const STATUS = {
  session_id: "s1",
  model: { id: "claude-haiku-5-5", display_name: "Haiku 5.5" },
  cost: { total_api_duration_ms: 1588, total_cost_usd: 0.00738418, total_duration_ms: 26007, total_lines_added: 3, total_lines_removed: 1 },
  context_window: { total_input_tokens: 67785, total_output_tokens: 4, used_percentage: 7 },
  rate_limits: { five_hour: { resets_at: 1793069400, used_percentage: 29 }, seven_day: { resets_at: 1793311200, used_percentage: 53 } },
  prompt_cache: { warm: true, hit_ratio: 0.479, expires_at: 1793061229, ttl: "1h", requests: 1, cache_write_tokens: 35285 },
  effort: { level: "medium" },
};

describe("readStatus", () => {
  it("reads a session's usage and the plan's limits", () => {
    const { session, limits } = readStatus(STATUS, "batman", 1000);
    expect(session).toEqual({
      sessionId: "s1",
      nodeId: "batman",
      model: { id: "claude-haiku-5-5", name: "Haiku 5.5" },
      effort: "medium",
      folder: null,
      costUsd: 0.00738418,
      apiMs: 1588,
      wallMs: 26007,
      linesAdded: 3,
      linesRemoved: 1,
      inputTokens: 67785,
      outputTokens: 4,
      contextPercent: 7,
      cache: { warm: true, hitRatio: 0.479, expiresAt: 1793061229000, ttl: "1h" },
      at: 1000,
    });
    expect(limits).toEqual({
      fiveHour: { usedPercent: 29, resetsAt: 1793069400000 },
      sevenDay: { usedPercent: 53, resetsAt: 1793311200000 },
      models: [],
      at: 1000,
    });
  });

  it("reads a model's own weekly limit if Claude Code sends one", () => {
    const { limits } = readStatus({ ...STATUS, rate_limits: { ...STATUS.rate_limits, seven_day_fable: { used_percentage: 12, resets_at: 1 } } }, "batman", 0);
    expect(limits?.models).toEqual([{ key: "seven_day_fable", label: "Fable", limit: { usedPercent: 12, resetsAt: 1000 } }]);
  });

  it("reads the folder Claude was launched in, not the one a Bash cd took it to", () => {
    const status = { ...STATUS, cwd: "D:/work/wt/upload/src", workspace: { current_dir: "D:/work/wt/upload/src", project_dir: "D:/work/wt/upload" } };
    expect(readStatus(status, "batman", 0).session?.folder).toBe("D:/work/wt/upload");
  });

  it("reads the folder Claude works in now, which a cd or a worktree it entered changes, and none when not sent", () => {
    const status = { ...STATUS, cwd: "D:/work/api", workspace: { current_dir: "D:/work/wt/upload/src", project_dir: "D:/work/wt/upload" } };
    expect(readStatus(status, "batman", 0).session?.cwd).toBe("D:/work/wt/upload/src");
    expect(readStatus({ ...STATUS, cwd: "D:/work/api" }, "batman", 0).session?.cwd).toBe("D:/work/api");
    expect(readStatus(STATUS, "batman", 0).session).not.toHaveProperty("cwd");
  });

  it("has no folder when Claude Code sends no project_dir", () => {
    expect(readStatus(STATUS, "batman", 0).session?.folder).toBeNull();
    expect(readStatus({ ...STATUS, cwd: "D:/work/api" }, "batman", 0).session?.folder).toBeNull();
    for (const workspace of [{ current_dir: "D:/work/api" }, { project_dir: "" }, { project_dir: 42 }, "D:/work/api", null]) {
      expect(readStatus({ ...STATUS, workspace }, "batman", 0).session?.folder).toBeNull();
    }
  });

  it("has no limits before the first answer, and nothing without a session id", () => {
    expect(readStatus({ ...STATUS, rate_limits: undefined }, "batman", 0).limits).toBeNull();
    expect(readStatus({ cost: {} }, "batman", 0)).toEqual({ session: null, limits: null });
    expect(readStatus("x", "batman", 0)).toEqual({ session: null, limits: null });
  });
});

describe("totals", () => {
  const session = (id: string, model: string, name: string, cost: number, input: number, output: number): SessionUsage => ({
    sessionId: id,
    nodeId: id,
    model: { id: model, name },
    effort: null,
    folder: null,
    costUsd: cost,
    apiMs: 1000,
    wallMs: 60_000,
    linesAdded: 10,
    linesRemoved: 2,
    inputTokens: input,
    outputTokens: output,
    contextPercent: 5,
    cache: null,
    at: 0,
  });

  it("adds the sessions up, by model too, with their CO₂ estimate", () => {
    const sum = totals([session("a", "claude-opus-5-6", "Opus 5.6", 1, 1_000_000, 10_000), session("b", "claude-opus-5-6", "Opus 5.6", 0.5, 0, 0), session("c", "claude-haiku-5-5", "Haiku 5.5", 0.25, 2_000_000, 0)]);
    expect(sum).toMatchObject({ costUsd: 1.75, apiMs: 3000, wallMs: 180_000, linesAdded: 30, linesRemoved: 6, sessions: 3 });
    expect(sum.byModel).toEqual([
      { name: "Opus 5.6", costUsd: 1.5, inputTokens: 1_000_000, outputTokens: 10_000, sessions: 2, co2Grams: 78 + 16.52 },
      { name: "Haiku 5.5", costUsd: 0.25, inputTokens: 2_000_000, outputTokens: 0, sessions: 1, co2Grams: 20 },
    ]);
    expect(sum.co2Grams).toBeCloseTo(114.52);
  });
});

describe("co2Grams", () => {
  it("uses claude-carbon's factors per model family, Sonnet's by default", () => {
    expect(co2Grams("claude-fable-5-1", 1_000_000, 1_000_000)).toBe(156 + 3304);
    expect(co2Grams("claude-sonnet-5-6", 1_000_000, 0)).toBe(39);
    expect(co2Grams("mystery", 0, 1_000_000)).toBe(826);
  });
});

describe("formatting", () => {
  it("colours a limit by how much of it is used", () => {
    expect(limitTone(50)).toBe("ok");
    expect(limitTone(75)).toBe("late");
    expect(limitTone(95)).toBe("over");
  });
});

describe("layLimits", () => {
  const limits = (five: [number, number] | null, week: [number, number] | null, at = 0): Limits => ({
    ...(five ? { fiveHour: { usedPercent: five[0], resetsAt: five[1] } } : {}),
    ...(week ? { sevenDay: { usedPercent: week[0], resetsAt: week[1] } } : {}),
    models: [],
    at,
  });

  it("keeps each window's latest reading from a terminal's first report: an older session's does not take the meter back", () => {
    const now = limits([60, 2000], [50, 9000], 2);
    // Session A answered last in the previous window (it resets earlier): its 20 % is stale.
    expect(layLimits(now, limits([20, 1000], [40, 9000], 3), null)).toMatchObject(limits([60, 2000], [50, 9000], 3));
    // Same window: the higher use is the later one.
    expect(layLimits(now, limits([65, 2000], null, 4), null)).toMatchObject(limits([65, 2000], [50, 9000], 4));
    expect(layLimits(null, limits(null, [10, 5], 1), null)).toMatchObject(limits(null, [10, 5], 1));
  });

  it("leaves out what a terminal repeats of its last report, and takes what changed as the account's latest", () => {
    const now = limits([60, 2000], [50, 9000], 2);
    const last = limits([20, 1000], [40, 9000], 1);
    expect(layLimits(now, limits([20, 1000], [40, 9000], 3), last)).toMatchObject(limits([60, 2000], [50, 9000], 3));
    // An answer just given: lower, resetting earlier, it is still the latest.
    expect(layLimits(now, limits([21, 1000], [40, 9000], 3), last)).toMatchObject(limits([21, 1000], [50, 9000], 3));
    expect(layLimits(null, limits([20, 1000], null, 3), last)).toMatchObject(limits(null, null, 3));
  });

  it("reads a window past its reset as reset", () => {
    expect(currentLimit({ usedPercent: 80, resetsAt: 1000 }, 999)).toEqual({ usedPercent: 80, resetsAt: 1000 });
    expect(currentLimit({ usedPercent: 80, resetsAt: 1000 }, 1000)).toEqual({ usedPercent: 0, resetsAt: null });
    expect(currentLimit({ usedPercent: 80, resetsAt: null }, 5)).toEqual({ usedPercent: 80, resetsAt: null });
  });
});

it("writes costs the English way", () => {
  expect(formatUsd(0.00738)).toBe("$0.0074");
  expect(formatUsd(12.5)).toBe("$12.50");
});

it("names a session without a model", () => {
  const unknown: SessionUsage = { sessionId: "a", nodeId: "n", model: null, effort: null, folder: null, costUsd: 1, apiMs: 0, wallMs: 0, linesAdded: 0, linesRemoved: 0, inputTokens: 1, outputTokens: 1, contextPercent: null, cache: null, at: 0 };
  expect(totals([unknown]).byModel[0].name).toBe("Unknown model");
});

describe("the prompt cache section (backlog 27 oct)", () => {
  const cached = (sessionId: string, nodeId: string, at: number) =>
    ({ sessionId, nodeId, at, cache: { warm: true, hitRatio: 0.5, expiresAt: null, ttl: "5m" } }) as unknown as SessionUsage;

  it("keeps the latest session of each node still on the canvas, not the closed agents' or the earlier runs'", () => {
    const list = [cached("s1", "hulk", 1), cached("s2", "hulk", 3), cached("s3", "gone", 2), { ...cached("s4", "cyclops", 2), cache: null } as SessionUsage];
    expect(liveCacheSessions(list, new Set(["hulk", "cyclops"])).map((s) => s.sessionId)).toEqual(["s2"]);
  });
});

it("finds what a terminal's Claude reported last, whichever conversation it was, and nothing for another terminal", () => {
  const report = (sessionId: string, nodeId: string, at: number) => ({ sessionId, nodeId, at }) as unknown as SessionUsage;
  const sessions = { s1: report("s1", "batman", 10), s2: report("s2", "batman", 30), s3: report("s3", "cyborg", 50) };
  expect(nodeSession(sessions, "batman")?.sessionId).toBe("s2");
  expect(nodeSession(sessions, "aquaman")).toBeUndefined();
  // Started again at 40: what it reported before is an earlier run's.
  expect(nodeSession(sessions, "batman", 40)).toBeUndefined();
  expect(nodeSession(sessions, "batman", 20)?.sessionId).toBe("s2");
});

it("writes token counts short", () => {
  expect([formatTokens(950), formatTokens(67_785), formatTokens(1_250_000)]).toEqual(["950", "67.8 k", "1.3 M"]);
});

it("passes to millions where thousands would round up to a thousand", () => {
  // 999.95 k and up round to "1000.0 k": that is "1.0 M".
  expect([formatTokens(999_949), formatTokens(999_950), formatTokens(999_999), formatTokens(1_000_000)]).toEqual(["999.9 k", "1.0 M", "1.0 M", "1.0 M"]);
});

it("reads a model's own limit alone, without the session or week windows (backlog 27 oct)", () => {
  const { limits } = readStatus({ session_id: "s", rate_limits: { seven_day_fable: { used_percentage: 40, resets_at: 1 } } }, "n", 0);
  expect(limits?.fiveHour).toBeUndefined();
  expect(limits?.models.map((m) => [m.label, m.limit.usedPercent])).toEqual([["Fable", 40]]);
});

describe("a resumed conversation's spending (backlog usage)", () => {
  const status = (cost: number) => ({ session_id: "s1", cost: { total_cost_usd: cost, total_lines_added: cost * 10 } });

  it("counts only what this launch spent, the first report being the baseline", async () => {
    const { usageStore, markResumedLaunch } = await import("./usageStore");
    markResumedLaunch("n1");
    usageStore.getState().apply({ nodeId: "n1", status: status(2) }, 1);
    usageStore.getState().apply({ nodeId: "n1", status: status(2.5) }, 2);
    const session = usageStore.getState().sessions.s1;
    expect(session.costUsd).toBe(2.5);
    expect(totals([session]).costUsd).toBeCloseTo(0.5);
    expect(totals([session]).linesAdded).toBeCloseTo(5);
  });

  it("counts everything for a conversation that was not resumed", async () => {
    const { usageStore } = await import("./usageStore");
    usageStore.getState().apply({ nodeId: "n2", status: { session_id: "s2", cost: { total_cost_usd: 1 } } }, 1);
    expect(totals([usageStore.getState().sessions.s2]).costUsd).toBe(1);
  });
});
