import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { messages } from "@/i18n";
import { editMessages } from "@/mcp/editMessages";
import type { UndoOutcome } from "./agentChanges";
import { sceneAccess } from "./sceneAccess";

/**
 * The Undo of one write to a workspace's scene (`SceneAccess.write`): drawings, groups and arrange use it
 * (`@/agents/agentChanges` runs it once). It puts back only what still stands as the agent left it, and never undoes
 * a later change: each element the write changed goes back to what it was, but only while its `version` is still the one
 * the write left; an element the write added is marked deleted, if it is unchanged since.
 *
 * Call `sceneUndo` right after the write: what the scene holds then is what "as the agent left it" means (Excalidraw
 * and the stored scene both settle some fields as they take a write in).
 */

/** What the write did to one element. */
interface Change {
  id: string;
  /** A copy of the element as it was before the write; null when the write added it. */
  before: ExcalidrawElement | null;
  /** The version and nonce the scene gave it right after the write; null when the write took it out of the scene. */
  left: { version: number; nonce: number } | null;
}

/** The same element: one object, or the same version with every field the same (a patch that left the version alone still counts as a change). */
function sameElement(a: ExcalidrawElement, b: ExcalidrawElement): boolean {
  if (a === b) return true;
  if (a.version !== b.version || a.versionNonce !== b.versionNonce) return false;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  return [...keys].every((key) => (a as unknown as Record<string, unknown>)[key] === (b as unknown as Record<string, unknown>)[key]);
}

/** `element` changed by `patch`, as a newer version of itself: the scene and its renderer take it for a change. */
const revised = (element: ExcalidrawElement, fields: Partial<ExcalidrawElement>): ExcalidrawElement =>
  ({ ...element, ...fields, version: element.version + 1, versionNonce: Math.floor(Math.random() * 2 ** 31), updated: Date.now() }) as ExcalidrawElement;

/**
 * The Undo of the write that turned `before` into `after` (the scenes' elements, deleted ones included).
 * Elements the write passed through untouched are none of its business. Returns `{ done: true }` when everything
 * went back, else which part stayed and why; it writes once, and not at all when there is nothing to put back.
 * `settle`, when given, finishes the scene put back in that same write (delete_group lists the wires it brings back on
 * their ends again: `withWiresListed`, ./nodeRemoval.ts).
 */
export function sceneUndo(
  workspaceId: string,
  before: readonly ExcalidrawElement[],
  after: readonly ExcalidrawElement[],
  settle?: (elements: readonly ExcalidrawElement[]) => readonly ExcalidrawElement[],
): () => UndoOutcome {
  // The numbers of what the scene holds now, not of the objects the caller handed over: Excalidraw may change those in place.
  const live = new Map((sceneAccess(workspaceId)?.elements() ?? after).map((element) => [element.id, element]));
  const was = new Map(before.map((element) => [element.id, element]));
  const changes: Change[] = [];
  const kept = new Set<string>();
  for (const element of after) {
    kept.add(element.id);
    const old = was.get(element.id);
    if (old && sameElement(old, element)) continue;
    const now = live.get(element.id) ?? element;
    changes.push({ id: element.id, before: old ? { ...old } : null, left: { version: now.version, nonce: now.versionNonce } });
  }
  // Out of the array altogether: the write took it away.
  for (const old of before) if (!kept.has(old.id)) changes.push({ id: old.id, before: { ...old }, left: null });

  return () => {
    const t = messages(editMessages).sceneUndo;
    if (changes.length === 0) return { done: true };
    const scene = sceneAccess(workspaceId);
    if (!scene) return { done: false, why: t.gone };
    const current = scene.elements();
    const byId = new Map(current.map((element) => [element.id, element]));
    const patched = new Map<string, ExcalidrawElement>();
    const brought: ExcalidrawElement[] = [];
    let stayed = 0;
    for (const { id, before: old, left } of changes) {
      const now = byId.get(id);
      if (!left) {
        // Taken out by the write: back, unless it is back already.
        if (!now && old) brought.push(revised(old, {}));
        continue;
      }
      // Gone from the scene since: nothing of an added element to take away, but a changed one was removed by someone else.
      if (!now) {
        if (old) stayed++;
        continue;
      }
      if (now.version !== left.version || now.versionNonce !== left.nonce) {
        stayed++;
        continue;
      }
      patched.set(id, revised(now, old ?? { isDeleted: true }));
    }
    if (patched.size > 0 || brought.length > 0) {
      const back = [...current.map((element) => patched.get(element.id) ?? element), ...brought];
      scene.write(settle ? [...settle(back)] : back);
    }
    return stayed === 0 ? { done: true } : { done: false, why: t.kept(stayed) };
  };
}
