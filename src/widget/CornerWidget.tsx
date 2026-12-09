import type { ReactNode } from "react";
import { ChevronDown, ChevronUp, CircleCheck, CircleQuestionMark, Info, MessageSquareText, OctagonX, TriangleAlert, X, type LucideIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMessages } from "@/i18n";
import { formatAgo } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { ToastKind } from "@/notifications/capture";
import { StatusDot } from "@/nodes/terminal/StatusDot";
import { widgetMessages } from "./messages";
import type { WidgetAgentRow, WidgetNoticeRow, WidgetSnapshot, WidgetTarget } from "./snapshot";

/**
 * Each tone's icon in its status colour: the notification panel's own (`TOAST_TONES` of the toasts, kept in step by
 * CornerWidget.test.tsx). Written here so the widget's small bundle does not load the toaster to read five classes.
 */
export const WIDGET_TONES: Record<ToastKind, { Icon: LucideIcon; tone: string }> = {
  success: { Icon: CircleCheck, tone: "text-dp-ok" },
  error: { Icon: OctagonX, tone: "text-dp-danger" },
  warning: { Icon: TriangleAlert, tone: "text-dp-wait" },
  info: { Icon: Info, tone: "text-dp-accent-ink" },
  plain: { Icon: MessageSquareText, tone: "text-dp-text-2" },
};

/** The widget's width while it shows its list; collapsed, it is as wide as its line. */
export const WIDGET_WIDTH = 340;

/**
 * What marks an unread row, in a 16 px box like the waiting rows' dot (their text starts on one column): the
 * notification panel's own marks. A question the question mark, an agent that is Ready its resting ring (a check says
 * Done), the others their tone's icon.
 */
function NoticeMark({ row }: { row: WidgetNoticeRow }) {
  if (row.type === "question") return <CircleQuestionMark aria-hidden data-mark="question" className="mt-0.5 size-4 shrink-0 text-dp-wait" />;
  if (row.type === "finished" && row.tone === "plain") {
    return (
      <span data-mark="ready" className="mt-0.5 flex size-4 shrink-0 items-center justify-center">
        <StatusDot state="idle" />
      </span>
    );
  }
  const { Icon, tone } = WIDGET_TONES[row.tone];
  return <Icon aria-hidden data-mark={row.tone} className={cn("mt-0.5 size-4 shrink-0", tone)} />;
}

const ROW = "h-auto min-h-8 w-full items-start justify-start gap-2.5 rounded-md px-2 py-1.5 text-left font-normal whitespace-normal";

function Group({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section aria-label={label} className="flex flex-col gap-0.5 pt-1">
      <h2 className="dp-label px-2 pb-0.5">{label}</h2>
      <ul className="flex flex-col gap-0.5">{children}</ul>
    </section>
  );
}

function AgentRow({ row, now, onGo }: { row: WidgetAgentRow; now: number; onGo: (target: WidgetTarget) => void }) {
  return (
    <li>
      <Button type="button" variant="ghost" data-row="agent" onClick={() => onGo({ kind: "agent", nodeId: row.nodeId })} className={ROW}>
        {/* The signature waiting dot, the one every place an agent waits shows. */}
        <span className="mt-0.5 flex size-4 shrink-0 items-center justify-center">
          <StatusDot state="waiting" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate text-(length:--text-ui) font-medium text-dp-text">{row.title}</span>
            <time dateTime={new Date(row.since).toISOString()} className="shrink-0 font-mono text-xs tabular-nums text-dp-text-2">
              {formatAgo(row.since, now)}
            </time>
          </span>
          {/* The agent's own words: untrusted plain text, two lines at most. */}
          {row.detail && <span className="mt-0.5 line-clamp-2 block text-(length:--text-ui) leading-5 break-words text-dp-text-2">{row.detail}</span>}
          <span className="mt-0.5 block truncate text-xs text-dp-text-3">{row.where}</span>
        </span>
      </Button>
    </li>
  );
}

function NoticeRow({ row, now, onGo }: { row: WidgetNoticeRow; now: number; onGo: (target: WidgetTarget) => void }) {
  return (
    <li>
      <Button type="button" variant="ghost" data-row="notice" data-type={row.type} onClick={() => onGo({ kind: "notice", id: row.id })} className={ROW}>
        <NoticeMark row={row} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span className="min-w-0 flex-1 truncate text-(length:--text-ui) font-medium text-dp-text">{row.title}</span>
            <time dateTime={new Date(row.at).toISOString()} className="shrink-0 font-mono text-xs tabular-nums text-dp-text-2">
              {formatAgo(row.at, now)}
            </time>
          </span>
          {row.detail && <span className="mt-0.5 line-clamp-2 block text-(length:--text-ui) leading-5 break-words text-dp-text-2">{row.detail}</span>}
          <span className="mt-0.5 block truncate text-xs text-dp-text-3">
            {row.label && <span className="text-dp-text-2">{`${row.label} · `}</span>}
            {row.where}
          </span>
        </span>
      </Button>
    </li>
  );
}

export interface CornerWidgetProps {
  /** Null until the main window has handed the first one. */
  snapshot: WidgetSnapshot | null;
  now: number;
  collapsed: boolean;
  onCollapsedChange: (collapsed: boolean) => void;
  /** A row (its target) or "Open dummyPlane" (none). */
  onGo: (target?: WidgetTarget) => void;
  onDismiss: () => void;
}

/**
 * The corner widget, while dummyPlane is minimized: who waits for you and what is unread, a click on one brings
 * dummyPlane back on it. Collapsed, one line counts them. No assistant, no chat: only the news and the way back.
 */
export function CornerWidget({ snapshot, now, collapsed, onCollapsedChange, onGo, onDismiss }: CornerWidgetProps) {
  const t = useMessages(widgetMessages);
  const waitingTotal = snapshot?.waitingTotal ?? 0;
  const unreadTotal = snapshot?.unreadTotal ?? 0;
  const count = waitingTotal + unreadTotal;

  if (collapsed) {
    return (
      <section aria-label={t.label} data-corner-widget="collapsed" className="flex h-9 w-max items-center gap-1 bg-dp-surface pr-1 pl-1 text-dp-text">
        <Button type="button" variant="ghost" size="sm" data-expand onClick={() => onCollapsedChange(false)} aria-label={`${t.expand}: ${t.summary(waitingTotal, unreadTotal)}`} className="gap-2 font-normal">
          {waitingTotal > 0 ? <StatusDot state="waiting" /> : <img src="/favicon.svg" alt="" className="size-4 rounded-sm" />}
          <span className="text-(length:--text-ui)">{t.summary(waitingTotal, unreadTotal)}</span>
          <ChevronUp aria-hidden className="text-dp-text-2" />
        </Button>
        <Button type="button" variant="ghost" size="icon-sm" aria-label={t.close} onClick={onDismiss} className="text-dp-text-2 hover:text-dp-text">
          <X />
        </Button>
      </section>
    );
  }

  const waiting = snapshot?.waiting ?? [];
  const unread = snapshot?.unread ?? [];
  const more = waitingTotal - waiting.length + (unreadTotal - unread.length);

  return (
    <section aria-label={t.label} data-corner-widget="open" style={{ width: WIDGET_WIDTH }} className="flex flex-col bg-dp-surface text-dp-text">
      <header className="flex h-10 shrink-0 items-center gap-2 border-b border-dp-line pr-1 pl-3">
        <img src="/favicon.svg" alt="" className="size-4 rounded-sm" />
        <h1 className="text-sm font-medium">dummyPlane</h1>
        {count > 0 && (
          <span data-count className="font-mono text-xs tabular-nums text-dp-text-2">
            {count}
          </span>
        )}
        <div className="ml-auto flex items-center">
          <Button type="button" variant="ghost" size="icon-sm" aria-label={t.collapse} onClick={() => onCollapsedChange(true)} className="text-dp-text-2 hover:text-dp-text">
            <ChevronDown />
          </Button>
          <Button type="button" variant="ghost" size="icon-sm" aria-label={t.close} onClick={onDismiss} className="text-dp-text-2 hover:text-dp-text">
            <X />
          </Button>
        </div>
      </header>
      {/* A corner, not a page: past about five rows the list scrolls. */}
      <div className="max-h-[340px] overflow-y-auto px-1 pb-1">
        {snapshot === null ? (
          <p className="px-2 py-3 text-xs text-dp-text-2">{t.loading}</p>
        ) : waiting.length === 0 && unread.length === 0 ? (
          <p data-quiet className="px-2 py-3 text-xs text-dp-text-2">
            {t.quiet}
          </p>
        ) : (
          <>
            {waiting.length > 0 && (
              <Group label={t.waiting}>
                {waiting.map((row) => (
                  <AgentRow key={row.nodeId} row={row} now={now} onGo={onGo} />
                ))}
              </Group>
            )}
            {unread.length > 0 && (
              <Group label={t.unread}>
                {unread.map((row) => (
                  <NoticeRow key={row.id} row={row} now={now} onGo={onGo} />
                ))}
              </Group>
            )}
          </>
        )}
      </div>
      <footer className="flex shrink-0 items-center justify-between gap-2 border-t border-dp-line p-1">
        <Button type="button" variant="ghost" size="sm" data-open onClick={() => onGo()}>
          {t.open}
        </Button>
        {more > 0 && <span className="pr-2 font-mono text-xs text-dp-text-2">{t.more(more)}</span>}
      </footer>
    </section>
  );
}
