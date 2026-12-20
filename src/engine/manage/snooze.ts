import type { ListChat } from "./chat";

type Weekday = "sunday" | "monday" | "tuesday" | "wednesday" | "thursday" | "friday" | "saturday";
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

/** Soonest first, one per wake minute, forever last. */
export function snoozeChoices(_now: Date, _settings?: readonly SnoozeSetting[]): SnoozeChoice[] {
  throw new Error("snoozeChoices is not written yet");
}

export function customSnooze(_input: CustomSnooze, _now: Date): string | null {
  throw new Error("customSnooze is not written yet");
}

export function wakeIn(_until: string, _now: string): { unit: "never" | "now" | "minute" | "hour" | "day"; count: number } {
  throw new Error("wakeIn is not written yet");
}

/** How long before the list must be looked at again, a minute at most: the PC may sleep or its clock move. */
export function wakeDelay(_chats: readonly ListChat[], _now: string): number | null {
  throw new Error("wakeDelay is not written yet");
}

/** The wake time of a row picked from the menu shown: a length of time starts now; null once a set time has passed. */
export function pickSnooze(_shown: readonly SnoozeChoice[], _id: string, _now: Date): string | null {
  throw new Error("pickSnooze is not written yet");
}
