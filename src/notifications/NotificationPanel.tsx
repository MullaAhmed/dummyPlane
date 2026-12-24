import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { useStore } from "zustand";
import { Bell, ChevronLeft, Scale, X } from "lucide-react";
import { undoChange, useChangeUndo } from "@/agents/agentChanges";
import { useWaitingAgents, type WaitingAgent } from "@/agents/waitingAgents";
import { Figures } from "@/components/Figures";
import { SectionHead } from "@/components/SectionCard";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { messages, useMessages } from "@/i18n";
import { formatAgo } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useNow } from "@/lib/useNow";
import { nodesMessages } from "@/nodes/messages";
import { IconButton, ToolButton } from "@/shell/buttons";
import { shellMessages } from "@/shell/messages";
import { useWaitsToSay } from "@/shell/useWaitVoice";
import { agentActivityStore, useActivities } from "@/store/agentActivity";
import { deciderWaitsStore } from "@/store/deciderWaits";
import { useNodes } from "@/store/nodes";
import { useProjects } from "@/store/projects";
import { terminalStatusStore } from "@/store/terminalStatus";
import { workspaceProjectsStore } from "@/store/workspaceProjects";
import { useWorkspaces } from "@/store/workspaces";
import { goToPlane, openNotification } from "./go";
import { notificationsMessages } from "./messages";
import { NewsMark } from "./NewsMark";
import { notificationPanelStore, setNotificationsOpen } from "./panelStore";
import { planeLabel } from "./plane";
import { notificationsStore, unreadCount, useNotifications, type NotificationEntry, type Plane } from "./store";
import { NEWS_SECTIONS, sectionOf, withTheDecider, type DeciderRow, type NotificationFilter } from "./view";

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
      variant="ghost"
      size="xs"
      data-undo
      disabled={state.status === "running"}
      aria-label={t.undoChange(entry.description ? `${entry.title}, ${entry.description}` : entry.title)}
      // The arrows move through the rows; their Undo is one Tab from the row in the tab order.
      tabIndex={focusable ? 0 : -1}
      onClick={(event) => {
        // The button leaves with the Undo: the keyboard stays on its row, in the panel.
        event.currentTarget.closest("li")?.querySelector<HTMLElement>("[data-row]")?.focus();
        void undoChange(key);
      }}
      className="mt-1.5 shrink-0 text-dp-text-2 hover:text-dp-text"
    >
      {t.undo}
    </Button>
  );
}

/** One row of the list, of a notification or of a wait the Decider holds. */
interface Item {
  key: string;
  mark: ReactNode;
  title: string;
  description: string | undefined;
  /** A change's second line is who did what (meta, 12px), a question or a report is read. */
  meta: boolean;
  at: number;
  unread: boolean;
  plane: Pick<Plane, "projectId" | "workspaceId" | "nodeId">;
  where: string | null;
  /** It asks for the person: the word that says where a press goes. */
  asks: boolean;
  onPress: () => void;
  entry?: NotificationEntry;
}

/** One notification: its mark, what it told and when. A click goes there. */
function Row({ item, index, focusable, now }: { item: Item; index: number; focusable: boolean; now: number }) {
  const t = useMessages(notificationsMessages);
  return (
    <li className="flex items-start gap-1">
      <Button
        type="button"
        variant="ghost"
        data-row={index}
        data-unread={item.unread}
        tabIndex={focusable ? 0 : -1}
        onClick={item.onPress}
        className="h-auto min-w-0 flex-1 items-start justify-start gap-2.5 rounded-md px-2 py-2 text-left font-normal whitespace-normal active:scale-100"
      >
        {item.mark}
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            {/* Unread is the row's weight and ink, its title and its time: no dot, the round dot is an agent's mark. */}
            <span data-unread-dot={item.unread ? true : undefined} className={cn("min-w-0 flex-1 text-(length:--text-ui) break-words", item.unread ? "font-medium text-dp-text" : "text-dp-text-2")}>
              {item.unread && <span className="sr-only">{`${t.unread}. `}</span>}
              {item.title}
            </span>
            <time dateTime={new Date(item.at).toISOString()} className={cn("shrink-0 text-xs tabular-nums", item.unread ? "text-dp-text" : "text-dp-text-3")}>
              <Figures text={formatAgo(item.at, now)} />
            </time>
          </span>
          {item.description && <span className={cn("mt-0.5 line-clamp-2 break-words text-dp-text-2", item.meta ? "text-xs leading-4" : "text-(length:--text-ui) leading-5")}>{item.description}</span>}
          {/* A row with none says nothing under its title: "Flash · Ready" is one line. */}
          {(item.where !== null || item.asks) && (
            <span className="mt-0.5 flex items-baseline gap-2 text-xs">
              {item.where !== null && (
                <span data-where className="min-w-0 truncate text-dp-text-3">
                  {item.where}
                </span>
              )}
              {/* The row is the button: the word says where a press goes, it is not a second one. */}
              {item.asks && (
                <span aria-hidden data-open className="ml-auto shrink-0 font-medium text-dp-text-2">
                  {t.open}
                </span>
              )}
            </span>
          )}
        </span>
      </Button>
      {item.entry && <UndoSlot entry={item.entry} focusable={focusable} />}
    </li>
  );
}

/** The waits the Decider holds now, read from the agents' own activity: live, kept in no history. */
function useDeciding(): DeciderRow[] {
  const nodes = useNodes((s) => s.nodes);
  const statuses = useStore(terminalStatusStore, (s) => s.statuses);
  const activities = useStore(agentActivityStore, (s) => s.activities);
  const waits = useStore(deciderWaitsStore);
  const projectOf = useStore(workspaceProjectsStore, (s) => s.projectOf);
  return useMemo(() => withTheDecider(nodes, statuses, activities, waits, projectOf), [nodes, statuses, activities, waits, projectOf]);
}

/** Whether the Decider's live row stands in place of this one: one row per agent. */
const replaced = (entry: NotificationEntry, held: ReadonlySet<string>) => entry.type !== "change" && !entry.standalone && entry.plane.nodeId !== null && held.has(entry.plane.nodeId);

/** The panel's content: the sections (or the changes) and the actions. Mounted only while the panel is open. */
function Panel({ onGo, onLive, onClose }: { onGo: (entry: NotificationEntry) => void; onLive: (row: Pick<DeciderRow, "nodeId" | "name" | "workspaceId" | "projectId">) => void; onClose: () => void }) {
  const t = useMessages(notificationsMessages);
  const entries = useNotifications((s) => s.entries);
  const workspaces = useWorkspaces((s) => s.workspaces);
  const openProjectId = useWorkspaces((s) => s.projectId);
  const projects = useProjects((s) => s.projects);
  const deciding = useDeciding();
  // What the person waits on, a Fleet's decisions included: a question read is not a question answered.
  const person = useActivities();
  const now = useNow(30_000);
  // The view it opens on is the opener's: the bell's news, a toast's "See all" the changes.
  const [filter, setFilter] = useState<NotificationFilter>(() => notificationPanelStore.getState().filter);
  const [current, setCurrent] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const changes = entries.filter((e) => e.type === "change").length;
  const unread = unreadCount(entries);
  const sources = { workspaces, projectId: openProjectId, projects };

  /** The project said on a row only when it is not the open one; else its workspace, when the list is about several. */
  const whereOf = (plane: Plane, several: boolean) => {
    if (plane.projectId !== null && plane.projectId !== openProjectId) return planeLabel(plane, sources, t.closed).project;
    return several && plane.projectId !== null ? planeLabel(plane, sources, t.closed).workspace : null;
  };

  const held = new Set(deciding.map((row) => row.nodeId));
  // One row per agent: what the Decider holds is its latest word, whatever was kept before.
  const listed = entries.filter((e) => (filter === "changes" ? e.type === "change" : e.type !== "change" && !replaced(e, held)));
  const several = new Set(listed.filter((e) => e.plane.projectId === openProjectId).map((e) => e.plane.workspaceId)).size > 1;

  const itemOf = (entry: NotificationEntry, asks: boolean): Item => ({
    key: entry.id,
    mark: <NewsMark type={entry.type} kind={entry.kind} by={entry.by} className="mt-0.5" />,
    title: entry.title,
    description: entry.description,
    meta: entry.type === "change",
    at: entry.at,
    unread: !entry.read,
    plane: entry.plane,
    where: whereOf(entry.plane, several),
    asks,
    onPress: () => onGo(entry),
    entry,
  });
  const deciderItem = (row: DeciderRow): Item => {
    const plane: Plane = { projectId: row.projectId, workspaceId: row.workspaceId, nodeId: row.nodeId, projectName: null, workspaceName: null };
    return {
      key: `decider:${row.nodeId}`,
      mark: <Scale aria-hidden data-mark="decider" className="mt-0.5 size-4 shrink-0 text-dp-text-2" />,
      title: messages(shellMessages).notification.title(row.name, messages(nodesMessages).pill.deciding),
      description: row.message || t.deciderAsks,
      meta: false,
      at: row.since,
      unread: false,
      plane,
      where: whereOf(plane, false),
      asks: false,
      onPress: () => onLive(row),
    };
  };
  // Who waits now is listed whatever became of its notification (cleared, or never kept): the bell may be all that says it.
  const waits = useWaitingAgents();
  const waitItem = (agent: WaitingAgent): Item => {
    const plane: Plane = { projectId: openProjectId, workspaceId: agent.workspaceId, nodeId: agent.id, projectName: null, workspaceName: null };
    const say = messages(shellMessages).waitingNotice;
    return {
      key: `waits:${agent.id}`,
      mark: <NewsMark type="question" kind="info" className="mt-0.5" />,
      title: agent.decision ? say.decision[agent.decision](agent.name) : say.question(agent.name),
      description: agent.message,
      meta: false,
      at: agent.since,
      unread: true,
      plane,
      where: whereOf(plane, several),
      asks: true,
      onPress: () => onLive({ nodeId: agent.id, name: agent.name, workspaceId: agent.workspaceId, projectId: openProjectId }),
    };
  };

  const waiting = (nodeId: string) => person[nodeId]?.activity === "waiting";
  const sectioned = NEWS_SECTIONS.map((id) => ({ id, items: listed.filter((e) => sectionOf(e, waiting) === id).map((e) => itemOf(e, id === "needs")) }));
  const [needs, finished, earlier] = sectioned;
  const told = new Set(needs!.items.map((item) => item.plane.nodeId));
  needs!.items.unshift(...waits.filter((agent) => !told.has(agent.id)).map(waitItem));
  const sections: { id: keyof typeof t.section; items: Item[] }[] = (
    filter === "changes" ? [{ id: "changes" as const, items: listed.map((e) => itemOf(e, false)) }] : [needs!, { id: "decider" as const, items: deciding.map(deciderItem) }, finished!, earlier!]
  ).filter((section) => section.items.length > 0);
  // The rows are numbered in the order they show, which the arrows follow.
  const shown = sections.reduce((n, section) => n + section.items.length, 0);
  // One row is in the tab order; the arrows move it. A shorter list keeps it on the last row.
  const focusable = Math.min(current, Math.max(0, shown - 1));

  const focusRow = (index: number) => {
    const row = Math.max(0, Math.min(shown - 1, index));
    setCurrent(row);
    root.current?.querySelector<HTMLElement>(`[data-row="${row}"]`)?.focus();
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    // From the row's own button, or its Undo beside it.
    const from = Number((event.target as HTMLElement).closest("li")?.querySelector<HTMLElement>("[data-row]")?.dataset.row ?? focusable);
    const to = { ArrowDown: from + 1, ArrowUp: from - 1, Home: 0, End: shown - 1 }[event.key];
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
        {(changes > 0 || filter === "changes") && (
          <Button
            type="button"
            variant="ghost"
            size="xs"
            data-view={filter === "changes" ? "all" : "changes"}
            onClick={() => {
              setFilter(filter === "changes" ? "all" : "changes");
              setCurrent(0);
            }}
            className="gap-1 text-dp-text-2 hover:text-dp-text"
          >
            {filter === "changes" ? (
              <>
                <ChevronLeft aria-hidden /> {t.back}
              </>
            ) : (
              <>
                {t.changes} <span className="font-mono tabular-nums">{changes}</span>
              </>
            )}
          </Button>
        )}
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
      {/* A native scroller, like the agents panel's: the panel has only a max-height. */}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {shown === 0 ? (
          <p className="py-4 text-center text-xs text-dp-text-2">{filter === "changes" ? t.noChanges : changes > 0 ? t.onlyChanges : t.empty}</p>
        ) : (
          <div role="group" aria-label={t.list} onKeyDown={onKeyDown} className="flex flex-col gap-2">
            {sections.map((section, at) => {
              const first = sections.slice(0, at).reduce((sum, before) => sum + before.items.length, 0);
              const name = t.section[section.id];
              const news = section.items.filter((item) => item.unread).length;
              return (
                <section key={section.id} data-section={section.id} aria-label={news > 0 ? t.sectionUnread(name, news) : name}>
                  {/* The section's name says it: a reader would hear the count alone beside a hidden heading. */}
                  <div aria-hidden>
                    <SectionHead title={name} count={section.items.length} className="px-2 pt-1 pb-1" />
                  </div>
                  <ul className="flex flex-col gap-0.5">
                    {section.items.map((item, i) => (
                      <Row key={item.key} item={item} index={first + i} focusable={first + i === focusable} now={now} />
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
 * The bell of the right rail and the panel it opens: what agents and boards told, by what the person must do (what
 * needs them, what the Decider holds, what finished, what was read), newest first in each, one row per agent and per
 * board (its latest word, `./store`); and, in a view of their own, the changes agents made, each with its Undo
 * (`./capture`). Popups are not kept. A click on one goes there and reads it; what the user has seen is read by
 * itself (`./seen`). The bell's pip counts the unread ones.
 */
export function NotificationsButton() {
  const t = useMessages(notificationsMessages);
  // The pip counts what the list shows: not what a wait the Decider holds stands in place of.
  const held = new Set(useDeciding().map((row) => row.nodeId));
  const unread = useNotifications((s) => unreadCount(s.entries.filter((e) => !replaced(e, held))));
  const open = useStore(notificationPanelStore, (s) => s.open);
  // On a page that has no room for the notice, the bell says who waits: in the wait's colour, counting them.
  const waits = useWaitsToSay("bell").length;
  const count = waits > 0 ? waits : unread;
  // Closed by a choice: the view goes to the plane, and the keyboard with it, not back to the bell.
  const leaving = useRef(false);
  const content = useRef<HTMLDivElement>(null);
  // The panel goes with its bell (the home screen has none): it does not come back open with it.
  useEffect(() => () => setNotificationsOpen(false), []);

  const leave = () => {
    leaving.current = true;
    setNotificationsOpen(false);
  };
  const go = (entry: NotificationEntry) => {
    leave();
    void openNotification(entry);
  };
  const goLive = (row: Pick<DeciderRow, "nodeId" | "name" | "workspaceId" | "projectId">) => {
    leave();
    void goToPlane({ projectId: row.projectId, workspaceId: row.workspaceId, nodeId: row.nodeId }, row.name);
  };

  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        leaving.current = false;
        setNotificationsOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        {/* Its name carries the pip's number: "Notifications, 2 unread" (WCAG 2.5.3 label in name). */}
        <ToolButton hintSide="left" data-bell-waiting={waits > 0 ? waits : undefined} label={waits > 0 ? t.bellWaiting(waits) : unread > 0 ? t.bellUnread(unread) : t.bell} className={cn(waits > 0 && "border-dp-wait bg-dp-wait/15 text-dp-text")}>
          <Bell />
          {count > 0 && (
            <span
              data-pip
              className={cn(
                "absolute right-0.5 top-0.5 min-w-3.5 rounded-full px-1 font-mono text-xs font-medium leading-3.5 tabular-nums text-dp-on-accent",
                waits > 0 ? "bg-dp-wait" : "bg-dp-accent",
              )}
            >
              {count > 99 ? "99+" : count}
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
        className="flex w-104 max-h-[min(36rem,var(--radix-popover-content-available-height))] flex-col overflow-hidden p-0"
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
        <Panel onGo={go} onLive={goLive} onClose={() => setNotificationsOpen(false)} />
      </PopoverContent>
    </Popover>
  );
}
