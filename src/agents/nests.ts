import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { createGroupFrame, groupInfoOf, type Rect, type SceneFrame } from "@/canvas/groups";
import { heldOf, isDissolved, nestFrameAround, nestLinkOf, nestsOf, withDissolved, withHeld, withNestLink } from "@/canvas/nests";
import { PANTHEONS } from "./names";
import { rerouteWires } from "./wires";

/**
 * Nests (src/canvas/nests.ts): a group around groups. Its frame is no Excalidraw parent of theirs (frames never nest):
 * dummyPlane keeps it, here, by one rule run after every change of the scene on screen (./nestWatch.ts) and every
 * write that grows a group (./groupRoom.ts, ./arrange.ts): the parent fits its inner groups, the grid's padding
 * around them, as they grow, shrink or move; it goes when fewer than two are left; it holds nothing of its own (what
 * Excalidraw drops in its padding is let go, where it stands). Its frame stands behind theirs, so a drop on an inner
 * group joins that group. Moved itself (a drag of its name, the arrow keys, an undo), it takes its inner groups along.
 */

const random = () => Math.floor(Math.random() * 2 ** 31);

/** `element` with `fields`, its version bumped as Excalidraw's newElementWith does (tests cannot load Excalidraw). */
function changed<T extends ExcalidrawElement>(element: T, fields: Partial<ExcalidrawElement>): T {
  return { ...element, ...fields, version: element.version + 1, versionNonce: random(), updated: Date.now() } as T;
}

const rectOf = (e: Rect): Rect => ({ x: e.x, y: e.y, width: e.width, height: e.height });
const differs = (a: Rect, b: Rect) => Math.abs(a.x - b.x) > 0.5 || Math.abs(a.y - b.y) > 0.5 || Math.abs(a.width - b.width) > 0.5 || Math.abs(a.height - b.height) > 0.5;
const sameIds = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((id, i) => id === b[i]);

/**
 * `elements` with every nest kept to its rule (see the top of this file): its frame fitted around its live inner
 * groups, its list of them up to date (a group only deleted stays listed); gone when fewer than two are left; no link
 * left to a parent that does not agree; nothing in its own frame. The scene itself when it all holds already.
 *
 * A nest gone that way is only marked gone (`isDissolved`), its list and its last group's link kept: when two of its
 * groups stand again (an undo of the Delete that took one, this rule running out of the undo history), it comes back
 * around them. So does one the user deleted, by undo: a link to a parent deleted is kept, and a nest is live again as
 * soon as its frame is. A link goes for good when its parent left the scene (not saved, gone at the next load) or
 * does not list it (a copy).
 */
export function withNestsKept<T extends ExcalidrawElement>(elements: readonly T[]): readonly T[] {
  const nests = nestsOf(elements);
  const fields = new Map<string, Partial<ExcalidrawElement>>();
  const add = (id: string, more: Partial<ExcalidrawElement>) => fields.set(id, { ...fields.get(id), ...more });
  const all = new Map(elements.map((e) => [e.id, e]));
  const byId = new Map(elements.filter((e) => !e.isDeleted).map((e) => [e.id, e]));
  for (const [nestId, children] of nests) {
    const nest = byId.get(nestId)!;
    if (children.length < 2) {
      add(nestId, { isDeleted: true, customData: withDissolved(nest.customData, true) });
      continue;
    }
    // Its list keeps a group only deleted (an undo brings it back, listed), and drops one that left the scene or links elsewhere.
    const listed = heldOf(nest).filter((id) => {
      const child = all.get(id);
      return child !== undefined && groupInfoOf(child) !== null && nestLinkOf(child) === nestId;
    });
    if (!sameIds(heldOf(nest), listed)) add(nestId, { customData: withHeld(nest.customData, listed) });
    const fit = nestFrameAround(children);
    if (differs(nest, fit)) add(nestId, fit);
  }
  // A nest this rule dissolved, two of its groups back: around them again.
  for (const e of elements) {
    if (!e.isDeleted || !isDissolved(e)) continue;
    const back = heldOf(e)
      .map((id) => byId.get(id))
      .filter((c): c is T => c !== undefined && groupInfoOf(c) !== null && nestLinkOf(c) === e.id && heldOf(c).length === 0);
    if (back.length < 2) continue;
    add(e.id, { isDeleted: false, customData: withDissolved(e.customData, false), ...nestFrameAround(back) });
  }
  for (const e of byId.values()) {
    const link = nestLinkOf(e);
    const parent = link ? all.get(link) : undefined;
    // An inner group whose parent left the scene, or does not list it (a copy): on its own. One whose parent is only
    // deleted keeps its link, for an undo.
    if (link && (!parent || !heldOf(parent).includes(e.id))) add(e.id, { customData: withNestLink(e.customData, null) });
    // A nest holds nothing of its own: what Excalidraw dropped in its padding stays where it is, in no frame.
    if (e.frameId && nests.has(e.frameId)) add(e.id, { frameId: null });
  }
  if (fields.size === 0) return elements;
  return elements.map((e) => {
    const more = fields.get(e.id);
    return more ? changed(e, more) : e;
  });
}

/** An inner group and what its frame holds, moved by (dx, dy). */
function shifted<T extends ExcalidrawElement>(elements: readonly T[], frameId: string, dx: number, dy: number, moved: Set<string>): readonly T[] {
  return elements.map((e) => {
    if (e.isDeleted || (e.id !== frameId && e.frameId !== frameId)) return e;
    moved.add(e.id);
    return changed(e, { x: e.x + dx, y: e.y + dy });
  });
}

/**
 * `elements` with the inner groups of each nest that moved since `seen` (where things stood at the last look) moved
 * along by as much, those already moved with it (selected with it) by what they still lack: once each. A nest moved
 * by its own name (a drag, the arrow keys, an undo of either) takes its groups along. A nest that only grew or shrank
 * (its groups moved) is not followed: `withNestsKept` fits it again. Their wires routed again. The scene itself when
 * no nest moved.
 */
export function withNestsFollowed<T extends ExcalidrawElement>(elements: readonly T[], seen: ReadonlyMap<string, Rect>): readonly T[] {
  let next = elements;
  const moved = new Set<string>();
  for (const [nestId, children] of nestsOf(elements)) {
    const nest = elements.find((e) => e.id === nestId)!;
    const before = seen.get(nestId);
    if (!before || Math.abs(nest.width - before.width) > 0.5 || Math.abs(nest.height - before.height) > 0.5) continue;
    const dx = nest.x - before.x;
    const dy = nest.y - before.y;
    if (Math.abs(dx) <= 0.5 && Math.abs(dy) <= 0.5) continue;
    for (const child of children) {
      const was = seen.get(child.id);
      if (!was) continue;
      const [mx, my] = [dx - (child.x - was.x), dy - (child.y - was.y)];
      if (Math.abs(mx) > 0.5 || Math.abs(my) > 0.5) next = shifted(next, child.id, mx, my, moved);
    }
  }
  return moved.size === 0 ? elements : (rerouteWires(next, moved) as readonly T[]);
}

/** Where each nest and each of its inner groups stands: what `withNestsFollowed` compares the next change with. */
export function nestPlaces(elements: readonly ExcalidrawElement[]): Map<string, Rect> {
  const places = new Map<string, Rect>();
  for (const [nestId, children] of nestsOf(elements)) {
    const nest = elements.find((e) => e.id === nestId);
    if (nest) places.set(nestId, rectOf(nest));
    for (const child of children) places.set(child.id, rectOf(child));
  }
  return places;
}

/**
 * `elements` with a nest of `pantheon` made around the group frames `groupIds` (a grouping `groupingOf` lets
 * through), named after it, and the nest's frame: fitted around them, standing behind them (inserted before the first
 * of them: a drop on an inner group joins that group, Excalidraw's topmost frame under the pointer). Nothing moves.
 */
export function withNewNest(elements: readonly ExcalidrawElement[], groupIds: readonly string[], pantheon: string): { elements: ExcalidrawElement[]; frame: ExcalidrawElement } {
  const name = PANTHEONS.find((p) => p.id === pantheon)?.label ?? pantheon;
  const children = elements.filter((e) => !e.isDeleted && groupIds.includes(e.id));
  const created = createGroupFrame(nestFrameAround(children), name, { role: "general", pantheon }) as unknown as ExcalidrawElement;
  const frame = { ...created, customData: withHeld(created.customData, children.map((c) => c.id)) } as ExcalidrawElement;
  const linked = elements.map((e) => (groupIds.includes(e.id) && !e.isDeleted ? changed(e, { customData: withNestLink(e.customData, frame.id) }) : e));
  const first = linked.findIndex((e) => groupIds.includes(e.id) && !e.isDeleted);
  return { elements: [...linked.slice(0, first), frame, ...linked.slice(first)], frame };
}

/** The terminals of a group, a nest's being those of its inner groups: what its Pause, Resume and Close act on. */
export function nestedMemberIds(elements: readonly ExcalidrawElement[], frames: readonly SceneFrame[], groupId: string): string[] {
  const inner = nestsOf(elements).get(groupId);
  const ids = inner ? inner.map((c) => c.id) : [groupId];
  return ids.flatMap((id) => frames.find((f) => f.id === id)?.memberIds ?? []);
}
