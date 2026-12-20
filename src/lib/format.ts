import { defineMessages } from "@/i18n";

const AGO = defineMessages({
  now: "just now",
  ago: (count: number, unit: "min" | "h" | "d") => `${count} ${unit} ago`,
});

/** "just now", "5 min ago", "2 h ago", "3 d ago". */
export function formatAgo(timestampMs: number, nowMs = Date.now()): string {
  const t = AGO;
  const seconds = Math.max(0, Math.round((nowMs - timestampMs) / 1000));
  if (seconds < 60) return t.now;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return t.ago(minutes, "min");
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return t.ago(hours, "h");
  return t.ago(Math.floor(hours / 24), "d");
}

/** What went wrong, as a toast says it: an error's message, without the "Error:" or "AppError:" that String() puts first. */
export const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** "1 agent active", "3 agents active": singular for 1 only. */
export function plural(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`;
}

/** "8 MB", "640 MB", "1.9 GB": an amount of memory, in as many digits as a glance needs. 1 GB is 1024 MB, as Windows counts. */
export function formatMemory(bytes: number): string {
  const mb = bytes / 1024 ** 2;
  if (mb < 99.5) return `${Math.max(1, Math.round(mb))} MB`;
  const tens = Math.round(mb / 10) * 10;
  return tens < 1000 ? `${tens} MB` : `${(mb / 1024).toFixed(1)} GB`;
}

/** "45 s", "12 min", "1 h 05": how long an agent has been in its state. */
export function formatDuration(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} min`;
  return `${Math.floor(minutes / 60)} h ${String(minutes % 60).padStart(2, "0")}`;
}
