import { createStore } from "zustand";

/**
 * Claude's usage limit as its terminal shows it, and what dummyPlane holds while it lasts.
 *
 * The screen of an agent that ran out of usage says (taken from the sessions of 11 Nov to 4 Dec, `quotaLimits` beside each):
 *
 *   ⎿  You've hit your 5-hour limit · resets 10:20am (Asia/Kolkata)
 *      /usage-credits to finish what you're working on.
 *
 *   ● Usage limit reached · continuing automatically at 10:20am · esc to cancel
 *
 * The reset is a wall-clock time in a named zone, with no date: "12:10am", "3pm", "2:30am" (a weekly limit 7 h away too).
 * A reset more than a day away is assumed to carry its date ("Nov 20, 2pm": no such screen is in the sessions, the
 * weekly one above was 7 h away); one that matches neither form gives no time (`./stalls` then asks the status line).
 * The hit ends the turn (Claude's `StopFailure` hook), so the agent is idle at once. The monthly spend limit has none.
 * The limit is the account's, not one agent's: while any agent shows it, no mission starts a new one.
 */

/** A Claude's limit line, as the screen shows it: Claude Code's error row, never a line an agent quoted. */
const MARK = /^\s*⎿\s+You['’]ve hit your /;
/** A row that begins an assistant's answer or tool call (column 0: the footer's "● high" is indented). The limit's own are not. */
const ANSWER = /^[●⏺]/;
const OWN = /^[●⏺]\s+(?:Usage limit|Automatic continue|Continuing)/i;
const HIT = /You['’]ve hit your (?:(.{1,40}?) )?limit\b/;
const RESETS = /resets (?:(?:(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* (\d{1,2})(?:, (\d{4}))?,?(?: at)? )?(\d{1,2})(?::(\d{2}))? ?([ap]m)(?: \(([^)]{1,60})\))?)/i;
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** The screen rounds the reset to the minute: a reset a minute before the hit still is the one just hit. */
const SLACK = MINUTE;
/** A 5-hour (session) limit resets within 5 h of the hit: a time further off on the screen was the reset of an older hit. */
const FIVE_HOUR_REACH = 5 * HOUR + 20 * MINUTE;

export interface LimitScreen {
  /** The limit's name as the screen words it: "5-hour", "weekly", "monthly spend"; "" when it names none. */
  name: string;
  /** The reset as the screen writes it, zone included: "10:20am (Asia/Kolkata)"; null when it gives none. */
  resets: string | null;
  /** That reset as an instant (epoch ms), the first after the hit; null when none is given or it cannot be read. */
  until: number | null;
  /** The limit's own line, whitespace collapsed: one limit hit, whoever reads it again (a screen shows it long after the reset). */
  line: string;
}

interface Wall {
  y: number;
  mo: number;
  d: number;
  h: number;
  mi: number;
  s: number;
}

/** An instant's clock in `zone` (the machine's zone when it is none, or unknown). */
function wallOf(ms: number, zone: string | undefined): Wall {
  const read = (timeZone: string | undefined) =>
    new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(ms);
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = read(zone);
  } catch {
    parts = read(undefined);
  }
  const n = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return { y: n("year"), mo: n("month"), d: n("day"), h: n("hour") % 24, mi: n("minute"), s: n("second") };
}

const asUtc = (w: Wall) => Date.UTC(w.y, w.mo - 1, w.d, w.h, w.mi, w.s);

/** The instant at which `zone`'s clock reads this date and time (a day past the month's end rolls over). */
function instantOf(y: number, mo: number, d: number, h: number, mi: number, zone: string | undefined): number {
  const naive = Date.UTC(y, mo - 1, d, h, mi);
  // Twice: the zone's offset at the instant found may differ from its offset at the naive guess (a daylight change).
  const first = naive - (asUtc(wallOf(naive, zone)) - naive);
  return naive - (asUtc(wallOf(first, zone)) - first);
}

/**
 * The instant a reset as the screen words it names, after `since` (the hit): a time alone is its next occurrence in the
 * zone, a date its year (the next one when it is long past).
 */
export function resetInstant(match: RegExpMatchArray, since: number, name: string): number | null {
  const [, month, day, year, hour, minute, meridiem, zone] = match;
  const h = (Number(hour) % 12) + (meridiem.toLowerCase() === "pm" ? 12 : 0);
  const mi = minute ? Number(minute) : 0;
  if (Number(hour) < 1 || Number(hour) > 12 || mi > 59) return null;
  const from = since - SLACK;
  const base = wallOf(from, zone);
  let at: number;
  if (month) {
    const mo = MONTHS.indexOf(month.toLowerCase()) + 1;
    at = instantOf(year ? Number(year) : base.y, mo, Number(day), h, mi, zone);
    if (!year && at < from - 31 * DAY) at = instantOf(base.y + 1, mo, Number(day), h, mi, zone);
  } else {
    at = instantOf(base.y, base.mo, base.d, h, mi, zone);
    if (at < from) at = instantOf(base.y, base.mo, base.d + 1, h, mi, zone);
    // The screen of an older hit (a session restored, an app restarted): its reset was the day before.
    if (/5-hour|session/i.test(name) && at - since > FIVE_HOUR_REACH) at -= DAY;
  }
  return Number.isFinite(at) ? at : null;
}

/**
 * The usage limit an idle agent's screen shows, or null: the last limit line of the screen (its error row, so no line an
 * agent quoted or printed) with nothing answered below it. A line wraps in a narrow terminal: it is read across rows.
 * `since` is when the agent went idle, which is when it hit the limit.
 */
export function readLimitScreen(screen: string, since: number): LimitScreen | null {
  const rows = screen.split("\n");
  let at = -1;
  for (let i = rows.length - 1; i >= 0; i--) {
    if (MARK.test(rows[i])) {
      at = i;
      break;
    }
  }
  if (at < 0) return null;
  // Claude answered, or ran a tool, after it: the agent went on past the limit.
  if (rows.slice(at + 1).some((row) => ANSWER.test(row) && !OWN.test(row))) return null;
  const text = rows.slice(at, at + 3).join(" ").replace(/\s+/g, " ").replace(/^⎿ /, "").trim();
  const hit = HIT.exec(text);
  if (!hit) return null;
  const rest = text.slice(hit.index + hit[0].length);
  const resets = RESETS.exec(rest);
  const name = hit[1] ?? "";
  const until = resets ? resetInstant(resets, since, name) : null;
  return {
    name,
    resets: resets ? resets[0].replace(/^resets /, "") : null,
    until,
    line: resets ? `${hit[0]} · ${resets[0]}` : hit[0],
  };
}

/** An agent at the limit: when it hit it, and the limit's reading on its screen. */
export interface Limited extends LimitScreen {
  since: number;
}

/** The agents at their limit, by terminal: a store, so that what shows an agent's state follows the hit and the reset. */
export const limitStore = createStore<{ limited: Readonly<Record<string, Limited>> }>()(() => ({ limited: {} }));
const limitedNow = () => limitStore.getState().limited;
/** The agents whose limit lifted while their screen still shows it: the line, and when it lifted. */
const lifted = new Map<string, { line: string; at: number }>();

/** An agent at its usage limit, or undefined. */
export const limitOf = (nodeId: string): Limited | undefined => limitedNow()[nodeId];
export const holdLimit = (nodeId: string, entry: Limited) => limitStore.setState({ limited: { ...limitedNow(), [nodeId]: entry } });
export function dropLimit(nodeId: string) {
  if (!(nodeId in limitedNow())) return;
  const { [nodeId]: _gone, ...rest } = limitedNow();
  limitStore.setState({ limited: rest });
}
export const limitedNodes = (): [string, Limited][] => Object.entries(limitedNow());

/** The limit's line of an agent whose limit lifted while its screen still shows it, and when it lifted. */
export const liftedOf = (nodeId: string) => lifted.get(nodeId);
export const markLifted = (nodeId: string, line: string, at: number) => void lifted.set(nodeId, { line, at });
export const clearLifted = (nodeId: string) => void lifted.delete(nodeId);

/**
 * The limit that holds the missions' queues: the latest reset of the agents at their limit, which gives a time. One
 * whose screen gives none cannot be waited for: it is told, and holds nothing.
 */
export function limitHold(): { until: number; resets: string } | undefined {
  let latest: Limited | undefined;
  for (const entry of Object.values(limitedNow())) if (entry.until !== null && (!latest || entry.until > (latest.until ?? 0))) latest = entry;
  return latest?.until != null ? { until: latest.until, resets: latest.resets ?? "" } : undefined;
}

/** A limit holds the missions' queues: no new agent starts until it resets. */
export const limitHeld = (): boolean => limitHold() !== undefined;

/** For tests: forget every limit. */
export function forgetLimits() {
  limitStore.setState({ limited: {} });
  lifted.clear();
}
