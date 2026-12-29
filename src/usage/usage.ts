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
  /** When it was read, in epoch milliseconds: 0 for a reading that may be an old one, absent where nobody says. */
  at?: number;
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

const sameLimit = (a: Limit | undefined, b: Limit | undefined) => !!a && !!b && a.usedPercent === b.usedPercent && a.resetsAt === b.resetsAt;

/** One window of a terminal's reading over its account's (`layLimits`), dated by when it says something new. */
function lay(known: Limit | undefined, read: Limit | undefined, last: Limit | undefined, at: number, fresh: boolean): Limit | undefined {
  if (!read) return known;
  if (!last) return later(known, { ...read, at: fresh ? at : 0 });
  return sameLimit(read, last) ? known : { ...read, at };
}

/**
 * A terminal's reading laid over its account's limits, window by window, against `last`, what that terminal reported
 * before (null for its first report). A Claude process keeps its last answer's limits until its next answer: a window it
 * repeats says nothing new (an idle session's status line, or one drawn after a `/login` that still holds the previous
 * account's limits), and a window missing from a reading stays as it was. A window that changed comes from an answer
 * just given: the account's latest, even lower or resetting earlier, so a reading filed under the wrong account (an
 * answer the old login gave, landing after a `/login`) lasts until the next answer. A first report may be an old one
 * (the app reloaded while Claude ran): it only takes the meter on (`later`). Readings of one account only: another
 * account's windows reset at other times (`usageStore` keeps each account's). `fresh`: a first report is no old one,
 * dummyPlane having started this Claude itself in this run, and Claude gives no limits before its first answer.
 */
export function layLimits(known: Limits | null, read: Limits, last: Limits | null, fresh = false): Limits {
  const merged: Limits = { models: [], at: Math.max(known?.at ?? 0, read.at) };
  const fiveHour = lay(known?.fiveHour, read.fiveHour, last?.fiveHour, read.at, fresh);
  const sevenDay = lay(known?.sevenDay, read.sevenDay, last?.sevenDay, read.at, fresh);
  if (fiveHour) merged.fiveHour = fiveHour;
  if (sevenDay) merged.sevenDay = sevenDay;
  const keys = [...new Set([...(known?.models ?? []), ...read.models].map((m) => m.key))];
  for (const key of keys) {
    const a = known?.models.find((m) => m.key === key);
    const b = read.models.find((m) => m.key === key);
    const limit = lay(a?.limit, b?.limit, last?.models.find((m) => m.key === key)?.limit, read.at, fresh);
    if (limit) merged.models.push({ key, label: (b ?? a)!.label, limit });
  }
  return merged;
}

/** A window past its reset starts again from zero, until the next answer says more. */
export function currentLimit(limit: Limit, now: number): Limit {
  return limit.resetsAt !== null && limit.resetsAt <= now ? { usedPercent: 0, resetsAt: null } : limit;
}

/** The Claude account a terminal reported from last ("" when unknown), and when. */
export interface NodeAccount {
  account: string;
  at: number;
  /** When it first reported from this account after another one: a `/login`. 0, or absent, when it never changed. */
  since?: number;
}

/**
 * The account a Claude folder is logged in to: the one its terminals (`nodes`) reported from last. A `/login` changes it
 * at the next status line of its terminal. Null before any.
 */
export function lastAccount(nodes: Iterable<NodeAccount>): NodeAccount | null {
  let latest: NodeAccount | null = null;
  for (const n of nodes) if (!latest || n.at >= latest.at) latest = n;
  return latest;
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

/** "67.8 k", "1.2 M", "2.0 B" tokens. */
export function formatTokens(count: number): string {
  if (count >= 999_950_000) return `${formatDecimal(count / 1_000_000_000, 1)} B`;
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
