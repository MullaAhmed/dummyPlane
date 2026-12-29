/*
 * Code from upstream v0.1.16, packages/client-runtime/src/state/threadSettled.ts (snooze), cut down for dummyPlane.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import type { ListChat } from "./chat";

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"] as const;
type Weekday = (typeof WEEKDAYS)[number];
export type SnoozeSetting = { kind: "after"; minutes: number } | { kind: "at"; day: "today" | "tomorrow" | Weekday; time: string };

/** One row of the snooze menu; the words for it are the screen's. */
export interface SnoozeChoice {
  id: string;
  until: string;
  /** Null: until woken by hand. */
  setting: SnoozeSetting | null;
  daysAhead: number;
}

export type CustomSnooze = { mode: "date"; date: string; time: string } | { mode: "duration"; amount: string; unit: "minutes" | "hours" | "days" };

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
/** A wake so far off that it never comes. */
const FOREVER = "9999-12-31T23:59:59.000Z";

export const SNOOZE_SETTINGS: readonly SnoozeSetting[] = [
  { kind: "after", minutes: 60 },
  { kind: "after", minutes: 180 },
  { kind: "at", day: "today", time: "18:00" },
  { kind: "at", day: "tomorrow", time: "09:00" },
  { kind: "at", day: "monday", time: "09:00" },
];

/** Whole days of the calendar between two moments, whatever the clocks did between. */
const daysBetween = (from: Date, to: Date) =>
  Math.round((Date.UTC(to.getFullYear(), to.getMonth(), to.getDate()) - Date.UTC(from.getFullYear(), from.getMonth(), from.getDate())) / DAY);

function choiceOf(setting: SnoozeSetting, now: Date): SnoozeChoice | null {
  let wake: Date;
  if (setting.kind === "after") wake = new Date(now.getTime() + setting.minutes * MINUTE);
  else {
    const days = setting.day === "today" ? 0 : setting.day === "tomorrow" ? 1 : (WEEKDAYS.indexOf(setting.day) - now.getDay() + 7) % 7 || 7;
    wake = new Date(now);
    // By the calendar, not by 24 hours: the day the clocks move has 23 or 25.
    wake.setDate(wake.getDate() + days);
    const [hours, minutes] = setting.time.split(":").map(Number);
    wake.setHours(hours, minutes, 0, 0);
    if (wake.getTime() <= now.getTime()) return null;
  }
  const id = setting.kind === "after" ? `after:${setting.minutes}` : `at:${setting.day}:${setting.time}`;
  return { id, until: wake.toISOString(), setting, daysAhead: daysBetween(now, wake) };
}

/** Soonest first, one per wake minute, forever last. */
export function snoozeChoices(now: Date, settings: readonly SnoozeSetting[] = SNOOZE_SETTINGS): SnoozeChoice[] {
  const minute = (choice: SnoozeChoice) => Math.floor(Date.parse(choice.until) / MINUTE);
  const sorted = settings.flatMap((setting) => choiceOf(setting, now) ?? []).sort((a, b) => minute(a) - minute(b));
  const unique = sorted.filter((choice, at) => at === 0 || minute(choice) !== minute(sorted[at - 1]));
  return [...unique, { id: "indefinite", until: FOREVER, setting: null, daysAhead: 0 }];
}

/** The wake time of a row picked from the menu shown: a length of time starts now; null once a set time has passed. */
export function pickSnooze(shown: readonly SnoozeChoice[], id: string, now: Date): string | null {
  const choice = shown.find((one) => one.id === id);
  if (!choice) return null;
  if (choice.setting?.kind === "after") return new Date(now.getTime() + choice.setting.minutes * MINUTE).toISOString();
  return Date.parse(choice.until) > now.getTime() ? choice.until : null;
}

const two = (value: number) => String(value).padStart(2, "0");

export function customSnooze(input: CustomSnooze, now: Date): string | null {
  let wake: Date;
  if (input.mode === "duration") {
    const amount = Number(input.amount);
    if (!(amount > 0)) return null;
    wake = new Date(now.getTime() + amount * { minutes: MINUTE, hours: 60 * MINUTE, days: DAY }[input.unit]);
  } else {
    wake = new Date(`${input.date}T${input.time}:00`);
    if (Number.isNaN(wake.getTime())) return null;
    // A day that rolls over, or an hour the clocks skip, is not the one asked for.
    if (`${wake.getFullYear()}-${two(wake.getMonth() + 1)}-${two(wake.getDate())}` !== input.date) return null;
    if (`${two(wake.getHours())}:${two(wake.getMinutes())}` !== input.time) return null;
  }
  return wake.getTime() > now.getTime() ? wake.toISOString() : null;
}

export function wakeIn(until: string, now: string): { unit: "never" | "now" | "minute" | "hour" | "day"; count: number } {
  const wake = Date.parse(until);
  const from = Date.parse(now);
  if (wake >= Date.parse(FOREVER)) return { unit: "never", count: 0 };
  if (!(wake > from)) return { unit: "now", count: 0 };
  const minutes = Math.max(1, Math.floor(wake / MINUTE) - Math.floor(from / MINUTE));
  if (minutes < 60) return { unit: "minute", count: minutes };
  if (minutes < 24 * 60) return { unit: "hour", count: Math.ceil(minutes / 60) };
  return { unit: "day", count: Math.ceil(minutes / (24 * 60)) };
}

/** How long before the list must be looked at again, a minute at most: the PC may sleep or its clock move. */
export function wakeDelay(chats: readonly ListChat[], now: string): number | null {
  const from = Date.parse(now);
  let next = Number.POSITIVE_INFINITY;
  for (const { snoozedUntil } of chats) {
    const wake = snoozedUntil === null ? Number.NaN : Date.parse(snoozedUntil);
    if (wake > from && wake < Date.parse(FOREVER)) next = Math.min(next, wake - from);
  }
  return next === Number.POSITIVE_INFINITY ? null : Math.min(next, MINUTE);
}
