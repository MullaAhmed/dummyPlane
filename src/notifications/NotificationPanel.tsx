import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Bell, CircleCheck, CircleQuestionMark, Info, MessageSquareText, OctagonX, TriangleAlert, X, type LucideIcon } from "lucide-react";
import { undoChange, useChangeUndo } from "@/agents/agentChanges";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { TOAST_TONES } from "@/components/ui/sonner";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useMessages } from "@/i18n";
import { formatAgo } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useNow } from "@/lib/useNow";
import { IconButton, ToolButton } from "@/shell/buttons";
import { useProjects } from "@/store/projects";
import { StatusDot } from "@/nodes/terminal/StatusDot";
import { useWorkspaces } from "@/store/workspaces";
import type { ToastKind } from "./capture";
import { openNotification } from "./go";
import { notificationsMessages } from "./messages";
import { planeLabel } from "./plane";
import { notificationsStore, unreadCount, useNotifications, type NotificationEntry } from "./store";
import { filterCounts, filterNotifications, NOTIFICATION_FILTERS, sectionsByProject, spansWorkspaces, type NotificationFilter } from "./view";

/** Each kind's own icon shape in its status colour, the popups' own (`TOAST_TONES`): never the colour alone. */
const KIND_ICONS: Record<ToastKind, { Icon: LucideIcon; tone: string }> = {
  success: { Icon: CircleCheck, tone: TOAST_TONES.success },
  error: { Icon: OctagonX, tone: TOAST_TONES.error },
  warning: { Icon: TriangleAlert, tone: TOAST_TONES.warning },
  info: { Icon: Info, tone: TOAST_TONES.info },
  plain: { Icon: MessageSquareText, tone: "text-dp-text-2" },
};

/**
 * What marks an entry, in a 16 px box so every row's text starts on one column: a question the question mark in the
 * waiting colour (the info "i" said nothing was asked), an agent that is Ready its resting ring (a check says Done,
 * which only a report does), the others their tone's icon.
 */
function Mark({ entry }: { entry: NotificationEntry }) {
  if (entry.type === "question") return <CircleQuestionMark aria-hidden data-mark="question" className="mt-0.5 size-4 shrink-0 text-dp-wait" />;
  if (entry.type === "finished" && entry.kind === "plain") {
    return (
      <span data-mark="ready" className="mt-0.5 flex size-4 shrink-0 items-center justify-center">
        <StatusDot state="idle" />
      </span>
    );
  }
  const { Icon, tone } = KIND_ICONS[entry.kind];
  return <Icon aria-hidden data-mark={entry.kind} className={cn("mt-0.5 size-4 shrink-0", tone)} />;
}

/**
 * The Undo of a change an agent made, beside its row (never inside the row's button): the button while it can run,
 * then what came of it, "Undone" or why not. Nothing for an entry with no Undo: another kind, a plain notice, or a
 * change from before a restart. The toast's Undo is the same handle: it runs once, whichever is pressed.
 */
function UndoSlot({ entry, focusable }: { entry: NotificationEntry; focusable: boolean }) {
  const t = useMessages(notificationsMessages).change;
  const state = useChangeUndo(entry.key);
  if (!state || entry.key === undefined) return null;
  const key = entry.key;
  if (state.status === "done" || state.status === "partial") {
    return (
      <span data-undo-result role="status" className="mt-2 max-w-40 shrink-0 text-xs break-words text-dp-text-2">
        {state.status === "done" ? t.undone : state.why}
      </span>
    );
  }
  return (
    <Button
      type="button"
      variant="outline"
      size="xs"
      data-undo
      disabled={state.status === "running"}
      aria-label={t.undoChange(entry.title)}
      // The arrows move through the rows; their Undo is one Tab from the row in the tab order.
      tabIndex={focusable ? 0 : -1}
      onClick={(event) => {
        // The button leaves with the Undo: the keyboard stays on its row, in the panel.
        event.currentTarget.closest("li")?.querySelector<HTMLElement>("[data-row]")?.focus();
        void undoChange(key);
      }}
      className="mt-1.5 shrink-0"
    >
      {t.undo}
    </Button>
  );
}

/**
 * One notification: its tone, what it told, its type and when. A click goes there. Its project is its section's
 * heading; `where` is its workspace, said only when the section's rows are about more than one.
 */
function Row(props: {
  entry: NotificationEntry;
  index: number;
  focusable: boolean;
  now: number;
  where: string | null;
  onGo: (entry: NotificationEntry) => void;
}) {
  const { entry, index, focusable, now, where, onGo } = props;
  const t = useMessages(notificationsMessages);
  // The state is in the title ("Superman · Waiting", "Flash · Ready", "Board done: …"): the type's word only names what a
  // title does not, a change ("Batman moved a card").
  const typeWord = entry.type === "change" ? t.types.change : null;
  return (
    <li className="flex items-start gap-1">
      <Button
        type="button"
        variant="ghost"
        data-row={index}
        data-unread={!entry.read}
        tabIndex={focusable ? 0 : -1}
        onClick={() => onGo(entry)}
        className="h-auto min-w-0 flex-1 items-start justify-start gap-2.5 rounded-md px-2 py-2 text-left font-normal whitespace-normal active:scale-100"
      >
        <Mark entry={entry} />
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            {/* Unread is the row's weight and ink, its title and its time: no dot, the round dot is an agent's mark. */}
            <span
              data-unread-dot={entry.read ? undefined : true}
              className={cn("min-w-0 flex-1 text-(length:--text-ui) break-words", entry.read ? "text-dp-text-2" : "font-medium text-dp-text")}
            >
              {!entry.read && <span className="sr-only">{`${t.unread}. `}</span>}
              {entry.title}
            </span>
            <time dateTime={new Date(entry.at).toISOString()} className={cn("shrink-0 font-mono text-xs tabular-nums", entry.read ? "text-dp-text-3" : "text-dp-text")}>
              {formatAgo(entry.at, now)}
            </time>
          </span>
          {entry.description && <span className="mt-0.5 line-clamp-2 block text-(length:--text-ui) leading-5 break-words text-dp-text-2">{entry.description}</span>}
          {/* A row with neither says nothing under its title: "Flash · Ready" is one line. */}
          {(typeWord || where) && (
            <span data-where className="mt-0.5 block truncate text-xs text-dp-text-3">
              {typeWord && (
                <span data-type={entry.type} className="text-dp-text-2">
                  {typeWord}
                </span>
              )}
              {typeWord && where && " · "}
              {where}
            </span>
          )}
        </span>
      </Button>
      <UndoSlot entry={entry} focusable={focusable} />
    </li>
  );
}

/** The panel's content: the filters, the list, the two actions. Mounted only while the panel is open. */
function Panel({ onGo, onClose }: { onGo: (entry: NotificationEntry) => void; onClose: () => void }) {
  const t = useMessages(notificationsMessages);
  const entries = useNotifications((s) => s.entries);
  const workspaces = useWorkspaces((s) => s.workspaces);
  const openProjectId = useWorkspaces((s) => s.projectId);
  const projects = useProjects((s) => s.projects);
  const now = useNow(30_000);
  const [filter, setFilter] = useState<NotificationFilter>("all");
  const [current, setCurrent] = useState(0);
  const root = useRef<HTMLDivElement>(null);

  // By project, the open one first: the rows are numbered in the order they show, which the arrows follow.
  const sections = useMemo(() => sectionsByProject(filterNotifications(entries, filter), openProjectId), [entries, filter, openProjectId]);
  const shown = useMemo(() => sections.flatMap((section) => section.entries), [sections]);
  const counts = useMemo(() => filterCounts(entries), [entries]);
  const unread = unreadCount(entries);
  // One row is in the tab order; the arrows move it. A shorter list keeps it on the last row.
  const focusable = Math.min(current, Math.max(0, shown.length - 1));
  const sources = { workspaces, projectId: openProjectId, projects };

  const focusRow = (index: number) => {
    const row = Math.max(0, Math.min(shown.length - 1, index));
    setCurrent(row);
    root.current?.querySelector<HTMLElement>(`[data-row="${row}"]`)?.focus();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // From the row's own button, or its Undo beside it.
    const from = Number((event.target as HTMLElement).closest("li")?.querySelector<HTMLElement>("[data-row]")?.dataset.row ?? focusable);
    const to = { ArrowDown: from + 1, ArrowUp: from - 1, Home: 0, End: shown.length - 1 }[event.key];
    if (to === undefined) return;
    event.preventDefault();
    focusRow(to);
  };
  /** The button that did it goes disabled: the keyboard stays in the panel. */
  const keepFocus = () => root.current?.querySelector<HTMLElement>("[data-close]")?.focus();

  return (
    <div ref={root} className="flex min-h-0 flex-1 flex-col">
      <header className="flex h-10 shrink-0 items-center gap-2 border-b border-dp-line px-3">
        <Bell aria-hidden className="size-4 shrink-0 text-dp-text-2" />
        <span className="shrink-0 text-sm font-medium">{t.title}</span>
        <div className="ml-auto flex shrink-0 items-center gap-1">
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={unread === 0}
            onClick={() => {
              notificationsStore.getState().markAllRead();
              keepFocus();
            }}
            className="text-dp-text-2 hover:text-dp-text"
          >
            {t.markAllRead}
          </Button>
          <Button
            type="button"
            variant="ghost"
            size="xs"
            disabled={entries.length === 0}
            onClick={() => {
              notificationsStore.getState().clear();
              keepFocus();
            }}
            className="text-dp-text-2 hover:text-dp-text"
          >
            {t.clear}
          </Button>
          <IconButton label={t.close} data-close onClick={onClose}>
            <X />
          </IconButton>
        </div>
      </header>
      <ToggleGroup
        type="single"
        aria-label={t.filters}
        value={filter}
        // One filter is always on: pressing it again keeps it.
        onValueChange={(next) => {
          if (!next) return;
          setFilter(next as NotificationFilter);
          setCurrent(0);
        }}
        spacing={0.5}
        className="w-full shrink-0 flex-wrap px-2 pt-2 pb-2"
      >
        {/* All always; the others once they hold something (or are the one chosen): a filter of nothing is no choice. */}
        {NOTIFICATION_FILTERS.filter((id) => id === "all" || id === filter || counts[id] > 0).map((id) => (
          <ToggleGroupItem key={id} value={id} data-filter={id} variant="choice" size="sm" className="gap-1 px-2 data-[state=on]:dp-on-soft">
            {t.filter[id]}
            <span className="font-mono text-xs text-dp-text-3 tabular-nums">{counts[id]}</span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      {/* A native scroller, like the agents panel's: the panel has only a max-height. */}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
        {shown.length === 0 ? (
          <p className="py-4 text-center text-xs text-dp-text-2">{entries.length === 0 ? t.empty : filter === "all" && counts.changes > 0 ? t.onlyChanges : t.noneInFilter}</p>
        ) : (
          <div role="group" aria-label={t.list} onKeyDown={onKeyDown} className="flex flex-col gap-2">
            {sections.map((section, at) => {
              const first = sections.slice(0, at).reduce((sum, before) => sum + before.entries.length, 0);
              const name = section.projectId === null ? t.noProject : (planeLabel(section.entries[0]!.plane, sources, t.closed).project ?? t.closed);
              // Everything is about the open project: its name is in the title bar, a heading would only repeat it.
              const headed = sections.length > 1 || section.projectId !== openProjectId;
              const manyWorkspaces = spansWorkspaces(section);
              return (
                <section key={section.projectId ?? ""} data-section={section.projectId ?? ""} aria-label={section.unread > 0 ? t.sectionUnread(name, section.unread) : name}>
                  {headed && (
                    <h3 aria-hidden className="dp-label flex items-baseline gap-2 px-2 pt-1 pb-1">
                      <span className="min-w-0 truncate">{name}</span>
                      {section.unread > 0 && <span className="font-mono tabular-nums text-dp-text">{section.unread}</span>}
                    </h3>
                  )}
                  <ul className="flex flex-col gap-0.5">
                    {section.entries.map((entry, i) => (
                      <Row
                        key={entry.id}
                        entry={entry}
                        index={first + i}
                        focusable={first + i === focusable}
                        now={now}
                        where={manyWorkspaces ? planeLabel(entry.plane, sources, t.closed).workspace : null}
                        onGo={onGo}
                      />
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * The bell of the right rail and the panel it opens: what agents and boards told, by project (the open one first),
 * newest first in each: an agent that finished, a question an agent asks, a board whose cards are all done, one row
 * per agent and per board (its latest word, `./store`); and, under their own filter, the changes agents made, each
 * with its Undo (`./capture`). Popups are not kept. A click on one goes there and reads it; what the user has seen is
 * read by itself (`./seen`). The bell's pip counts the unread ones.
 */
export function NotificationsButton() {
  const t = useMessages(notificationsMessages);
  const unread = useNotifications((s) => unreadCount(s.entries));
  const [open, setOpen] = useState(false);
  // Closed by a choice: the view goes to the plane, and the keyboard with it, not back to the bell.
  const leaving = useRef(false);
  const content = useRef<HTMLDivElement>(null);

  const go = (entry: NotificationEntry) => {
    leaving.current = true;
    setOpen(false);
    void openNotification(entry);
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        leaving.current = false;
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        {/* Its name carries the pip's number: "Notifications, 2 unread" (WCAG 2.5.3 label in name). */}
        <ToolButton hintSide="left" label={unread > 0 ? t.bellUnread(unread) : t.bell}>
          <Bell />
          {unread > 0 && (
            <span
              data-pip
              className="absolute right-0.5 top-0.5 min-w-3.5 rounded-full bg-dp-accent px-1 font-mono text-xs font-medium leading-3.5 tabular-nums text-dp-on-accent"
            >
              {unread > 99 ? "99+" : unread}
            </span>
          )}
        </ToolButton>
      </PopoverTrigger>
      {/* It opens beside its bell, left of the activity rail, its top on the bell's. */}
      <PopoverContent
        ref={content}
        side="left"
        align="start"
        sideOffset={12}
        // The toasts lift clear of it (shell/toastLift.ts).
        data-rail-overlay=""
        aria-label={t.title}
        className="flex w-96 max-h-[min(36rem,var(--radix-popover-content-available-height))] flex-col overflow-hidden p-0"
        // The keyboard starts on the first notification, so the arrows and Enter work at once.
        onOpenAutoFocus={(event) => {
          const first = content.current?.querySelector<HTMLElement>("[data-row][tabindex='0']");
          if (!first) return;
          event.preventDefault();
          first.focus();
        }}
        onCloseAutoFocus={(event) => {
          if (leaving.current) event.preventDefault();
        }}
      >
        <Panel onGo={go} onClose={() => setOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}
