import { AGENTS } from "@/agents/catalog";
import { modelLabel } from "@/mission/router";

/*
 * What the agents spent over a period, as the engine counts it in the sessions saved on this PC, a chat's and a
 * terminal's alike (`server.getUsageSummary`, 0.1.16): what to ask for, and the figures the Usage page draws.
 */

/** The periods to choose from, in days. */
export const PERIODS = [1, 7, 30, 90] as const;
export type Period = (typeof PERIODS)[number];

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** "2026-12-30": the day `at` is in this PC's calendar. */
export function dayOf(at: number): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** The day `count` days after `day`: in the calendar, whatever the clocks do in between. */
export const dayAfter = (day: string, count: number): string => new Date(Date.parse(`${day}T00:00:00Z`) + count * DAY).toISOString().slice(0, 10);

export interface SummaryInput {
  sinceDay: string;
  untilDay: string;
  timeZone: string;
  resolution?: "hour";
  sinceTime?: string;
  untilTime?: string;
}

/** What to ask for `period`: whole days with today as the last one; a single day is the last 24 hours, by the hour. */
export function summaryInput(period: Period, now: number, timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone): SummaryInput {
  const untilDay = dayOf(now);
  if (period > 1) return { sinceDay: dayAfter(untilDay, 1 - period), untilDay, timeZone };
  const until = Math.floor(now / 60_000) * 60_000;
  const since = until - DAY;
  return { sinceDay: dayOf(since), untilDay, timeZone, resolution: "hour", sinceTime: new Date(since).toISOString(), untilTime: new Date(until).toISOString() };
}

export interface SpendingBar {
  /** The day, or the start of the hour. */
  key: string;
  tokens: number;
}

export interface SpendingModel {
  key: string;
  label: string;
  /** The ids the engine counts it under, one name of the page's for all of them ("claude-haiku-5-5", and the same one dated). */
  ids: string[];
  tokens: number;
  /** Null when the engine knows no price of it. */
  costUsd: number | null;
}

export interface Spending {
  costUsd: number;
  tokens: number;
  /** One for each day (each hour of the last 24), the empty ones too. */
  bars: SpendingBar[];
  /** The costliest first. */
  models: SpendingModel[];
  /** Tokens no price is known for: the cost is without them. */
  unpricedTokens: number;
  /** The engine could not read all of the sessions: the figures are a minimum. */
  partial: boolean;
  /** The prices themselves could not be had. */
  noPrices: boolean;
  /** An older count, given at once: a new one is under way. */
  refreshing: boolean;
  readAt: number;
}

type Raw = Record<string, unknown>;
const object = (value: unknown): Raw => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Raw) : {});
const list = (value: unknown): Raw[] => (Array.isArray(value) ? value.map(object) : []);
const count = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0);

/** Every token of a bucket, as the page counts them: what was read, from the cache or not, and what was written. The thinking is in the output already. */
function tokensOf(bucket: Raw): number {
  const totals = object(bucket.totals);
  return count(totals.uncachedInputTokens) + count(totals.cachedInputTokens) + count(totals.cacheCreationTokens) + count(totals.outputTokens);
}

/** A model as the page names it: "Opus 5.6", and whose it is when it is not Claude's ("GPT-5.6 Sol (Codex)"). */
export function spentModel(provider: string, model: string): string {
  // The transcripts date some names ("claude-haiku-5-5-20261001"), and mark the long context.
  const label = modelLabel(model.replace(/\[1m\]$/, "").replace(/-20\d{6}$/, ""));
  return provider === "claude" ? label : `${label} (${(AGENTS as Partial<Record<string, { label: string }>>)[provider]?.label ?? provider})`;
}

/** The days or hours of the period, each to be drawn whether something was used in it or not. */
function slots(input: SummaryInput): string[] {
  if (input.resolution === "hour" && input.sinceTime) {
    const since = Date.parse(input.sinceTime);
    return Array.from({ length: 24 }, (_, i) => new Date(since + i * HOUR).toISOString());
  }
  const days: string[] = [];
  for (let day = input.sinceDay; day <= input.untilDay && days.length < 400; day = dayAfter(day, 1)) days.push(day);
  return days;
}

/** The engine's answer to `input` as the page draws it. */
export function spendingOf(answer: unknown, input: SummaryInput): Spending {
  const summary = object(answer);
  const byHour = input.resolution === "hour";
  const bars = new Map(slots(input).map((key): [string, SpendingBar] => [key, { key, tokens: 0 }]));
  const models = new Map<string, SpendingModel & { priced: boolean }>();
  let unpricedTokens = 0;
  for (const bucket of list(summary.buckets)) {
    const tokens = tokensOf(bucket);
    const cost = count(bucket.costUsd);
    const records = count(bucket.records);
    const unpriced = count(bucket.unpricedRecords);
    unpricedTokens += typeof bucket.unpricedTokens === "number" ? count(bucket.unpricedTokens) : records > 0 ? Math.round((tokens * Math.min(unpriced, records)) / records) : 0;
    const start = typeof bucket.hourStart === "string" ? Date.parse(bucket.hourStart) : Number.NaN;
    const bar = bars.get(byHour ? (Number.isFinite(start) ? new Date(start).toISOString() : "") : String(bucket.day));
    if (bar) bar.tokens += tokens;
    const label = spentModel(String(bucket.provider), String(bucket.model));
    const row = models.get(label) ?? { key: label, label, ids: [], tokens: 0, costUsd: 0, priced: false };
    const id = String(bucket.model).trim();
    if (!row.ids.includes(id)) row.ids.push(id);
    row.tokens += tokens;
    row.costUsd = (row.costUsd ?? 0) + cost;
    row.priced ||= unpriced < records || cost > 0;
    models.set(label, row);
  }
  const rows = [...models.values()].filter((row) => row.tokens > 0 || (row.costUsd ?? 0) > 0);
  const sources = list(summary.sources);
  const readAt = typeof summary.readAt === "string" ? Date.parse(summary.readAt) : Number.NaN;
  return {
    costUsd: rows.reduce((sum, row) => sum + (row.costUsd ?? 0), 0),
    tokens: rows.reduce((sum, row) => sum + row.tokens, 0),
    bars: [...bars.values()],
    models: rows
      .map(({ priced, ...row }) => ({ ...row, costUsd: priced ? row.costUsd : null }))
      .sort((a, b) => (b.costUsd ?? -1) - (a.costUsd ?? -1) || b.tokens - a.tokens),
    unpricedTokens,
    partial: sources.some((source) => source.status === "partial" || source.status === "failed"),
    noPrices: object(summary.pricing).status === "unavailable",
    refreshing: sources.some((source) => source.refreshing === true),
    readAt: Number.isFinite(readAt) ? readAt : 0,
  };
}
