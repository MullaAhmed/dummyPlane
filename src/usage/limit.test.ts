import { beforeEach, describe, expect, it } from "vitest";
import { LIMIT_HITS, LIMIT_SCREEN, LIMIT_SCREEN_NARROW, SPEND_LIMIT } from "./limit.fixture";
import { forgetLimits, holdLimit, limitHold, limitHeld, readLimitScreen, resetInstant } from "./limit";

const row = (text: string) => `  ⎿  ${text}`;
const at = (iso: string) => Date.parse(iso);

beforeEach(forgetLimits);

describe("the reset time on the screen", () => {
  it.each(LIMIT_HITS)("is the reset Claude Code gave for $text", ({ text, at: when, resetsAt }) => {
    const found = readLimitScreen(row(text), at(when));
    expect(found?.until).toBe(resetsAt * 1000);
  });

  it("is read once, at the hit: read again after the reset, a 5-hour limit's time stays past, a weekly one's rolls to next day", () => {
    const five = LIMIT_HITS[4];
    const first = readLimitScreen(row(five.text), at(five.at))!.until!;
    // The screen still says it long after: a 5-hour window cannot be a day off, so it is the one that passed.
    expect(readLimitScreen(row(five.text), first + 120_000)!.until).toBe(first);
    // A weekly one cannot tell (a time of day within a day): why the hold keeps its first reading.
    const week = LIMIT_HITS[5];
    const weekFirst = readLimitScreen(row(week.text), at(week.at))!.until!;
    expect(readLimitScreen(row(week.text), weekFirst + 120_000)!.until).toBe(weekFirst + 24 * 3_600_000);
  });

  it("is the past for a 5-hour limit whose time of day is more than 5 h from the hit: the screen of an older hit", () => {
    // Hit "now" 10:00 IST, the screen says 10:20am: that was this morning's... 20 min away is a hit of now.
    const now = at("2026-11-19T04:30:00Z");
    expect(readLimitScreen(row("You've hit your 5-hour limit · resets 10:20am (Asia/Kolkata)"), now)!.until).toBe(at("2026-11-19T04:50:00Z"));
    // 5 h 50 min ahead of the hit by the clock: not a 5-hour window's, so the hit was yesterday's.
    const later = at("2026-11-19T10:40:00Z");
    expect(readLimitScreen(row("You've hit your 5-hour limit · resets 10:20am (Asia/Kolkata)"), later)!.until).toBeLessThan(later);
  });

  it("reads 12am, 12pm, a bare hour and a date past a day", () => {
    const since = at("2026-11-12T04:27:51Z");
    const until = (reset: string) => readLimitScreen(row(`You've hit your weekly limit · resets ${reset}`), since)!.until;
    expect(until("12:00am (Asia/Kolkata)")).toBe(at("2026-11-12T18:30:00Z"));
    expect(until("12pm (Asia/Kolkata)")).toBe(at("2026-11-12T06:30:00Z"));
    expect(until("3pm (UTC)")).toBe(at("2026-11-12T15:00:00Z"));
    // A reset more than a day away is assumed to carry its date (none was seen: the only weekly screen was 7 h away).
    expect(until("Nov 20, 2pm (Asia/Kolkata)")).toBe(at("2026-11-20T08:30:00Z"));
    expect(until("Nov 20 at 2:30pm (UTC)")).toBe(at("2026-11-20T14:30:00Z"));
    expect(until("Jan 3, 9am (UTC)")).toBe(at("2027-01-03T09:00:00Z"));
  });

  it("follows the zone's own offset, daylight time included", () => {
    expect(readLimitScreen(row("You've hit your 5-hour limit · resets 3pm (America/New_York)"), at("2026-07-01T14:00:00Z"))!.until).toBe(at("2026-07-01T19:00:00Z"));
    expect(readLimitScreen(row("You've hit your 5-hour limit · resets 3pm (America/New_York)"), at("2026-12-01T16:00:00Z"))!.until).toBe(at("2026-12-01T20:00:00Z"));
  });

  it("is null when it cannot be read: no reset on the screen, an hour out of range", () => {
    expect(readLimitScreen(row(SPEND_LIMIT), 0)).toMatchObject({ name: "monthly spend", resets: null, until: null });
    expect(resetInstant("resets 13pm (UTC)".match(/(?:)()()()(\d+)()(pm)\s\((UTC)\)/)!, 0, "")).toBeNull();
  });
});

describe("the limit on a screen", () => {
  it("is read from the whole block of a terminal that hit it, its own continuing line and prompt box below", () => {
    const found = readLimitScreen(LIMIT_SCREEN, at("2026-11-19T02:14:05Z"));
    expect(found).toEqual({ name: "5-hour", resets: "10:20am (Asia/Kolkata)", until: 1795063800_000, line: "You've hit your 5-hour limit · resets 10:20am (Asia/Kolkata)" });
    expect(readLimitScreen(LIMIT_SCREEN_NARROW, at("2026-11-19T02:14:05Z"))).toMatchObject({ name: "5-hour", until: 1795063800_000 });
  });

  it("is read across the rows a narrow terminal wraps it on", () => {
    const wrapped = ["  ⎿  You've hit your 5-hour limit · resets", "     10:20am (Asia/Kolkata)", "     /usage-credits to finish what you're working on."].join("\n");
    expect(readLimitScreen(wrapped, at("2026-11-19T02:14:05Z"))?.until).toBe(1795063800_000);
    const split = ["  ⎿  You've hit your 5-hour", "     limit · resets 10:20am (Asia/Kolkata)"].join("\n");
    expect(readLimitScreen(split, at("2026-11-19T02:14:05Z"))).toMatchObject({ name: "5-hour", until: 1795063800_000 });
  });

  it("is not a line an agent quoted, nor a tool printed and the agent went on from", () => {
    const quoted = ["● The screen said:", "  You've hit your 5-hour limit · resets 10:20am (Asia/Kolkata)", "", "────", "❯ "].join("\n");
    expect(readLimitScreen(quoted, 0)).toBeNull();
    const printed = [row("You've hit your 5-hour limit · resets 10:20am (Asia/Kolkata)"), "", "● That is what the transcript says: Claude hit its limit at 10:00.", "", "❯ "].join("\n");
    expect(readLimitScreen(printed, 0)).toBeNull();
    // A tool call after it is the agent on its way too.
    expect(readLimitScreen([row("You've hit your 5-hour limit · resets 10:20am (Asia/Kolkata)"), "● Bash(git status)"].join("\n"), 0)).toBeNull();
    expect(readLimitScreen("● Done.\n\n❯ ", 0)).toBeNull();
  });
});

describe("what holds", () => {
  it("is the latest reset of the agents at their limit; one with no time on its screen holds nothing", () => {
    expect(limitHeld()).toBe(false);
    const entry = { name: "5-hour", resets: "10:20am (Asia/Kolkata)", line: "l", since: 0 };
    holdLimit("a", { ...entry, until: null });
    expect(limitHeld()).toBe(false);
    holdLimit("b", { ...entry, until: 5000 });
    holdLimit("c", { ...entry, until: 9000, resets: "later" });
    expect(limitHold()).toEqual({ until: 9000, resets: "later" });
  });
});
