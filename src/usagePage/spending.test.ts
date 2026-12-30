import { describe, expect, it, vi } from "vitest";
import { dayAfter, spendingOf, spentModel, summaryInput } from "./spending";

vi.mock("@excalidraw/excalidraw", () => ({}));

const totals = (uncachedInputTokens: number, cachedInputTokens = 0, cacheCreationTokens = 0, outputTokens = 0) => ({ uncachedInputTokens, cachedInputTokens, cacheCreationTokens, outputTokens, reasoningTokens: 7 });
/** A bucket as the engine gives it (upstream's `UsageBucket`, 0.1.16). */
const bucket = (day: string, model: string, costUsd: number, more: Record<string, unknown> = {}) => ({ day, provider: "claude", model, totals: totals(100, 200, 300, 400), costUsd, records: 10, unpricedRecords: 0, sessions: 1, ...more });
const answer = (buckets: unknown[], more: Record<string, unknown> = {}) => ({ readAt: "2026-12-30T10:00:00.000Z", buckets, sources: [{ status: "ok" }], pricing: { status: "fresh" }, ...more });
const NOW = new Date(2026, 11, 30, 14, 5, 31).getTime();

describe("summaryInput", () => {
  it("asks for whole days, today the last of them, in this PC's zone", () => {
    expect(summaryInput(7, NOW, "Europe/Paris")).toEqual({ sinceDay: "2026-12-24", untilDay: "2026-12-30", timeZone: "Europe/Paris" });
    expect(summaryInput(90, NOW, "Europe/Paris").sinceDay).toBe("2026-10-02");
  });

  it("asks for the last 24 hours by the hour, to the minute", () => {
    const input = summaryInput(1, NOW, "Europe/Paris");
    expect(input).toMatchObject({ sinceDay: "2026-12-29", untilDay: "2026-12-30", resolution: "hour", untilTime: new Date(2026, 11, 30, 14, 5).toISOString() });
    expect(Date.parse(input.untilTime!) - Date.parse(input.sinceTime!)).toBe(24 * 3_600_000);
  });

  it("counts days in the calendar, over the end of a month and a change of the clocks", () => {
    expect(dayAfter("2026-10-24", 2)).toBe("2026-10-26");
    expect(dayAfter("2027-01-01", -1)).toBe("2026-12-31");
  });
});

describe("spendingOf", () => {
  const week = summaryInput(7, NOW, "Europe/Paris");

  it("adds up the days, the models and the whole, thinking not counted twice, a day with nothing in its place", () => {
    const spending = spendingOf(answer([bucket("2026-12-24", "claude-opus-5-6", 2), bucket("2026-12-30", "claude-opus-5-6", 1), bucket("2026-12-30", "claude-haiku-5-5-20261001", 5)]), week);
    expect(spending).toMatchObject({ costUsd: 8, tokens: 3000, unpricedTokens: 0, partial: false, noPrices: false, refreshing: false, readAt: Date.parse("2026-12-30T10:00:00.000Z") });
    expect(spending.bars.map((bar) => bar.tokens)).toEqual([1000, 0, 0, 0, 0, 0, 2000]);
    expect(spending.models).toEqual([
      { key: "Haiku 5.5", label: "Haiku 5.5", ids: ["claude-haiku-5-5-20261001"], tokens: 1000, costUsd: 5 },
      { key: "Opus 5.6", label: "Opus 5.6", ids: ["claude-opus-5-6"], tokens: 2000, costUsd: 3 },
    ]);
  });

  it("puts each hour of the last 24 in its place, whatever the zone its start is written in", () => {
    const day = summaryInput(1, NOW, "Europe/Paris");
    const third = new Date(Date.parse(day.sinceTime!) + 2 * 3_600_000).toISOString().replace("Z", "+00:00");
    const spending = spendingOf(answer([bucket("2026-12-29", "claude-opus-5-6", 1, { hourStart: third })]), day);
    expect(spending.bars).toHaveLength(24);
    expect(spending.bars.findIndex((bar) => bar.tokens > 0)).toBe(2);
  });

  it("gives a model with no known price no cost, never zero, and says how many tokens the whole is without", () => {
    const spending = spendingOf(answer([bucket("2026-12-30", "someone/their-model", 0, { unpricedRecords: 10, unpricedTokens: 1000 }), bucket("2026-12-30", "claude-opus-5-6", 1)]), week);
    expect(spending.models.map(({ label, costUsd }) => [label, costUsd])).toEqual([["Opus 5.6", 1], ["someone/their-model", null]]);
    expect(spending.unpricedTokens).toBe(1000);
  });

  it("says when the figures are a minimum, when there are no prices, and when a new count is under way", () => {
    const said = (sources: unknown[], pricing = "fresh") => spendingOf(answer([], { sources, pricing: { status: pricing } }), week);
    expect(said([{ status: "ok" }, { status: "partial" }]).partial).toBe(true);
    expect(said([{ status: "failed" }]).partial).toBe(true);
    // A CLI never used on this PC has no folder: nothing is missing.
    expect(said([{ status: "missing" }]).partial).toBe(false);
    expect(said([], "unavailable").noPrices).toBe(true);
    expect(said([{ status: "ok", refreshing: true }]).refreshing).toBe(true);
  });

  it("draws nothing used from an answer it cannot read, rather than break", () => {
    expect(spendingOf(null, week)).toMatchObject({ costUsd: 0, tokens: 0, models: [] });
    expect(spendingOf({ buckets: [null, 3, { day: 4 }] }, week).tokens).toBe(0);
  });
});

it("names a model as the rest of the app does, and whose it is when it is not Claude's", () => {
  expect(spentModel("claude", "claude-sonnet-5-6[1m]")).toBe("Sonnet 5.6");
  expect(spentModel("codex", "gpt-9")).toBe("gpt-9 (Codex)");
  expect(spentModel("muse", "m")).toBe("m (muse)");
});
