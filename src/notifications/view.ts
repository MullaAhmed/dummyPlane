import type { NotificationType } from "./capture";
import type { NotificationEntry } from "./store";

export type NotificationFilter = "all" | "question" | "finished" | "board" | "changes";

export const NOTIFICATION_FILTERS: readonly NotificationFilter[] = ["all", "question", "finished", "board", "changes"];

/** The type a filter keeps, for the filters that keep one. */
const TYPE_OF: Partial<Record<NotificationFilter, NotificationType>> = { question: "question", finished: "finished", board: "board", changes: "change" };

/**
 * The entries a filter keeps, in the order given: one type, or for All the news (questions, finishes, boards). The
 * changes agents made are a log with their Undo, hundreds in a busy session: they are listed under Changes only, so
 * they never bury what an agent asks or finished.
 */
export function filterNotifications(entries: readonly NotificationEntry[], filter: NotificationFilter): NotificationEntry[] {
  const type = TYPE_OF[filter];
  return entries.filter((e) => (type ? e.type === type : e.type !== "change"));
}

/** How many entries each filter keeps: the numbers beside their names. */
export function filterCounts(entries: readonly NotificationEntry[]): Record<NotificationFilter, number> {
  return Object.fromEntries(NOTIFICATION_FILTERS.map((filter) => [filter, filterNotifications(entries, filter).length])) as Record<NotificationFilter, number>;
}

/** The entries about one project, in the order given; `projectId` null holds those about no project (the home screen). */
export interface ProjectSection {
  projectId: string | null;
  entries: NotificationEntry[];
  unread: number;
}

/**
 * The entries by project: the open project's first, then the others in the order of their newest entry (the entries
 * come newest first), those about no project last. Agents of every project share a few first names, so a flat list
 * read "Batman · Ready" six times with the project in small print; under its project each row says whose it is once.
 */
export function sectionsByProject(entries: readonly NotificationEntry[], openProjectId: string | null): ProjectSection[] {
  const byProject = new Map<string | null, NotificationEntry[]>();
  for (const entry of entries) {
    const key = entry.plane.projectId;
    const list = byProject.get(key);
    if (list) list.push(entry);
    else byProject.set(key, [entry]);
  }
  const rank = (projectId: string | null) => (projectId !== null && projectId === openProjectId ? 0 : projectId === null ? 2 : 1);
  return [...byProject.entries()]
    .map(([projectId, list]) => ({ projectId, entries: list, unread: list.filter((e) => !e.read).length }))
    // A stable sort: within a rank the Map's order stands, which is that of each project's newest entry.
    .sort((a, b) => rank(a.projectId) - rank(b.projectId));
}

/** Whether a section's entries are about more than one workspace: only then does a row name its own. */
export function spansWorkspaces(section: ProjectSection): boolean {
  return new Set(section.entries.map((e) => e.plane.workspaceId)).size > 1;
}
