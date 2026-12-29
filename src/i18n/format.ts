/** "67.8" */
export function formatDecimal(value: number, digits: number): string {
  return value.toFixed(digits);
}

/** A shortcut as the interface shows it: "Ctrl+Shift+P". */
export function keyLabel(keys: string): string {
  return keys;
}

/** Settings > General > "Time format" (`@/settings/chatSettings` says it): the system's own clock, or 12 or 24 hours. */
let hours: "locale" | "12-hour" | "24-hour" = "locale";
export function setHourFormat(format: typeof hours) {
  hours = format;
}

/** A time of day, as the person's clock writes it. */
export function timeOfDay(date: Date): string {
  const forced: Intl.DateTimeFormatOptions = hours === "24-hour" ? { hour: "2-digit", hourCycle: "h23" } : hours === "12-hour" ? { hour: "numeric", hour12: true } : { hour: "numeric" };
  return date.toLocaleTimeString([], { minute: "2-digit", ...forced });
}

/** "03:50" today, "Mon 08:00" another day within a week, "9 Nov 08:00" beyond, on the person's clock (`timeOfDay`). */
export function formatClock(ms: number, now: number): string {
  const locale = "en-GB";
  const date = new Date(ms);
  const time = timeOfDay(date);
  if (date.toDateString() === new Date(now).toDateString()) return time;
  // Past six days the weekday would be taken for the coming one: the date says which.
  const far = Math.abs(ms - now) > 6 * 24 * 3_600_000;
  return `${date.toLocaleDateString(locale, far ? { day: "numeric", month: "short" } : { weekday: "short" })} ${time}`;
}
