import { messages } from "@/i18n";
import { formatDuration } from "@/lib/format";
import type { ListChat } from "@/engine/manage/chat";
import type { SnoozeChoice } from "@/engine/manage/snooze";
import { wakeIn } from "@/engine/manage/snooze";
import { isSnoozed } from "@/engine/manage/status";
import type { DotState } from "@/nodes/terminal/StatusDot";
import type { ListedRow } from "./listView";
import { chatListMessages } from "./messages";

const DOTS: Record<ListedRow["status"], DotState> = { approval: "waiting", question: "waiting", working: "working", waiting: "working", failed: "error", ready: "idle" };

export const dotOf = (status: ListedRow["status"]): DotState => DOTS[status];

/** The word for what a chat does or asks. */
export function stateWord({ chat, status }: Pick<ListedRow, "chat" | "status">, now: string): string {
  const t = messages(chatListMessages).state;
  if (status === "approval") return chat.request?.kind === "command" ? t.command : chat.request?.kind === "file-change" ? t.fileChange : t.approval;
  if (status === "question") return chat.request ? t.question : t.elsewhere;
  if (status === "working" || status === "waiting") return t.working;
  if (chat.archivedAt) return t.archived;
  if (isSnoozed(chat, now)) return t.snoozed;
  if (chat.settled) return t.settled;
  return status === "failed" ? t.failed : t.ready;
}

/** A row's time: how long it has stood so, or when a snoozed one wakes. */
export function rowTime({ chat, at }: Pick<ListedRow, "chat" | "at">, now: string): string {
  if (at === null) return "";
  if (isSnoozed(chat, now)) {
    const t = messages(chatListMessages).wakes;
    const { unit, count } = wakeIn(at, now);
    return unit === "never" ? t.never : unit === "now" ? t.now : t.in(count, unit);
  }
  const ms = Date.parse(now) - Date.parse(at);
  if (Number.isNaN(ms)) return "";
  const days = Math.floor(ms / 86_400_000);
  return days > 0 ? `${days} d` : ms >= 3_600_000 ? `${Math.floor(ms / 3_600_000)} h` : formatDuration(ms);
}

export const titleOf = (chat: ListChat) => chat.title || messages(chatListMessages).untitled;

const clock = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit" });
const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "long" });

/** One choice of the snooze menu: its name, and the hour it comes back. */
export function snoozeWords({ until, setting, daysAhead }: SnoozeChoice): { name: string; time: string } {
  const t = messages(chatListMessages).snooze;
  if (setting === null) return { name: t.indefinite, time: "" };
  const wake = new Date(until);
  const name = setting.kind === "after" ? t.after(setting.minutes) : setting.day === "today" ? t.today : setting.day === "tomorrow" || daysAhead === 1 ? t.tomorrow : t.day(weekday.format(wake));
  return { name, time: clock.format(wake) };
}
