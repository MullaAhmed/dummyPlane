/*
 * Cases ported from upstream v0.1.16, packages/client-runtime/src/state/customSnooze.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { customSnooze } from "../manage/snooze";

const now = new Date(2026, 8, 14, 14, 30);
const onDate = (date: string, time: string, from = now) => customSnooze({ mode: "date", date, time }, from);

afterEach(() => void vi.unstubAllEnvs());

describe("a snooze of one's own", () => {
  it("takes a date and time ahead, and refuses one that is not or does not exist", () => {
    expect(onDate("2026-09-14", "14:31")).toBe(new Date(2026, 8, 14, 14, 31).toISOString());
    expect(onDate("2026-09-14", "14:30")).toBeNull();
    expect(onDate("2027-02-31", "10:00")).toBeNull();
    expect(onDate("", "")).toBeNull();
  });

  it("counts a length of time from the moment it is confirmed", () => {
    const confirmed = new Date(now.getTime() + 5 * 60_000);
    expect(customSnooze({ mode: "duration", amount: "1.5", unit: "hours" }, confirmed)).toBe(new Date(confirmed.getTime() + 90 * 60_000).toISOString());
  });

  it("refuses a length that is empty, zero, negative or no number", () => {
    for (const amount of ["", "0", "-2", "soon"]) {
      expect(customSnooze({ mode: "duration", amount, unit: "hours" }, now), amount).toBeNull();
    }
  });

  it("refuses a time that does not exist the night the clocks go forward", () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    const from = new Date("2027-03-01T00:00:00Z");
    expect(onDate("2027-03-14", "02:30", from)).toBeNull();
    expect(onDate("2027-03-14", "03:30", from)).not.toBeNull();
  });

  it("counts a day as 24 hours across that night", () => {
    vi.stubEnv("TZ", "America/Los_Angeles");
    const noon = new Date(2027, 2, 13, 12);
    expect(customSnooze({ mode: "duration", amount: "1", unit: "days" }, noon)).toBe(new Date(2027, 2, 14, 13).toISOString());
  });
});
