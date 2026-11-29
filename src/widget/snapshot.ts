import type { WaitingAgent } from "@/agents/waitingAgents";
import { messages } from "@/i18n";
import type { NotificationType, ToastKind } from "@/notifications/capture";
import { notificationsMessages } from "@/notifications/messages";
import { planeLabel, planeText, type PlaneSources } from "@/notifications/plane";
import type { NotificationEntry } from "@/notifications/store";
import { shellMessages } from "@/shell/messages";

/**
 * What the corner widget shows, built by the main window from its stores and handed to the widget, a webview of its
 * own that shares none of them (src-tauri/src/widget.rs). Flat display text and ids only: the widget renders it as it
 * is and sends back the id of what was clicked. An agent's message is untrusted plain text, shown as text.
 */

/** Unread notifications shown at most; the others are counted. */
export const MAX_UNREAD = 5;
/** Waiting agents shown at most; the others are counted. */
export const MAX_WAITING = 4;

/** An agent waiting for the user's answer. */
export interface WidgetAgentRow {
  nodeId: string;
  /** "Storm has a question", "Fleet has a plan for you". */
  title: string;
  /** What it says it waits for, if it says so: untrusted plain text. */
  detail?: string;
  /** "Project › Workspace". */
  where: string;
  /** Since when it waits, in ms. */
  since: number;
}

/** An unread notification: an agent that finished, a board whose cards are all done, a question. */
export interface WidgetNoticeRow {
  id: string;
  type: NotificationType;
  /** The tone it showed in: the panel's icon and colour. */
  tone: ToastKind;
  title: string;
  detail?: string;
  /** The type's word and "Project › Workspace". */
  label: string;
  where: string;
  at: number;
}

export interface WidgetSnapshot {
  /** The palette on screen, so the widget wears the same (`data-palette` and `data-theme` on its root). */
  palette: string;
  scheme: "light" | "dark";
  waiting: WidgetAgentRow[];
  /** How many agents wait in all, the ones not shown included. */
  waitingTotal: number;
  unread: WidgetNoticeRow[];
  /** How many unread notifications in all, the ones not shown included. */
  unreadTotal: number;
}

/** What a click in the widget asks for. */
export type WidgetTarget = { kind: "agent"; nodeId: string } | { kind: "notice"; id: string };

/** A target as the main window receives it: anything else (a bad payload) is null. */
export function readTarget(raw: unknown): WidgetTarget | null {
  if (typeof raw !== "object" || raw === null) return null;
  const value = raw as Record<string, unknown>;
  if (value.kind === "agent" && typeof value.nodeId === "string") return { kind: "agent", nodeId: value.nodeId };
  if (value.kind === "notice" && typeof value.id === "string") return { kind: "notice", id: value.id };
  return null;
}

export interface SnapshotInput {
  waiting: readonly WaitingAgent[];
  /** The notifications, newest first. */
  entries: readonly NotificationEntry[];
  sources: PlaneSources;
  palette: string;
  scheme: "light" | "dark";
}

/**
 * The widget's snapshot: the agents waiting, longest first, then the unread notifications, newest first. A question
 * whose agent is in the waiting list is not shown twice.
 */
export function buildWidgetSnapshot({ waiting, entries, sources, palette, scheme }: SnapshotInput): WidgetSnapshot {
  const shell = messages(shellMessages).waitingNotice;
  const t = messages(notificationsMessages);
  const where = (plane: NotificationEntry["plane"]) => planeText(planeLabel(plane, sources, t.closed), t.noProject);

  const waitingIds = new Set(waiting.map((agent) => agent.id));
  const agentRows = waiting.map(
    (agent): WidgetAgentRow => ({
      nodeId: agent.id,
      title: agent.decision ? shell.decision[agent.decision](agent.name) : shell.question(agent.name),
      ...(agent.message ? { detail: agent.message } : {}),
      // A waiting agent is always of the open project.
      where: where({ projectId: sources.projectId, workspaceId: agent.workspaceId, nodeId: agent.id, projectName: null, workspaceName: null }),
      since: agent.since,
    }),
  );

  const unread = entries.filter((entry) => !entry.read && !(entry.type === "question" && entry.plane.nodeId !== null && waitingIds.has(entry.plane.nodeId)));
  const noticeRows = unread.slice(0, MAX_UNREAD).map(
    (entry): WidgetNoticeRow => ({
      id: entry.id,
      type: entry.type,
      tone: entry.kind,
      title: entry.title,
      ...(entry.description ? { detail: entry.description } : {}),
      label: t.types[entry.type],
      where: where(entry.plane),
      at: entry.at,
    }),
  );

  return {
    palette,
    scheme,
    waiting: agentRows.slice(0, MAX_WAITING),
    waitingTotal: agentRows.length,
    unread: noticeRows,
    unreadTotal: unread.length,
  };
}
