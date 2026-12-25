import { messages } from "@/i18n";
import { formatAgo } from "@/lib/format";
import type { ClosedCanvas } from "@/store/closedCanvases";
import { shellMessages } from "./messages";

const DAY = 24 * 3_600_000;

/** When a canvas was closed, as its line says it: "just now", "2 h ago", "yesterday", "Dec 18". */
export function closedWhen(at: number, now = Date.now()): string {
  const day = (ms: number) => new Date(ms).toDateString();
  if (now - at < 3_600_000 || day(at) === day(now)) return formatAgo(at, now);
  if (day(at) === day(now - DAY)) return messages(shellMessages).closed.yesterday;
  const otherYear = new Date(at).getFullYear() !== new Date(now).getFullYear();
  return new Date(at).toLocaleDateString("en-US", { month: "short", day: "numeric", ...(otherYear ? { year: "numeric" } : {}) });
}

/** "Closed yesterday · 3 agents, 2 boards" */
export function closedLine(canvas: ClosedCanvas): string {
  const t = messages(shellMessages).closed;
  return `${t.when(closedWhen(canvas.closedAt))} · ${t.holds(canvas.agents.length, canvas.consoles, canvas.boards.length, canvas.notes)}`;
}
