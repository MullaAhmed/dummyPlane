import { toast, type Action } from "sonner";
import { createStore, useStore } from "zustand";
import { messages } from "@/i18n";
import { recordNotification } from "@/notifications/capture";
import { notificationsMessages } from "@/notifications/messages";
import { TOAST_MS } from "@/components/ui/sonner";
import { openNotifications } from "@/notifications/panelStore";
import { changesOf, MAX_CHANGES, planeOf } from "@/notifications/store";
import { mostlyOutOfSight, panToNode } from "@/canvas/arrive";
import { screenTabId, screenView } from "@/store/screen";
import { changeDid, type ChangeLine } from "./changeLine";
import { crowdMark, toastNews } from "./newsToast";

/**
 * What an agent changed on the user's canvas or boards, told once: a toast with an Undo, and an entry in the
 * notification panel with the same Undo (F-56's share point). Each tool calls `agentChanged` once, from its own
 * module, after it wrote.
 */

/** What an Undo did: all of it, or what stayed as it was and why (the tool's own words, in a short sentence). */
export type UndoOutcome = { done: true } | { done: false; why: string };

export interface AgentChange {
  /** The agent or Fleet that did it. */
  agentId: string;
  workspaceId: string;
  /** What it is about: a click on the panel entry goes there. */
  nodeId?: string;
  /** What to pan to for "Show" when it was made out of view: an element of the canvas, `nodeId` when not given (a drawing names its own). */
  shows?: string;
  /** What it did, in the toast's two lines: the thing, then who did what to it. */
  text: ChangeLine;
  /**
   * Puts back what still stands as the agent left it, and never undoes a later change; a partial one says what
   * stayed. Left out: a plain notice, with no Undo.
   * It is kept for the session: it must hold no element of a scene nor a canvas's api, but ids and copies, and ask
   * `sceneAccess` when it runs. One element kept holds the whole canvas it was drawn on, about 90 MB of GPU memory, once
   * that has left the screen (undoHoldsNoCanvas.test.ts).
   */
  undo?: () => UndoOutcome | Promise<UndoOutcome>;
}

/** Where an Undo stands, for the toast and the panel row alike: they share one handle, which runs once. */
export type UndoState = { status: "ready" } | { status: "running" } | { status: "done" } | { status: "partial"; why: string };

interface Handle {
  agentId: string;
  undo: NonNullable<AgentChange["undo"]>;
}

/** The Undo of each change entry, by its key: this session's only. Insertion order is age. */
const handles = new Map<string, Handle>();
const undoStates = createStore<{ states: Readonly<Record<string, UndoState>> }>(() => ({ states: {} }));

const setState = (key: string, state: UndoState) => undoStates.setState((s) => ({ states: { ...s.states, [key]: state } }));

/** Keeps the Undo of a change under its key; the panel keeps as many entries as there are Undos, the oldest of the same ones (`changesOf`) forgotten first. */
function register(key: string, handle: Handle) {
  handles.set(key, handle);
  const whose = changesOf(handle.agentId);
  const same = handles.size > MAX_CHANGES ? [...handles].flatMap(([old, { agentId }]) => (changesOf(agentId) === whose ? [old] : [])) : [];
  const forgotten = same.slice(0, Math.max(0, same.length - MAX_CHANGES));
  for (const old of forgotten) handles.delete(old);
  undoStates.setState((s) => {
    const states = { ...s.states, [key]: { status: "ready" } as UndoState };
    for (const old of forgotten) delete states[old];
    return { states };
  });
}

/** Where the Undo of a change entry stands; undefined for an entry with none (a notice, or one from before a restart). */
export function useChangeUndo(key: string | undefined): UndoState | undefined {
  return useStore(undoStates, (s) => (key === undefined ? undefined : s.states[key]));
}

/** Runs the Undo of one change, once: null when it is under way, used or gone. Says nothing to the user. */
async function runUndo(key: string): Promise<UndoOutcome | null> {
  const handle = handles.get(key);
  if (!handle || undoStates.getState().states[key]?.status !== "ready") return null;
  // Marked before it runs: a second click, even while an asynchronous Undo is under way, finds it taken.
  setState(key, { status: "running" });
  let outcome: UndoOutcome;
  try {
    outcome = await handle.undo();
  } catch (error) {
    console.warn("undo of an agent's change failed", error);
    outcome = { done: false, why: messages(notificationsMessages).change.undoFailed };
  }
  setState(key, outcome.done ? { status: "done" } : { status: "partial", why: outcome.why });
  return outcome;
}

/**
 * Runs the Undo of a change entry, once: the toast and the panel row both come here, and whichever comes second
 * (or twice) finds it running or used and does nothing. Tells the result in a toast: "Undone", or "Partly undone"
 * over why. Returns what the Undo said, or null when it did not run.
 */
export async function undoChange(key: string): Promise<UndoOutcome | null> {
  const agentId = handles.get(key)?.agentId;
  const outcome = await runUndo(key);
  if (!outcome) return null;
  const t = messages(notificationsMessages).change;
  const id = `agent-undo:${agentId}`;
  if (outcome.done) toast.success(t.undone, { id, description: undefined });
  else toast.warning(t.partlyUndone, { id, description: outcome.why });
  return outcome;
}

/**
 * Runs the Undos of several changes of one agent, the newest first: an Undo leaves alone what was changed again since, so
 * the last change made has to be the first taken back. Each runs once, one already used in the panel is passed over, and
 * one toast tells them all.
 */
export async function undoChanges(keys: readonly string[]): Promise<void> {
  const agentId = handles.get(keys[keys.length - 1] ?? "")?.agentId;
  const outcomes: UndoOutcome[] = [];
  for (const key of [...keys].reverse()) {
    const outcome = await runUndo(key);
    if (outcome) outcomes.push(outcome);
  }
  if (outcomes.length === 0) return;
  const t = messages(notificationsMessages).change;
  const id = `agent-undo:${agentId}`;
  const kept = outcomes.flatMap((outcome) => (outcome.done ? [] : [outcome.why]));
  if (kept.length === 0) toast.success(t.allUndone(outcomes.length), { id, description: undefined });
  else toast.warning(t.someUndone(outcomes.length - kept.length, outcomes.length), { id, description: kept[0] });
}

/** The name of the workspace a change is in when it is not the one on screen, else null (a toast there needs no place). */
function offScreenWorkspace(workspaceId: string): string | null {
  const onScreen = screenView() === "project" && screenTabId() === workspaceId;
  return onScreen ? null : planeOf({ workspaceId }).workspaceName;
}

/**
 * Whether what the change made is out of the person's view: in another workspace than the one on screen, or on the canvas
 * but under half in sight. A change with nothing to show (`undefined`), or an element gone already, is not.
 */
function outOfView(workspaceId: string, target: string | undefined): boolean {
  if (target === undefined) return false;
  if (offScreenWorkspace(workspaceId) !== null) return true;
  return mostlyOutOfSight(target) === true;
}

/** A change told by a toast that still stands. */
interface Told {
  key: string;
  /** Its place among all the changes: an Undo of several goes from the newest back. */
  at: number;
  change: AgentChange;
}

/** A toast that tells changes, while it stands: one agent's, or every agent's once more than MAX_TELLERS tell at a time. */
interface Telling {
  id: string;
  told: Told[];
}

/** This many agents tell their changes in a toast each; with one more at the same moment, one toast counts them all. */
export const MAX_TELLERS = 2;
/** "Undo all" stands for this many changes at most: past it the panel's list, where each is read before it is undone. */
export const MAX_UNDO_ALL = 10;

/** The changes toasts on screen, by agent. An id is never used twice: a change made as a toast leaves gets a toast of its own. */
const tellers = new Map<string, Telling>();
let crowd: Telling | null = null;
let sequence = 0;

const nextId = (who: string) => `agent-change:${who}:${++sequence}`;

/** The toast `id` left the screen, by itself or by a click: the next change of its agent starts another. */
function left(id: string) {
  if (crowd?.id === id) crowd = null;
  for (const [agentId, telling] of tellers) if (telling.id === id) tellers.delete(agentId);
}

const distinct = (names: readonly string[]) => [...new Set(names)];

/** Undo stands last, where it is in every toast that has one, and the way to look before it; alone, the way to look is the last. */
const buttons = (look: Action | undefined, undo: Action | undefined) => (undo ? { cancel: look, action: undo } : { cancel: undefined, action: look });

/** One change: the thing, who did what to it, where when it is elsewhere, Show when it is out of view, and its Undo. */
function tellOne(id: string, { key, change }: Told) {
  const t = messages(notificationsMessages).change;
  const { agentId, workspaceId, nodeId, text, undo } = change;
  const target = change.shows ?? nodeId;
  const place = offScreenWorkspace(workspaceId);
  const show =
    target !== undefined && outOfView(workspaceId, target)
      ? {
          label: t.show,
          // At the zoom the person has, as a notice's Show does. On the canvas on screen it only pans (a drawing is no node to
          // activate); in another workspace it goes there first, to what the change is about (imported late: the commands reach into the agents).
          onClick: () => {
            left(id);
            if (place === null) panToNode(target);
            else void import("@/commands/goToRun").then(({ goToNode }) => goToNode(workspaceId, nodeId ?? target, text.what, true, true));
          },
        }
      : undefined;
  toastNews(agentId, text.what, {
    id,
    description: place === null ? changeDid(text) : `${changeDid(text)} · ${t.inWorkspace(place)}`,
    ...buttons(show, undo && { label: t.undo, onClick: () => (left(id), void undoChange(key)) }),
    onAutoClose: () => left(id),
    onDismiss: () => left(id),
  });
}

/** Several changes: how many, over what they are, the newest first. Each keeps its own Undo and place in the panel, one press away. */
function tellMany({ id, told }: Telling) {
  const t = messages(notificationsMessages).change;
  const newest = [...told].reverse();
  const agents = distinct(newest.map(({ change }) => change.agentId));
  const { agentId, text } = newest[0].change;
  const undoable = agents.length === 1 && told.length <= MAX_UNDO_ALL && told.every(({ change }) => change.undo);
  toastNews(agentId, agents.length === 1 ? t.several(text.who, told.length) : t.byAgents(agents.length, told.length), {
    id,
    // A new count has its whole time to be read, even after the pointer held the last one: sonner starts it over only when the duration changes.
    duration: TOAST_MS + told.length,
    ...(agents.length > 1 ? { icon: crowdMark() } : {}),
    description: distinct(newest.map(({ change }) => (agents.length === 1 ? change.text.what : change.text.who))).join(", "),
    // The panel stands in the project view's rail: on the home screen there is none to open.
    ...buttons(
      screenView() === "project" ? { label: t.seeAll, onClick: () => (left(id), openNotifications("changes")) } : undefined,
      undoable ? { label: t.undoAll, onClick: () => (left(id), void undoChanges(told.map(({ key }) => key))) } : undefined,
    ),
    onAutoClose: () => left(id),
    onDismiss: () => left(id),
  });
}

/**
 * An agent changed something. Toasts it (`tellOne`), with an Undo when there is one. While that toast stands, the agent's
 * next changes join it: it counts them (`tellMany`) instead of one taking the place of another, so a busy agent neither
 * floods the screen nor hides what it did a second ago; and once more than MAX_TELLERS agents tell at a time, one toast
 * counts for them all. The notification panel keeps every change (recorded read, so it never lights the bell), with the
 * same Undo, until the app closes. Never throws: the change is made, whatever the telling does.
 */
export function agentChanged(change: AgentChange): void {
  try {
    const { agentId, workspaceId, nodeId, text, undo } = change;
    const at = ++sequence;
    const key = `change-${at}`;
    if (undo) register(key, { agentId, undo });
    recordNotification({ type: "change", kind: "plain", title: text.what, description: changeDid(text), context: { workspaceId, ...(nodeId !== undefined ? { nodeId } : {}) }, read: true, key, by: agentId });
    const told: Told = { key, at, change };
    if (!crowd && !tellers.has(agentId) && tellers.size >= MAX_TELLERS) {
      const all = [...tellers.values()];
      crowd = { id: nextId("all"), told: all.flatMap((telling) => telling.told).sort((a, b) => a.at - b.at) };
      tellers.clear();
      for (const { id } of all) toast.dismiss(id);
    }
    const telling: Telling = crowd ?? tellers.get(agentId) ?? { id: nextId(agentId), told: [] };
    telling.told = [...telling.told, told];
    if (telling !== crowd) tellers.set(agentId, telling);
    if (telling.told.length === 1) tellOne(telling.id, told);
    else tellMany(telling);
  } catch (error) {
    console.warn("agent change not shown", error);
  }
}

/** Forgets the toasts under way (tests: no toaster is there to say they left). */
export function resetTellings() {
  tellers.clear();
  crowd = null;
}
