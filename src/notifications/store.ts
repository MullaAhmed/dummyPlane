import { createStore, useStore } from "zustand";
import { knownNode } from "@/agents/canvasAgents";
import { getSetting, setSetting } from "@/ipc/db";
import { debounce } from "@/lib/debounce";
import { onFlushAll } from "@/lib/flush";
import { everyWorkspace, workspaceOf } from "@/store/places";
import { screenTabId, screenView } from "@/store/screen";
import { projectsStore } from "@/store/projects";
import { workspaceProjectsStore } from "@/store/workspaceProjects";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import { NOTIFICATION_TYPES, onRecord, type NotificationType, type PlaneContext, type Recorded, type ToastKind } from "./capture";

/** The panel keeps this many notifications, the newest, apart from the changes. */
export const MAX_NOTIFICATIONS = 200;
/**
 * The panel keeps this many changes agents made, the newest, apart from the rest: they are recorded read and are
 * never saved, and a busy agent must not push a question or a finished entry out of the panel. Their Undo is
 * what this many stands for (`@/agents/agentChanges` keeps the same number of them).
 */
export const MAX_CHANGES = 500;
/** Whose changes are counted together (`by`): each paired browser's apart, so that none pushes out another's, nor what the agents here did. */
export const changesOf = (by: string | undefined): string => (by?.startsWith("browser:") ? by : "");
export const NOTIFICATIONS_KEY = "ui.notifications";
/** A burst of notifications is one write. */
const SAVE_DELAY_MS = 1000;

/**
 * The plane a notification is about: the project and workspace (the canvas) it concerns, and the node when it is
 * about one. The names are what they were when it came; the panel shows the current ones from the stores.
 */
export interface Plane {
  projectId: string | null;
  workspaceId: string | null;
  nodeId: string | null;
  projectName: string | null;
  workspaceName: string | null;
}

export interface NotificationEntry {
  id: string;
  at: number;
  /** What it tells: an agent that finished, a board whose cards are all done, a question an agent asks, a change an agent made. */
  type: NotificationType;
  /** The tone it shows in: the popups' own colours and icons. */
  kind: ToastKind;
  title: string;
  description?: string;
  read: boolean;
  plane: Plane;
  /** The caller's handle on it, in this session only: a change's Undo is kept under it. */
  key?: string;
  /** The agent that made a change: its row wears that agent's mark. */
  by?: string;
  /** News of its own, not its agent's state (a preset an agent proposes): it replaces no row and none replaces it. */
  standalone?: boolean;
}

export interface NotificationsState {
  /** Newest first. */
  entries: NotificationEntry[];
  /** The saved history was read (or could not be): until then nothing is written over it. */
  loaded: boolean;
  add: (notification: Recorded) => void;
  markRead: (id: string) => void;
  /** The questions of an agent that no longer waits: they are answered, or no longer asked. */
  markQuestionsRead: (nodeId: string) => void;
  /**
   * The finishes of an agent the user came to: seen. `readyOnly`: the agent works again, so a bare "Ready" is no
   * longer its state and is read; what it reported (Done, Blocked, Failed) stays unread until the user comes to it.
   */
  markFinishesRead: (nodeId: string, readyOnly?: boolean) => void;
  /** A board done that the user has in view: seen. */
  markBoardRead: (nodeId: string) => void;
  markAllRead: () => void;
  clear: () => void;
}

const KINDS: readonly ToastKind[] = ["success", "error", "warning", "info", "plain"];
const text = (value: unknown): string | null => (typeof value === "string" ? value : null);

/**
 * An entry as it was saved: anything unreadable is dropped, so one bad row never loses the rest. A row without a
 * type is a popup of the history kept before the panel kept three kinds of news: dropped, and the first save
 * writes over it. A change is never read back: it lives in this session only, and its Undo with it.
 */
function readEntry(raw: unknown): NotificationEntry | null {
  if (typeof raw !== "object" || raw === null) return null;
  const row = raw as Record<string, unknown>;
  const id = text(row.id);
  const title = text(row.title);
  const kind = KINDS.find((k) => k === row.kind);
  const type = NOTIFICATION_TYPES.find((t) => t === row.type);
  if (!id || !title || !kind || !type || type === "change" || typeof row.at !== "number" || !Number.isFinite(row.at)) return null;
  const plane = typeof row.plane === "object" && row.plane !== null ? (row.plane as Record<string, unknown>) : {};
  const entry: NotificationEntry = {
    id,
    at: row.at,
    type,
    kind,
    title,
    read: row.read === true,
    plane: {
      projectId: text(plane.projectId),
      workspaceId: text(plane.workspaceId),
      nodeId: text(plane.nodeId),
      projectName: text(plane.projectName),
      workspaceName: text(plane.workspaceName),
    },
  };
  const description = text(row.description);
  if (description) entry.description = description;
  if (row.standalone === true) entry.standalone = true;
  return entry;
}

/** The saved history: the entries it can read, newest first, at most MAX_NOTIFICATIONS. */
export function readNotifications(raw: unknown): NotificationEntry[] {
  if (!Array.isArray(raw)) return [];
  return newest(raw.map(readEntry).filter((entry): entry is NotificationEntry => entry !== null));
}

/**
 * The first MAX_NOTIFICATIONS of the entries (newest first) that are not changes, and the first MAX_CHANGES of
 * the changes (`changesOf`), each counted apart: a burst of changes never pushes another entry out.
 */
function capped(entries: NotificationEntry[]): NotificationEntry[] {
  let others = 0;
  const changes = new Map<string, number>();
  return entries.filter((entry) => {
    if (entry.type !== "change") return ++others <= MAX_NOTIFICATIONS;
    const whose = changesOf(entry.by);
    const count = (changes.get(whose) ?? 0) + 1;
    changes.set(whose, count);
    return count <= MAX_CHANGES;
  });
}

/**
 * What an entry is the latest word of, if anything: an agent's state (it finished, it asks: one says where it stands
 * now, so the newer one is the only one that still holds) or a board's (done). Null for news that stands by itself: a
 * change (each one has its own Undo), one about no node, one recorded `standalone`.
 */
function subjectOf(entry: Pick<NotificationEntry, "type" | "plane" | "standalone">): string | null {
  const { nodeId } = entry.plane;
  if (!nodeId || entry.standalone || entry.type === "change") return null;
  return `${entry.type === "board" ? "board" : "agent"}:${nodeId}`;
}

/**
 * One row per agent and per board, the newest: six turns of one agent are not six rows saying "Ready", and a question
 * it asked before it finished is no longer what it says. The entries are newest first; the others keep their place.
 */
function latestPerSubject(entries: NotificationEntry[]): NotificationEntry[] {
  const told = new Set<string>();
  return entries.filter((entry) => {
    const subject = subjectOf(entry);
    if (subject === null) return true;
    if (told.has(subject)) return false;
    told.add(subject);
    return true;
  });
}

/** Newest first, no id twice, one row per agent and per board (`latestPerSubject`), within the caps (`capped`). */
function newest(entries: NotificationEntry[]): NotificationEntry[] {
  const ids = new Set<string>();
  const distinct = entries.filter((entry) => {
    if (ids.has(entry.id)) return false;
    ids.add(entry.id);
    return true;
  });
  return capped(latestPerSubject(distinct.sort((a, b) => b.at - a.at)));
}

/** What is written: the entries as they are, but the changes, which are this session's only. */
function savable(entries: readonly NotificationEntry[]): NotificationEntry[] {
  return entries.filter((entry) => entry.type !== "change");
}

/** Whether two lists hold the very same entries, in the same order: a change recorded is not a reason to write again. */
function sameEntries(a: readonly NotificationEntry[], b: readonly NotificationEntry[]): boolean {
  return a.length === b.length && a.every((entry, i) => entry === b[i]);
}

/** The workspaces seen this run, with their project: a node of a project no longer open still has its plane. */
const knownWorkspaces = new Map<string, { projectId: string; name: string }>();

function remember(workspaces: readonly Workspace[]) {
  for (const w of workspaces) knownWorkspaces.set(w.id, { projectId: w.projectId, name: w.name });
}

/**
 * The plane a notification is about: its node's workspace when it names a node, else the workspace it names,
 * else the workspace on screen. Nothing on the home screen: no workspace is shown there.
 */
export function planeOf(context: PlaneContext | null): Plane {
  const record = context?.nodeId ? knownNode(context.nodeId) : undefined;
  const onScreen = screenView() === "project" ? screenTabId() : null;
  const workspaceId = record?.workspaceId ?? context?.workspaceId ?? onScreen;
  const live = workspaceOf(workspaceId);
  const known = workspaceId ? knownWorkspaces.get(workspaceId) : undefined;
  // Rust names a workspace never read here (`lookUpProjects`): the map has it then.
  const projectId = live?.projectId ?? known?.projectId ?? (workspaceId ? workspaceProjectsStore.getState().projectOf[workspaceId] : undefined) ?? null;
  return {
    projectId,
    workspaceId: workspaceId ?? null,
    nodeId: record ? (context?.nodeId ?? null) : null,
    projectName: projectId ? (projectsStore.getState().projects.find((p) => p.id === projectId)?.name ?? null) : null,
    workspaceName: live?.name ?? known?.name ?? null,
  };
}

let sequence = 0;
const newId = () => `${Date.now().toString(36)}-${(sequence++).toString(36)}`;

export function createNotificationsStore() {
  return createStore<NotificationsState>()((set) => ({
    entries: [],
    loaded: false,

    add: (notification) =>
      set((s) => {
        const entry: NotificationEntry = {
          id: newId(),
          at: notification.at,
          type: notification.type,
          kind: notification.kind,
          title: notification.title,
          read: notification.read,
          plane: planeOf(notification.context),
          ...(notification.description !== undefined ? { description: notification.description } : {}),
          ...(notification.key !== undefined ? { key: notification.key } : {}),
          ...(notification.by !== undefined ? { by: notification.by } : {}),
          ...(notification.standalone ? { standalone: true } : {}),
        };
        // It is its agent's (or its board's) latest word: the row that said where it stood before goes.
        return { entries: capped(latestPerSubject([entry, ...s.entries])) };
      }),

    markRead: (id) =>
      set((s) => (s.entries.some((e) => e.id === id && !e.read) ? { entries: s.entries.map((e) => (e.id === id ? { ...e, read: true } : e)) } : s)),

    markQuestionsRead: (nodeId) =>
      set((s) => {
        const asked = (e: NotificationEntry) => !e.read && e.type === "question" && e.plane.nodeId === nodeId;
        return s.entries.some(asked) ? { entries: s.entries.map((e) => (asked(e) ? { ...e, read: true } : e)) } : s;
      }),

    markFinishesRead: (nodeId, readyOnly = false) =>
      set((s) => {
        const told = (e: NotificationEntry) => !e.read && e.type === "finished" && e.plane.nodeId === nodeId && (!readyOnly || e.kind === "plain");
        return s.entries.some(told) ? { entries: s.entries.map((e) => (told(e) ? { ...e, read: true } : e)) } : s;
      }),

    markBoardRead: (nodeId) =>
      set((s) => {
        const done = (e: NotificationEntry) => !e.read && e.type === "board" && e.plane.nodeId === nodeId;
        return s.entries.some(done) ? { entries: s.entries.map((e) => (done(e) ? { ...e, read: true } : e)) } : s;
      }),

    markAllRead: () => set((s) => (s.entries.some((e) => !e.read) ? { entries: s.entries.map((e) => (e.read ? e : { ...e, read: true })) } : s)),

    clear: () => set((s) => (s.entries.length > 0 ? { entries: [] } : s)),
  }));
}

export const notificationsStore = createNotificationsStore();

export function useNotifications<T>(selector: (state: NotificationsState) => T): T {
  return useStore(notificationsStore, selector);
}

/** How many entries are unread. */
export const unreadCount = (entries: readonly NotificationEntry[]) => entries.filter((e) => !e.read).length;

/** Writes the list, once it was read: before that the saved one is still the only copy. Its failure goes to the log only. */
function save(): Promise<void> | undefined {
  const { entries, loaded } = notificationsStore.getState();
  if (!loaded) return undefined;
  return setSetting(NOTIFICATIONS_KEY, savable(entries)).catch((error: unknown) => console.warn("notifications not saved", error));
}

const saveSoon = debounce(save, SAVE_DELAY_MS);

let connected = false;

/**
 * At boot, first: notifications are kept from here on (the ones recorded before it wait in `./capture`), and
 * the list is written after each change, a second after the last. Safe to call twice.
 */
export function connectNotifications() {
  if (connected) return;
  connected = true;
  remember(everyWorkspace());
  workspacesStore.subscribe((state, before) => {
    if (state.workspaces !== before.workspaces) remember(state.workspaces);
  });
  onRecord((notification) => notificationsStore.getState().add(notification));
  notificationsStore.subscribe((state, before) => {
    if (state.entries !== before.entries && !sameEntries(savable(state.entries), savable(before.entries))) saveSoon();
  });
  onFlushAll(() => saveSoon.flush());
}

/**
 * At boot: reads the saved list and puts it under what was recorded meanwhile. A list that cannot be read is
 * left as it is on disk: nothing is written this run, so the next one still finds it. Rows it reads but cannot
 * take (the popups kept before the three kinds) are dropped, and written over.
 */
export async function loadNotifications() {
  connectNotifications();
  try {
    const saved = readNotifications(await getSetting<unknown>(NOTIFICATIONS_KEY));
    notificationsStore.setState((s) => ({ entries: newest([...s.entries, ...saved]), loaded: true }));
    // What was recorded before the read is written with it.
    saveSoon();
  } catch (error) {
    console.warn("notifications not loaded", error);
  }
}
