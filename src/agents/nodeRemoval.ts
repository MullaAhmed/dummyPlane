import type { ExcalidrawArrowElement, ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { canvasMessages } from "@/canvas/messages";
import { allowRemoval } from "@/canvas/removalGuard";
import { browsersLeavingWith, withBrowsersRevived } from "@/nodes/browser/link";
import { revivableNotes, withNotesRevived } from "@/nodes/note/link";
import { messages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { nodesStore } from "@/store/nodes";
import { sceneAccess } from "./sceneAccess";
import { isWire } from "./wires";

/**
 * Taking nodes off a workspace's canvas, and back, for a tool of an agent (delete_board; `docs`: plan "board and node
 * tools"): the nodes' elements and the wires (`isWire`) bound to them are marked deleted in one scene write, on screen or
 * stored, and `restore` brings back those still deleted. Generalised from `deleteNote` and `restoreNotes`
 * (`@/nodes/note/notes`), which stay as they are. For a terminal only once its process ended (close_agent stops it,
 * waits, then takes it off: `@/mcp/closeOwnAgent`): a restore brings back its node, never its process.
 */

/**
 * The quick notes and boards `removeNodes` took off: `onNodesGone` (`@/nodes/note/notes`) offers a note with text back in a
 * toast of its own, which an agent's change, already told once with an Undo, must not double. Whoever skips an id
 * deletes it from the set. Only notes are listed: no other node has such a toast, and only on screen: a stored canvas
 * has no `onNodesGone` to consume an id. The notes of a host that went (`removeNodes` of an agent) are not listed: they
 * leave with it, marked (`withNotesLeft`), and `restore` brings them back off screen, the note watch on screen.
 */
export const quietlyRemoved = new Set<string>();

/** How a restore ended: some node is back; none was left to bring back; the canvas is not loaded. */
export type Restored = "back" | "already" | "no-canvas";

export interface NodeRemoval {
  /** The nodes that went, those that stood live. */
  ids: readonly string[];
  /**
   * Brings back the nodes still deleted, and each wire of theirs whose other end stands live; then saves their rows
   * (`persist`), which off screen no canvas does. A node the user brought back since is left as it is.
   */
  restore: () => Restored;
}

const random = () => Math.floor(Math.random() * 2 ** 31);

const withDeleted = (element: ExcalidrawElement, isDeleted: boolean): ExcalidrawElement => ({ ...element, isDeleted, version: element.version + 1, versionNonce: random(), updated: Date.now() });

/** The ids an arrow is bound to at its ends. */
const endsOf = (arrow: ExcalidrawElement): string[] => {
  const { startBinding, endBinding } = arrow as ExcalidrawArrowElement;
  return [startBinding?.elementId, endBinding?.elementId].filter((id): id is string => typeof id === "string");
};

/**
 * `elements` with each of the wires `wireIds` that stands live listed again on its ends, those that do not list it: the
 * upkeep strips a deleted wire off the live ends' lists of what is bound to them, so a wire brought back is listed again
 * (Excalidraw moves only the arrows an element lists). The array itself when every list is right.
 */
export function withWiresListed(elements: readonly ExcalidrawElement[], wireIds: readonly string[]): readonly ExcalidrawElement[] {
  const listed = new Map<string, string[]>();
  for (const wire of elements) {
    if (wire.isDeleted || !wireIds.includes(wire.id)) continue;
    for (const end of endsOf(wire)) listed.set(end, [...(listed.get(end) ?? []), wire.id]);
  }
  if (listed.size === 0) return elements;
  let changed = false;
  const next = elements.map((e) => {
    const wanted = (listed.get(e.id) ?? []).filter((wireId) => !e.boundElements?.some((b) => b.id === wireId));
    if (wanted.length === 0) return e;
    changed = true;
    return { ...e, boundElements: [...(e.boundElements ?? []), ...wanted.map((id) => ({ id, type: "arrow" as const }))], version: e.version + 1, versionNonce: random(), updated: Date.now() };
  });
  return changed ? next : elements;
}

/** What leaves with the nodes `ids`. A function of its own: its callbacks hold the scene's elements, and `restore`, kept by an Undo, must not. */
function leavingWith(elements: readonly ExcalidrawElement[], ids: readonly string[]) {
  const gone = [...new Set(ids)].filter((id) => elements.some((e) => e.id === id && !e.isDeleted));
  if (gone.length === 0) return null;
  const nodes = new Set(gone);
  // The wires only (`isWire`): an arrow the user drew by hand stays, as it does when the user deletes a node.
  const wires = elements.filter((e) => !e.isDeleted && e.type === "arrow" && isWire(e) && endsOf(e).some((id) => nodes.has(id))).map((e) => e.id);
  const out = new Set([...gone, ...wires]);
  return { gone, wires, out };
}

/**
 * Takes the nodes `ids` off the canvas of `workspaceId` in one scene write (one undo step on screen), their elements and the
 * wires bound to them marked deleted, `allowRemoval` first. Their rows are closed, so that no late change saves one again
 * (on screen the canvas closes them too). `undoable` false: neither this nor its restore is a step of the undo history of the
 * person at the PC, who did not do it. Null when the canvas is not loaded or none of them stands live: nothing was done.
 */
export function removeNodes(workspaceId: string, ids: readonly string[], how?: { undoable?: boolean }): NodeRemoval | null {
  const scene = sceneAccess(workspaceId);
  if (!scene) return null;
  const elements = scene.elements();
  const leaving = leavingWith(elements, ids);
  if (!leaving) return null;
  const { gone, wires, out } = leaving;

  // The canvas on screen spends the pass as they leave; off screen it would wait, and let one go unasked later.
  if (scene.shown) allowRemoval(gone);
  if (scene.shown) for (const id of gone) if (["note", "kanban"].includes(nodesStore.getState().nodes[id]?.kind ?? "")) quietlyRemoved.add(id);
  scene.write(elements.map((e) => (out.has(e.id) ? withDeleted(e, true) : e)), how);
  for (const id of gone) nodesStore.getState().close(id);

  const restore = (): Restored => {
    const now = sceneAccess(workspaceId);
    if (!now) return "no-canvas";
    const current = now.elements();
    const byId = new Map(current.map((e) => [e.id, e]));
    const isGone = (id: string) => byId.get(id)?.isDeleted === true;
    const back = new Set(gone.filter(isGone));
    if (back.size === 0) return "already";
    // A note that stands again is no quiet removal any more: the user's own delete of it gets its toast.
    for (const id of back) quietlyRemoved.delete(id);
    const stands = (id: string) => (byId.has(id) && !isGone(id)) || back.has(id);
    // A wire comes back when every end it names stands: one whose other end is gone for good stays deleted.
    const wiresBack = wires.filter((id) => {
      const wire = byId.get(id);
      return wire !== undefined && wire.isDeleted && endsOf(wire).length === 2 && endsOf(wire).every(stands);
    });
    const restored = new Set([...back, ...wiresBack]);
    const brought = withWiresListed(current.map((e) => (restored.has(e.id) ? withDeleted(e, false) : e)), wiresBack);
    // The notes that left with a host (`removeFromStoredScene`, off screen) come back with it: no note watch runs there. On screen the
    // watch brings them back outside the undo history, as it does the user's own Undo.
    const notes = now.shown ? [] : revivableNotes(brought).map((e) => e.id);
    // So do the browsers that left with a chat.
    const whole = now.shown ? brought : withBrowsersRevived(withNotesRevived(brought));
    const revived = new Set(whole.filter((e) => !e.isDeleted && byId.get(e.id)?.isDeleted).map((e) => e.id));
    const browsers = now.shown ? [] : browsersLeavingWith(whole, back, nodesStore.getState().nodes).filter((id) => revived.has(id));
    now.write([...whole], how);
    // Off screen, no canvas brings their rows back; on screen it does, and the second save is the same row.
    for (const id of [...back, ...notes, ...browsers]) void nodesStore.getState().persist(id).catch((error: unknown) => toastError(messages(canvasMessages).saveFailed, { error }));
    return "back";
  };

  return { ids: gone, restore };
}
