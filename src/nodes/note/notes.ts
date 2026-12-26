import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { ExcalidrawElement, NonDeletedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState } from "@excalidraw/excalidraw/types";
import { toast } from "sonner";
import { withFramesHolding } from "@/agents/groupRoom";
import { laneCovers } from "@/agents/laneCover";
import { quietlyRemoved } from "@/agents/nodeRemoval";
import { sceneAccess } from "@/agents/sceneAccess";
import { keptActive } from "@/canvas/keptActive";
import { spawnTreeOf } from "@/agents/spawnLayout";
import { withFamilyLaidOut } from "@/agents/families";
import { reflowSpawnTree, spawnedBy } from "@/agents/spawnTree";
import { revealNode } from "@/canvas/arrive";
import { releaseToCanvas } from "@/canvas/canvasFocus";
import { canvasStore } from "@/canvas/canvasStore";
import { withFoldedDrawingsShown, type Rect } from "@/canvas/groups";
import { createNodeElement, nodeKindOf } from "@/canvas/nodeElement";
import { canvasMessages } from "@/canvas/messages";
import { allowRemoval } from "@/canvas/removalGuard";
import { messages } from "@/i18n";
import { kanbanNodeMessages } from "@/nodes/kanban/messages";
import { toastError } from "@/lib/errorToast";
import { nodesStore } from "@/store/nodes";
import {
  leftWithHost,
  linkFor,
  NOTE_HOSTS,
  noteChanges,
  noteLinkOf,
  notesByHost,
  notesClearOfNodes,
  notesLeavingWith,
  relinkNotes,
  revivableNotes,
  settleNotes,
  withNoteLink,
  withNotesLeft,
  withNotesRevived,
  type NoteLink,
} from "./link";
import { noteMessages } from "./messages";
import { newNoteRect, withNoteBackBeside } from "./placement";

/** The text of a note, "" for any other node or one missing. */
export function noteText(nodeId: string): string {
  const record = nodesStore.getState().nodes[nodeId];
  return record?.kind === "note" ? record.payload.text : "";
}

const hasText = (nodeId: string) => noteText(nodeId).trim() !== "";

/** Whether a node can have notes: a terminal or a Fleet. */
export function canHaveNotes(nodeId: string): boolean {
  const kind = nodesStore.getState().nodes[nodeId]?.kind;
  return kind !== undefined && NOTE_HOSTS.includes(kind);
}

const random = () => Math.floor(Math.random() * 2 ** 31);

/** How a note is added: the user's, empty and taking the keyboard, or an agent's (quick_note), written and left alone. */
export interface NewNote {
  text?: string;
  /** Its element's `customData` gets these too: an agent's note is marked as such (`./agentNote`). */
  mark?: Record<string, unknown>;
  /** On screen, it comes into view and takes the keyboard: the user's, never an agent's. */
  focus?: boolean;
  /** One undo step of the person at the PC; not when it was made elsewhere. */
  undoable?: boolean;
}

/**
 * A new note beside the terminal or the Fleet `hostId`, in one undo
 * step: right of it, under the notes it already has, clear of every other
 * node and group (src/nodes/note/placement.ts). Beside an agent of a spawn
 * tree (spawn_agent), it takes its place right of the agent and the tree is
 * laid out again around it, the agent's sub-agents moving right. Empty, and on
 * screen it comes into view and takes the keyboard, unless `options` say
 * otherwise. Its id, or null when the host is not on a canvas.
 */
export async function addNote(hostId: string, { text = "", mark, focus = true, undoable = true }: NewNote = {}): Promise<string | null> {
  const record = nodesStore.getState().nodes[hostId];
  if (!record || !canHaveNotes(hostId) || !sceneAccess(record.workspaceId)) return null;
  const element = createNodeElement("note", { x: 0, y: 0 });
  // Its row before its element, as every node's: the scene's save keeps the rows of the nodes it holds.
  await nodesStore.getState().create(element.id, { workspaceId: record.workspaceId, kind: "note", payload: { text } });
  // Read after the wait: the scene may have changed meanwhile, and the user may have left it.
  const scene = sceneAccess(record.workspaceId);
  const elements = scene?.elements() ?? [];
  const host = elements.find((e) => e.id === hostId && !e.isDeleted);
  if (!scene || !host) return null;
  // The rest of the host's spawn tree, and its notes, make way: laid out again below, they are not in the way.
  const tree = host.frameId ? null : spawnTreeOf(elements, spawnedBy, hostId);
  const others = tree && tree.ids.size > 1 ? [...tree.ids].filter((id) => id !== hostId) : [];
  const byHost = notesByHost(elements);
  const ignore = new Set([...others, ...others.flatMap((id) => (byHost.get(id) ?? []).map((n) => n.id))]);
  const rect = newNoteRect(elements, host, element, ignore, laneCovers(record.workspaceId));
  const note = {
    ...element,
    x: rect.x,
    y: rect.y,
    customData: { ...withNoteLink(element.customData, linkFor(hostId, rect, host)), ...mark },
    version: element.version + 1,
    versionNonce: random(),
  };
  // Beside an agent in a group, it stands in the group: the frame grows to hold it, and what it then covers makes room
  // (@/agents/groupRoom), in the same step, on a canvas not shown too, where no watch fits the frames.
  // Beside a parent, it goes under it with what it made, its side being its sub-agents' trunk's (@/agents/familyLayout).
  const written = withFamilyLaidOut([...elements, note], hostId) ?? [...elements, note];
  scene.write(withFramesHolding(written) ?? written, { undoable });
  if (others.length > 0) reflowSpawnTree(record.workspaceId, hostId);
  if (scene.shown && focus) {
    revealNode(note.id);
    focusNote(note.id);
  }
  return note.id;
}

/** How many frames (about two seconds) a new note is offered the keyboard: it mounts once Excalidraw shows it. */
const FOCUS_FRAMES = 120;

/** Its text field, once mounted. */
function fieldOf(noteId: string): HTMLTextAreaElement | null {
  return document.querySelector<HTMLTextAreaElement>(`[data-note="${CSS.escape(noteId)}"] textarea`);
}

/**
 * The note activated (the pointer reaches its text) and its text field given
 * the keyboard, on each of the next frames until it has it: the note mounts a
 * frame or more after its element arrives, the radial menu runs its command a
 * frame after it closes.
 */
export function focusNote(noteId: string, frames = FOCUS_FRAMES) {
  requestAnimationFrame(() => {
    const field = fieldOf(noteId);
    if (field) {
      activate(noteId);
      field.focus({ preventScroll: true });
      if (document.activeElement === field) return;
    }
    if (frames > 1) focusNote(noteId, frames - 1);
  });
}

/** Excalidraw lets the pointer into the active node only. */
function activate(noteId: string) {
  const api = canvasStore.getState().api;
  const element = api?.getSceneElements().find((e) => e.id === noteId);
  if (!api || !element) return;
  const active = api.getAppState().activeEmbeddable;
  if (active?.element === element && active.state === "active") return;
  api.updateScene({ appState: { activeEmbeddable: { element: element as NonDeletedExcalidrawElement & { type: "embeddable" }, state: "active" } } });
}

/** The ✕ of a note: gone in one undo step; with text, the toast offers it back (`onNodesGone`). */
export function deleteNote(noteId: string) {
  const api = canvasStore.getState().api;
  const elements = api?.getSceneElementsIncludingDeleted() ?? [];
  if (!api || !elements.some((e) => e.id === noteId && !e.isDeleted)) return;
  // The ✕ goes with its note: the keyboard goes to the canvas, so that Ctrl+Z is heard there.
  releaseToCanvas();
  allowRemoval([noteId]);
  api.updateScene({
    elements: elements.map((e) => (e.id === noteId ? { ...e, isDeleted: true, version: e.version + 1, versionNonce: random(), updated: Date.now() } : e)),
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
}

/** A note's "Back beside": next to its host again, in one undo step (`withNoteBackBeside`). */
export function noteBackBeside(noteId: string) {
  const api = canvasStore.getState().api;
  const workspaceId = nodesStore.getState().nodes[noteId]?.workspaceId;
  if (!api || !workspaceId) return;
  const back = withNoteBackBeside(api.getSceneElementsIncludingDeleted(), noteId, laneCovers(workspaceId));
  if (!back) return;
  // Back in its host's group: the frame grows to hold it in the same undo step (@/agents/groupRoom).
  const next = withFramesHolding(back) ?? back;
  api.updateScene({ elements: next, ...keptActive(api.getAppState(), next), captureUpdate: CaptureUpdateAction.IMMEDIATELY });
}

/** Deleted notes (or boards) back where they were, in one undo step: the toast's Undo. Their rows are saved again as they come back. */
export function restoreNotes(workspaceId: string, ids: readonly string[]) {
  const scene = sceneAccess(workspaceId);
  if (!scene) return;
  const elements = scene.elements();
  const back = new Set(ids.filter((id) => elements.some((e) => e.id === id && e.isDeleted)));
  if (back.size === 0) return;
  scene.write(elements.map((e) => (back.has(e.id) ? { ...e, isDeleted: false, version: e.version + 1, versionNonce: random(), updated: Date.now() } : e)));
  // Off screen, no canvas brings their rows back.
  if (!scene.shown) back.forEach((id) => void nodesStore.getState().persist(id));
}

/**
 * Nodes that left the canvas on screen (deleted, closed, undone). A note with text the user deleted is never lost
 * unasked, so a toast offers it back; a note that left with its host is no such loss and has none: the host's undo brings
 * it back. A terminal or a Fleet that closed takes every note of it with it, written or empty, the agent's own and the
 * user's, a frame later and outside the undo history, each marked as gone with its host (`withNotesLeft`, as an orphaned
 * wire is marked): the undo of the close brings the host back, and the note watch (`createNoteWatch`) its notes, once
 * each, text intact (a note's text lives in its record, which stays in memory). A host that only stopped is still on the
 * canvas, and keeps its notes.
 */
export function onNodesGone(workspaceId: string, ids: readonly string[]) {
  const nodes = nodesStore.getState().nodes;
  // A note an agent's tool took off (`removeNodes`) was told with its own Undo: one toast, not two. Each id is used once.
  const quiet = new Set(ids.filter((id) => quietlyRemoved.delete(id)));
  const written = ids.filter((id) => !quiet.has(id) && nodes[id]?.kind === "note" && hasText(id));
  if (written.length > 0) {
    // Left with its host: marked so, or its host went in the same step (the host's undo is the note's).
    const elements = new Map((canvasStore.getState().api?.getSceneElementsIncludingDeleted() ?? []).map((e) => [e.id, e]));
    const alone = written.filter((id) => {
      const note = elements.get(id);
      return !note || !(leftWithHost(note) || ids.includes(noteLinkOf(note)?.of ?? ""));
    });
    if (alone.length > 0) {
      const t = messages(noteMessages);
      toast.success(t.deleted(alone.length), { action: { label: t.undo, onClick: () => restoreNotes(workspaceId, alone) } });
    }
  }
  // A board goes with one press of Delete and no question: said, with its Undo.
  const boards = ids.filter((id) => !quiet.has(id) && nodes[id]?.kind === "kanban");
  if (boards.length > 0) {
    const t = messages(kanbanNodeMessages);
    toast.success(t.boardRemoved(boards.length), { action: { label: t.undo, onClick: () => restoreNotes(workspaceId, boards) } });
  }
  const hosts = ids.filter((id) => canHaveNotes(id));
  if (hosts.length === 0) return;
  // Deferred: changing the scene from inside onChange would re-enter it.
  requestAnimationFrame(() => {
    const api = canvasStore.getState().api;
    const elements = api?.getSceneElementsIncludingDeleted() ?? [];
    // A host brought back meanwhile (an undo) keeps its notes.
    const gone = hosts.filter((id) => !elements.some((e) => e.id === id && !e.isDeleted));
    const leaving = new Set(notesLeavingWith(elements, gone));
    if (!api || leaving.size === 0) return;
    allowRemoval(leaving);
    // Their rows closed, so that no late save of a note's text writes one again once the scene's save has purged it (the host's undo saves it).
    for (const id of leaving) nodesStore.getState().close(id);
    api.updateScene({ elements: withNotesLeft(elements, leaving), captureUpdate: CaptureUpdateAction.NEVER });
  });
}

type Gesture = Pick<AppState, "selectedElementsAreBeingDragged" | "isResizing" | "isRotating">;

const busy = (appState: Gesture) => appState.selectedElementsAreBeingDragged || appState.isResizing || appState.isRotating;

/**
 * Watches the scene on screen, from its onChange, and keeps every note beside
 * its host (src/nodes/note/link.ts): a host dragged, resized, minimized, laid
 * out or brought back by an undo takes its notes along; a note moved by hand
 * keeps its new place. Decided between gestures only (during a drag the note
 * waits, then joins its host), applied a frame later outside the undo history:
 * an undo of the host's move takes the host back, and its notes follow again.
 * An undo of the host's close brings back the notes that left with it (`withNotesRevived`).
 */
export function createNoteWatch() {
  const seen = new Map<string, Rect>();
  const pending = new Map<string, NoteLink>();
  let frame: number | null = null;
  let lastVersion = -1;

  const apply = () => {
    frame = null;
    const api = canvasStore.getState().api;
    if (!api) return;
    const appState = api.getAppState();
    // A gesture began meanwhile: the change that ends it decides again.
    if (busy(appState)) return;
    const current = api.getSceneElementsIncludingDeleted();
    // The notes that left with a host that stands again come back first (relinking skips what is deleted), outside the undo history.
    const back = revivableNotes(current).map((e) => e.id);
    // And a drawing a fold hid shown again once its group is no longer folded, whatever unfolded or removed it (@/canvas/groups).
    const next = withFoldedDrawingsShown(notesClearOfNodes(settleNotes(relinkNotes(withNotesRevived(current), pending))));
    pending.clear();
    if (next === current) return;
    api.updateScene({ elements: next, ...keptActive(appState, next), captureUpdate: CaptureUpdateAction.NEVER });
    // Their rows saved again (the canvas's own sync does too: the same row twice). Their text never left the record.
    for (const id of back) void nodesStore.getState().persist(id).catch((error: unknown) => toastError(messages(canvasMessages).saveFailed, { error }));
  };

  return (elements: readonly ExcalidrawElement[], appState: Gesture, version: number) => {
    if (busy(appState)) {
      lastVersion = -1;
      return;
    }
    // A pan or a pointer move changes nothing here; a gesture's end always looks.
    if (version === lastVersion) return;
    lastVersion = version;
    for (const [id, link] of noteChanges(elements, seen)) pending.set(id, link);
    if (pending.size === 0 && revivableNotes(elements).length === 0 && withFoldedDrawingsShown(notesClearOfNodes(settleNotes(elements))) === elements) return;
    frame ??= requestAnimationFrame(apply);
  };
}

/**
 * A note the user activated (a click in it): its text takes the keyboard, so a
 * note is typed in at the first click, not the second. Once per activation.
 */
export function createNoteActivation() {
  let last: string | null = null;
  return (active: AppState["activeEmbeddable"]) => {
    const id = active?.state === "active" && nodeKindOf(active.element) === "note" ? active.element.id : null;
    if (id === last) return;
    last = id;
    if (!id) return;
    requestAnimationFrame(() => {
      const field = fieldOf(id);
      if (field && !field.contains(document.activeElement)) field.focus({ preventScroll: true });
    });
  };
}
