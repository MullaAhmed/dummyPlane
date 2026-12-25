/**
 * The engine's list of every chat, opened here or not (`orchestration.subscribeShell`): one row per chat, enough to say
 * where it stands without following its thread. Read defensively, as the thread stream is (`./reducer.ts`).
 */

import type { Raw } from "./reducer";

/** One chat of the list: the fields dummyPlane reads of the engine's row. */
export interface ChatRow {
  id: string;
  projectId: string;
  title: string;
  /** `idle`, or its latest run's status. */
  status: string;
  /** The run that works, when one does. */
  activeRunId: string | null;
  /** What it waits on the person for. */
  pendingRequest: { id: string; kind: string } | null;
  /** Its latest run was asked to stop, whoever asked. */
  stopAsked: boolean;
  /** Why its latest run failed. */
  lastError: string | null;
  updatedAt: string;
}

/** A project of the engine: a folder its chats work in. */
export interface ShellProject {
  id: string;
  title: string;
  workspaceRoot: string;
}

export interface Shell {
  /** Items at or under it are in the rows already. -1 until the first full list came. */
  sequence: number;
  rows: Readonly<Record<string, ChatRow>>;
  /** The engine's whole row of each of them, by thread id: its pin, snooze, tags, pull requests, who started it. */
  records: Readonly<Record<string, Raw>>;
  /** The same for the archived ones the engine told of; none is in `rows`. */
  archived: Readonly<Record<string, Raw>>;
  /** By id. */
  projects: Readonly<Record<string, ShellProject>>;
  /** A change came for a chat that is not here: something was missed, and the whole list must be read again. */
  missed: boolean;
}

export const emptyShell: Shell = { sequence: -1, rows: {}, records: {}, archived: {}, projects: {}, missed: false };

type Rec = Raw;
const rec = (value: unknown): Rec | undefined => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Rec) : undefined);
const str = (value: unknown): string | null => (typeof value === "string" ? value : null);

/** The engine's field for each of ours, read from a whole row or from the few fields a patch names. */
const FIELDS: { [K in keyof ChatRow]-?: [field: string, read: (value: unknown) => ChatRow[K]] } = {
  id: ["id", (value) => str(value) ?? ""],
  projectId: ["projectId", (value) => str(value) ?? ""],
  title: ["title", (value) => str(value) ?? ""],
  status: ["status", (value) => str(value) ?? "idle"],
  activeRunId: ["activeRunId", str],
  pendingRequest: [
    "pendingRuntimeRequest",
    (value) => {
      const request = rec(value);
      const id = str(request?.id);
      return id ? { id, kind: str(request?.kind) ?? "" } : null;
    },
  ],
  stopAsked: ["latestRunStopRequested", (value) => value === true],
  lastError: ["lastError", str],
  updatedAt: ["updatedAt", (value) => str(value) ?? ""],
};

const EMPTY_ROW: ChatRow = { id: "", projectId: "", title: "", status: "idle", activeRunId: null, pendingRequest: null, stopAsked: false, lastError: null, updatedAt: "" };

const sameRow = (a: ChatRow, b: ChatRow) =>
  (Object.keys(FIELDS) as (keyof ChatRow)[]).every((key) =>
    key === "pendingRequest" ? a.pendingRequest?.id === b.pendingRequest?.id && a.pendingRequest?.kind === b.pendingRequest?.kind : a[key] === b[key],
  );

/** `before` with the fields `raw` names: the same object when none changed. */
function readRow(before: ChatRow | undefined, raw: Rec): ChatRow {
  const next: Record<string, unknown> = { ...(before ?? EMPTY_ROW) };
  for (const [key, [field, read]] of Object.entries(FIELDS)) {
    if (raw[field] !== undefined) next[key] = read(raw[field]);
  }
  const row = next as unknown as ChatRow;
  return before && sameRow(before, row) ? before : row;
}

const without = <T>(rows: Readonly<Record<string, T>>, id: string): Readonly<Record<string, T>> => (id in rows ? Object.fromEntries(Object.entries(rows).filter(([key]) => key !== id)) : rows);

function projectOf(value: unknown): ShellProject | null {
  const raw = rec(value);
  const id = str(raw?.id);
  const workspaceRoot = str(raw?.workspaceRoot);
  return id && workspaceRoot ? { id, title: str(raw?.title) ?? "", workspaceRoot } : null;
}

const sameProject = (a: ShellProject | undefined, b: ShellProject) => a?.title === b.title && a.workspaceRoot === b.workspaceRoot;

/** The projects of a full list; the ones held when it names none, and the same object when nothing changed. */
function projectsIn(shell: Shell, list: Rec): Shell["projects"] {
  if (!Array.isArray(list.projects)) return shell.projects;
  const found = list.projects.flatMap((value) => projectOf(value) ?? []);
  const same = found.length === Object.keys(shell.projects).length && found.every((project) => sameProject(shell.projects[project.id], project));
  return same ? shell.projects : Object.fromEntries(found.map((project) => [project.id, project]));
}

/** A full list takes the place of the one held, even a newer one: the engine is the one that knows. */
function fromList(shell: Shell, item: Rec): Shell {
  const list = rec(item.snapshot);
  // The second list holds the projects' details alone, its chats left empty.
  if (!list || !Array.isArray(list.threads) || item.resolvedRepositoryIdentityRoots !== undefined) return shell;
  const rows: Record<string, ChatRow> = {};
  const records: Record<string, Raw> = {};
  for (const value of list.threads) {
    const raw = rec(value);
    const id = str(raw?.id);
    if (!raw || !id) continue;
    rows[id] = readRow(shell.rows[id], { ...EMPTY_FIELDS, ...raw });
    records[id] = raw;
  }
  const ids = Object.keys(rows);
  const before = Object.keys(shell.rows);
  const same = ids.length === before.length && ids.every((id, at) => id === before[at] && rows[id] === shell.rows[id]);
  return { sequence: typeof list.snapshotSequence === "number" ? list.snapshotSequence : -1, rows: same ? shell.rows : rows, records, archived: shell.archived, projects: projectsIn(shell, list), missed: false };
}

/** Every field the engine can leave out of a whole row, at rest: a row it sends whole keeps nothing of the one before. */
const EMPTY_FIELDS: Rec = { title: "", status: "idle", activeRunId: null, pendingRuntimeRequest: null, latestRunStopRequested: false, lastError: null };

/** One item of the list's stream applied. A row nothing changed in keeps its object, and so does the whole list. */
export function applyShellItem(shell: Shell, value: unknown): Shell {
  const item = rec(value);
  if (!item) return shell;
  if (item.kind === "snapshot") return fromList(shell, item);
  const { sequence } = item;
  if (typeof sequence !== "number" || sequence <= shell.sequence) return shell;
  const at = (rows: Shell["rows"], more: Partial<Shell> = {}): Shell => ({ ...shell, ...more, sequence, rows });
  const active = item.location === "active";
  const { records, archived } = shell;
  switch (item.kind) {
    case "cursor":
      return at(shell.rows);
    case "thread.updated": {
      const raw = rec(item.thread);
      const id = str(raw?.id);
      if (!raw || !id) return shell;
      if (!active) return at(without(shell.rows, id), { records: without(records, id), archived: { ...archived, [id]: raw } });
      const row = readRow(shell.rows[id], { ...EMPTY_FIELDS, ...raw });
      return at(row === shell.rows[id] ? shell.rows : { ...shell.rows, [id]: row }, { records: { ...records, [id]: raw }, archived: without(archived, id) });
    }
    case "thread.patched": {
      const id = str(item.threadId);
      const patch = rec(item.patch);
      if (!id || !patch) return shell;
      const known = records[id] ?? archived[id];
      if (!active) return at(without(shell.rows, id), { records: without(records, id), archived: known ? { ...archived, [id]: { ...known, ...patch } } : archived });
      const before = shell.rows[id];
      if (!before) return { ...shell, missed: true };
      const row = readRow(before, patch);
      return at(row === before ? shell.rows : { ...shell.rows, [id]: row }, { records: { ...records, [id]: { ...known, ...patch } } });
    }
    case "thread.removed": {
      const id = str(item.threadId);
      return id ? at(without(shell.rows, id), { records: without(records, id), archived: without(archived, id) }) : shell;
    }
    case "project.updated": {
      const project = projectOf(item.project);
      return project ? at(shell.rows, sameProject(shell.projects[project.id], project) ? {} : { projects: { ...shell.projects, [project.id]: project } }) : at(shell.rows);
    }
    case "project.removed": {
      const id = str(item.projectId);
      return at(shell.rows, id ? { projects: without(shell.projects, id) } : {});
    }
    default:
      return shell;
  }
}
