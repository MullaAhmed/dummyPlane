import { toast } from "sonner";
import { createStore, useStore } from "zustand";
import { messages } from "@/i18n";
import { recordNotification } from "@/notifications/capture";
import { notificationsMessages } from "@/notifications/messages";
import { MAX_CHANGES, planeOf } from "@/notifications/store";
import { mostlyOutOfSight, panToNode } from "@/canvas/arrive";
import { projectsStore } from "@/store/projects";
import { workspacesStore } from "@/store/workspaces";

/**
 * What an agent changed on the user's canvas or boards, told once: a toast with an Undo, and an entry in the
 * notification panel with the same Undo (F-56's share point). Each tool calls `agentChanged` once, from its own
 * module, after it wrote.
 */

/** What an Undo did: all of it, or what stayed as it was and why (the tool's own words, in a clause). */
export type UndoOutcome = { done: true } | { done: false; why: string };

export interface AgentChange {
  /** The agent or Fleet that did it. */
  agentId: string;
  workspaceId: string;
  /** What it is about: a click on the panel entry goes there. */
  nodeId?: string;
  /** What to pan to for "Show" when it was made out of view: an element of the canvas, `nodeId` when not given (a drawing names its own). */
  shows?: string;
  /** What it did, e.g. `Batman moved "Login" to Done`. */
  text: string;
  /**
   * Puts back what still stands as the agent left it, and never undoes a later change; a partial one says what
   * stayed. Left out: a plain notice, with no Undo.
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

/** Keeps the Undo of a change under its key; the panel keeps as many entries as there are Undos, the oldest forgotten first. */
function register(key: string, handle: Handle) {
  handles.set(key, handle);
  const forgotten = handles.size > MAX_CHANGES ? [...handles.keys()].slice(0, handles.size - MAX_CHANGES) : [];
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

/**
 * Runs the Undo of a change entry, once: the toast and the panel row both come here, and whichever comes second
 * (or twice) finds it running or used and does nothing. Tells the result in a toast: "Undone", or "Partly undone: …"
 * with why. Returns what the Undo said, or null when it did not run.
 */
export async function undoChange(key: string): Promise<UndoOutcome | null> {
  const handle = handles.get(key);
  if (!handle || undoStates.getState().states[key]?.status !== "ready") return null;
  const t = messages(notificationsMessages).change;
  // Marked before it runs: a second click, even while an asynchronous Undo is under way, finds it taken.
  setState(key, { status: "running" });
  let outcome: UndoOutcome;
  try {
    outcome = await handle.undo();
  } catch (error) {
    console.warn("undo of an agent's change failed", error);
    outcome = { done: false, why: t.undoFailed };
  }
  setState(key, outcome.done ? { status: "done" } : { status: "partial", why: outcome.why });
  const id = `agent-undo:${handle.agentId}`;
  if (outcome.done) toast.success(t.undone, { id });
  else toast.warning(t.partlyUndone(outcome.why), { id });
  return outcome;
}

/** The name of the workspace a change is in when it is not the one on screen, else null (a toast there needs no place). */
function offScreenWorkspace(workspaceId: string): string | null {
  const onScreen = projectsStore.getState().view === "project" && workspacesStore.getState().activeId === workspaceId;
  return onScreen ? null : planeOf({ workspaceId }).workspaceName;
}

let sequence = 0;

/**
 * Whether what the change made is out of the person's view: in another workspace than the one on screen, or on the canvas
 * but under half in sight. A change with nothing to show (`undefined`), or an element gone already, is not.
 */
function outOfView(workspaceId: string, target: string | undefined): boolean {
  if (target === undefined) return false;
  if (offScreenWorkspace(workspaceId) !== null) return true;
  return mostlyOutOfSight(target) === true;
}

/**
 * An agent changed something. Toasts it, with an Undo when there is one, under the toast id `agent-change:<agentId>`:
 * the agent's next change replaces its toast, so a busy agent does not flood the screen. What it made out of view leads
 * with "Show" (it pans there at the zoom the person has, in its workspace if that is not the one on screen) and keeps its
 * Undo beside it. The notification panel keeps every change (recorded read, so it never lights the bell), with the same
 * Undo, until the app closes. Never throws: the change is made, whatever the telling does.
 */
export function agentChanged(change: AgentChange): void {
  try {
    const t = messages(notificationsMessages).change;
    const { agentId, workspaceId, nodeId, text, undo } = change;
    const target = change.shows ?? nodeId;
    const key = `change-${++sequence}`;
    if (undo) register(key, { agentId, undo });
    recordNotification({ type: "change", kind: "plain", title: text, context: { workspaceId, ...(nodeId !== undefined ? { nodeId } : {}) }, read: true, key });
    const place = offScreenWorkspace(workspaceId);
    const undoButton = undo ? { label: t.undo, onClick: () => void undoChange(key) } : undefined;
    const away = target !== undefined && outOfView(workspaceId, target);
    // Explicit, even when empty: sonner merges an update into the toast it replaces, which would keep the last one's buttons.
    toast(text, {
      id: `agent-change:${agentId}`,
      description: place === null ? undefined : t.inWorkspace(place),
      action: away
        ? {
            label: t.show,
            // At the zoom the person has, as a notice's Show does. On the canvas on screen it only pans (a drawing is no node to
            // activate); in another workspace it goes there first, to what the change is about (imported late: the commands reach into the agents).
            onClick: () => {
              if (place === null) panToNode(target);
              else void import("@/commands/goToRun").then(({ goToNode }) => goToNode(workspaceId, nodeId ?? target, text, true, true));
            },
          }
        : undoButton,
      cancel: away ? undoButton : undefined,
    });
  } catch (error) {
    console.warn("agent change not shown", error);
  }
}
