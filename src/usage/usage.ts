import { messages } from "@/i18n";
import { usageMessages } from "./messages";
import { formatDecimal } from "@/i18n/format";
import type { BudgetTone } from "@/mission/mission";

/**
 * Claude's usage, as each session's status line hands it to
 * dummyPlane: the plan's limits, and the cost, time, code and tokens of the
 * sessions of this run of the app.
 */
export interface Limit {
  usedPercent: number;
  /** Epoch milliseconds. */
  resetsAt: number | null;
}

export interface Limits {
  /** The 5-hour window: "Session". */
  fiveHour?: Limit;
  /** The 7-day window, all models: "Week". */
  sevenDay?: Limit;
  /** A model's own weekly window (`seven_day_fable`…), when Claude Code sends one. */
  models: { key: string; label: string; limit: Limit }[];
  at: number;
}

export interface SessionUsage {
  sessionId: string;
  nodeId: string;
  model: { id: string; name: string } | null;
  /** Claude's effort level now (`/effort`), when Claude Code sends it. */
  effort: string | null;
  /**
   * The folder Claude was launched in (`workspace.project_dir`), when Claude Code sends it: a user may `cd` in the
   * shell and start `claude` by hand somewhere else than the terminal's folder. Not `cwd`, which follows Bash `cd`s.
   */
  folder: string | null;
  /**
   * The folder Claude works in now (`workspace.current_dir`, else `cwd`), when Claude Code sends it: it follows a Bash
   * `cd` and a worktree Claude entered, so the agent's foot shows the worktree it is in (`@/nodes/terminal/worktree`).
   */
  cwd?: string;
  costUsd: number;
  apiMs: number;
  wallMs: number;
  linesAdded: number;
  linesRemoved: number;
  inputTokens: number;
  outputTokens: number;
  contextPercent: number | null;
  /**
   * A resumed conversation keeps its session id, and Claude restores its cumulative figures: what the
   * first report of this launch already held, taken off the totals so only this run's spending counts.
   */
  before?: { costUsd: number; apiMs: number; wallMs: number; linesAdded: number; linesRemoved: number };
  /** The prompt cache: warm while it holds, until `expiresAt`. */
  cache: { warm: boolean; hitRatio: number | null; expiresAt: number | null; ttl: string | null } | null;
  at: number;
}

type Raw = Record<string, unknown>;
const object = (value: unknown): Raw | null => (typeof value === "object" && value !== null ? (value as Raw) : null);
const number = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);
const text = (value: unknown): string | null => (typeof value === "string" && value ? value : null);
/** Claude Code gives instants in epoch seconds. */
const millis = (seconds: unknown) => {
  const value = number(seconds);
  return value === null ? null : value * 1000;
};

function readLimit(raw: unknown): Limit | null {
  const r = object(raw);
  const used = number(r?.used_percentage);
  return r && used !== null ? { usedPercent: used, resetsAt: millis(r.resets_at) } : null;
}

const capitalized = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/** The later of two readings of a window: the later reset, else the higher use (a window's use only grows). */
function later(a: Limit | undefined, b: Limit | undefined): Limit | undefined {
  if (!a || !b) return a ?? b;
  if ((a.resetsAt ?? 0) !== (b.resetsAt ?? 0)) return (a.resetsAt ?? 0) > (b.resetsAt ?? 0) ? a : b;
  return a.usedPercent >= b.usedPercent ? a : b;
}

/**
 * Each session's status line carries the limits of its own last answer: an older session's must not take the meter
 * back, and a window missing from a reading stays as it was. Readings of one account only: another account's windows
 * reset at other times (`usageStore` keeps each account's).
 */
export function mergeLimits(known: Limits | null, read: Limits): Limits {
  if (!known) return read;
  const merged: Limits = { models: [], at: Math.max(known.at, read.at) };
  const fiveHour = later(known.fiveHour, read.fiveHour);
  const sevenDay = later(known.sevenDay, read.sevenDay);
  if (fiveHour) merged.fiveHour = fiveHour;
  if (sevenDay) merged.sevenDay = sevenDay;
  const keys = [...new Set([...known.models, ...read.models].map((m) => m.key))];
  for (const key of keys) {
    const a = known.models.find((m) => m.key === key);
    const b = read.models.find((m) => m.key === key);
    const limit = later(a?.limit, b?.limit)!;
    merged.models.push({ key, label: (b ?? a)!.label, limit });
  }
  return merged;
}

const sameLimit = (a: Limit | undefined, b: Limit | undefined) => !!a && !!b && a.usedPercent === b.usedPercent && a.resetsAt === b.resetsAt;

/**
 * A Claude process keeps its last answer's limits until its next answer: after a `/login`, its own or another
 * terminal's on the same Claude folder, its status lines name the new account and still carry the previous one's
 * windows. Of a terminal's reading, the windows it repeats of `carried` (what it reported under the account before) are
 * left out; a window that differs is the new account's, and no longer in doubt. Null when no window is left.
 */
export function dropCarried(read: Limits, carried: Limits): { read: Limits | null; carried: Limits | null } {
  const kept: Limits = { models: [], at: read.at };
  const doubt: Limits = { models: [], at: carried.at };
  for (const key of ["fiveHour", "sevenDay"] as const) {
    if (sameLimit(read[key], carried[key])) doubt[key] = carried[key];
    else if (read[key]) kept[key] = read[key];
    // A window the reading leaves out stays in doubt.
    else if (carried[key]) doubt[key] = carried[key];
  }
  for (const m of read.models) {
    const before = carried.models.find((c) => c.key === m.key);
    if (sameLimit(m.limit, before?.limit)) doubt.models.push(before!);
    else kept.models.push(m);
  }
  doubt.models.push(...carried.models.filter((c) => !read.models.some((m) => m.key === c.key)));
  const any = (l: Limits) => !!(l.fiveHour || l.sevenDay || l.models.length);
  return { read: any(kept) ? kept : null, carried: any(doubt) ? doubt : null };
}

/** The Claude account a terminal reported from last ("" when unknown), and when. */
export interface NodeAccount {
  account: string;
  at: number;
}

/**
 * The account whose limits the meter shows: the one the active profile's terminals reported from last, so with
 * several profiles at work it stays on the account new agents start with; else the one any terminal reported from
 * last. A `/login` changes it at the next status line of its terminal. Null before any status line.
 */
export function shownAccount(nodes: Readonly<Record<string, NodeAccount>>, onActiveProfile: (nodeId: string) => boolean): string | null {
  let latest: NodeAccount | undefined;
  let active: NodeAccount | undefined;
  for (const [nodeId, n] of Object.entries(nodes)) {
    if (!latest || n.at >= latest.at) latest = n;
    if (onActiveProfile(nodeId) && (!active || n.at >= active.at)) active = n;
  }
  return (active ?? latest)?.account ?? null;
}

/** A window past its reset starts again from zero, until the next answer says more. */
export function currentLimit(limit: Limit, now: number): Limit {
  return limit.resetsAt !== null && limit.resetsAt <= now ? { usedPercent: 0, resetsAt: null } : limit;
}

/** One status line's JSON: the session's usage, and the limits once the first answer came (null before). */
export function readStatus(raw: unknown, nodeId: string, now: number): { session: SessionUsage | null; limits: Limits | null } {
  const r = object(raw);
  const sessionId = text(r?.session_id);
  if (!r || !sessionId) return { session: null, limits: null };
  const cost = object(r.cost) ?? {};
  const context = object(r.context_window) ?? {};
  const model = object(r.model);
  const cache = object(r.prompt_cache);
  const cwd = text(object(r.workspace)?.current_dir) ?? text(r.cwd);
  const session: SessionUsage = {
    sessionId,
    nodeId,
    model: model && text(model.id) ? { id: text(model.id)!, name: text(model.display_name) ?? text(model.id)! } : null,
    effort: text(object(r.effort)?.level),
    folder: text(object(r.workspace)?.project_dir),
    ...(cwd ? { cwd } : {}),
    costUsd: number(cost.total_cost_usd) ?? 0,
    apiMs: number(cost.total_api_duration_ms) ?? 0,
    wallMs: number(cost.total_duration_ms) ?? 0,
    linesAdded: number(cost.total_lines_added) ?? 0,
    linesRemoved: number(cost.total_lines_removed) ?? 0,
    inputTokens: number(context.total_input_tokens) ?? 0,
    outputTokens: number(context.total_output_tokens) ?? 0,
    contextPercent: number(context.used_percentage),
    cache: cache ? { warm: cache.warm === true, hitRatio: number(cache.hit_ratio), expiresAt: millis(cache.expires_at), ttl: text(cache.ttl) } : null,
    at: now,
  };
  const rates = object(r.rate_limits);
  if (!rates) return { session, limits: null };
  const limits: Limits = { models: [], at: now };
  const fiveHour = readLimit(rates.five_hour);
  const sevenDay = readLimit(rates.seven_day);
  if (fiveHour) limits.fiveHour = fiveHour;
  if (sevenDay) limits.sevenDay = sevenDay;
  for (const [key, value] of Object.entries(rates)) {
    const model = /^seven_day_([a-z]+)$/.exec(key)?.[1];
    const limit = readLimit(value);
    if (model && limit) limits.models.push({ key, label: capitalized(model), limit });
  }
  return { session, limits };
}

/**
 * gCO₂e per million tokens, input and output, by model family: claude-carbon's
 * factors (MIT, Gaetan Wittebolle; Jegham et al. 2025, AWS grid 0.287 kgCO₂e/kWh).
 * Order-of-magnitude estimates.
 */
const CO2_FACTORS: Record<string, { input: number; output: number }> = {
  fable: { input: 156, output: 3304 },
  opus: { input: 78, output: 1652 },
  sonnet: { input: 39, output: 826 },
  haiku: { input: 10, output: 207 },
};

export function co2Grams(modelId: string, inputTokens: number, outputTokens: number): number {
  const family = Object.keys(CO2_FACTORS).find((name) => modelId.toLowerCase().includes(name)) ?? "sonnet";
  const factor = CO2_FACTORS[family];
  return (inputTokens * factor.input + outputTokens * factor.output) / 1_000_000;
}

export interface ModelTotal {
  name: string;
  costUsd: number;
  inputTokens: number;
  outputTokens: number;
  sessions: number;
  co2Grams: number;
}

/** The figures a session spent since this launch: its cumulative figures less what a resumed conversation brought. */
export function spent(s: SessionUsage, key: "costUsd" | "apiMs" | "wallMs" | "linesAdded" | "linesRemoved"): number {
  return Math.max(0, s[key] - (s.before?.[key] ?? 0));
}

/** The sessions added up, and by model, the costliest first. */
export function totals(sessions: readonly SessionUsage[]) {
  const byModel = new Map<string, ModelTotal>();
  for (const s of sessions) {
    const name = s.model?.name ?? messages(usageMessages).unknownModel;
    const row = byModel.get(name) ?? { name, costUsd: 0, inputTokens: 0, outputTokens: 0, sessions: 0, co2Grams: 0 };
    row.costUsd += spent(s, "costUsd");
    row.inputTokens += s.inputTokens;
    row.outputTokens += s.outputTokens;
    row.sessions += 1;
    row.co2Grams += co2Grams(s.model?.id ?? "", s.inputTokens, s.outputTokens);
    byModel.set(name, row);
  }
  const sum = (pick: (s: SessionUsage) => number) => sessions.reduce((total, s) => total + pick(s), 0);
  const models = [...byModel.values()].sort((a, b) => b.costUsd - a.costUsd);
  return {
    sessions: sessions.length,
    costUsd: sum((s) => spent(s, "costUsd")),
    apiMs: sum((s) => spent(s, "apiMs")),
    wallMs: sum((s) => spent(s, "wallMs")),
    linesAdded: sum((s) => spent(s, "linesAdded")),
    linesRemoved: sum((s) => spent(s, "linesRemoved")),
    co2Grams: models.reduce((total, m) => total + m.co2Grams, 0),
    byModel: models,
  };
}

/** The prompt cache lists the sessions that can still be warm: a node still on the canvas, its latest session only. */
export function liveCacheSessions(sessions: readonly SessionUsage[], nodeIds: ReadonlySet<string>): SessionUsage[] {
  const latest = new Map<string, SessionUsage>();
  for (const s of sessions) {
    if (!s.cache || !nodeIds.has(s.nodeId)) continue;
    const known = latest.get(s.nodeId);
    if (!known || s.at >= known.at) latest.set(s.nodeId, s);
  }
  return [...latest.values()];
}

/**
 * What a terminal's Claude reported last: the latest session of the node, whatever its id (`--continue`
 * runs under another one), and no older than `since`, its last launch: a restarted one says nothing until
 * its own first status line. None after the app restarted either: kept in memory.
 */
export function nodeSession(sessions: Readonly<Record<string, SessionUsage>>, nodeId: string, since = 0): SessionUsage | undefined {
  let latest: SessionUsage | undefined;
  for (const s of Object.values(sessions)) if (s.nodeId === nodeId && s.at >= since && (!latest || s.at >= latest.at)) latest = s;
  return latest;
}

/** "67.8 k", "1.2 M" tokens. */
export function formatTokens(count: number): string {
  // From 999.95 k, one decimal of thousands would read "1000.0 k".
  if (count >= 999_950) return `${formatDecimal(count / 1_000_000, 1)} M`;
  if (count >= 1_000) return `${formatDecimal(count / 1_000, 1)} k`;
  return String(count);
}

/** "$0.0074", "$12.50". */
export function formatUsd(usd: number): string {
  return `$${formatDecimal(usd, usd < 0.1 ? 4 : 2)}`;
}

/** A limit's colour: like a budget, orange from 70 %, red from 90 %. */
export function limitTone(usedPercent: number): BudgetTone {
  return usedPercent >= 90 ? "over" : usedPercent >= 70 ? "late" : "ok";
}
