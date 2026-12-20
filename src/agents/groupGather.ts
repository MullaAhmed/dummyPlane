import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { groupInfoOf, type Rect } from "@/canvas/groups";
import { heldOf } from "@/canvas/nests";
import { nodeKindOf } from "@/canvas/nodeElement";
import { hostOf, isNote, liveHosts, notesOf, standsApart } from "@/nodes/note/link";
import { withNoteBackBeside } from "@/nodes/note/placement";
import { isGroupItem, isKeptOut, withoutKeptOut, type Attachment } from "./attachments";
import { overlap } from "./groupLayout";
import { spawnTreeOf, type ParentOf } from "./spawnLayout";

/**
 * What belongs to a group comes into it, rather than standing under its frame as no member:
 * - a group holds a family (./spawnGroup.ts): an agent's sub-agents, its spawner, are in its group. A family split
 *   (a selection's "Group" that left a sub-agent out, before it took the family in; a sub-agent dragged out) left the
 *   group's Arrange doing nothing at all (./arrange.ts `layable`: a spawn tree reaching out of its frame), and the frame,
 *   grown, stood over the sub-agent left out: nothing moves a node of the group's own block out of its way;
 * - an output or a board of one of its agents under the frame: growth never moves it out of the way either.
 * Not what the user took out of the group (`isKeptOut`: dragged out, "Remove from group"): the group's Arrange moves it
 * out from under the frame instead (./arrange.ts `tidyGroup`). A quick note stays in no frame (it follows its host, which
 * Excalidraw does not do for a frame's child it clips), but stands inside its host's group, beside it: the frame grows to
 * hold it (./frameFit.ts).
 */

/**
 * The live terminals of `elements` in no frame that are of the spawn family of a terminal in the group `frameId`; not one
 * the user took out of the group (`isKeptOut`) unless `keptOutToo`.
 */
export function looseRelatives(elements: readonly ExcalidrawElement[], frameId: string, parentOf: ParentOf, keptOutToo = false): ExcalidrawElement[] {
  const live = elements.filter((e) => !e.isDeleted);
  const members = live.filter((e) => e.frameId === frameId && nodeKindOf(e) === "terminal");
  const family = new Set<string>();
  for (const member of members) {
    if (family.has(member.id)) continue;
    for (const id of spawnTreeOf(elements, parentOf, member.id)?.ids ?? []) family.add(id);
  }
  return live.filter((e) => family.has(e.id) && e.frameId === null && nodeKindOf(e) === "terminal" && (keptOutToo || !isKeptOut(e)));
}

/** The terminals of the group `frameId`: the agents whose outputs and boards belong in it (a Fleet's mission board stays beside it). */
function agentsIn(elements: readonly ExcalidrawElement[], frameId: string): Set<string> {
  return new Set(elements.filter((e) => !e.isDeleted && e.frameId === frameId && nodeKindOf(e) === "terminal").map((e) => e.id));
}

/** Whether `frame` is a group that takes members in: unfolded, not a group of groups. */
export function takesIn(frame: ExcalidrawElement | undefined): frame is ExcalidrawElement {
  const info = frame ? groupInfoOf(frame) : null;
  return frame !== undefined && !frame.isDeleted && info !== null && !info.folded && heldOf(frame).length === 0;
}

const random = () => Math.floor(Math.random() * 2 ** 31);

/** `elements` with each of `joining` (by id, to its frame) a child of that frame, right under it in the order (Excalidraw keeps a frame above its children). */
export function withJoined<T extends ExcalidrawElement>(elements: readonly T[], joining: ReadonlyMap<string, string>): T[] {
  if (joining.size === 0) return [...elements];
  const moved = new Map<string, T[]>();
  const rest: T[] = [];
  for (const e of elements) {
    const frameId = joining.get(e.id);
    if (!frameId) {
      rest.push(e);
      continue;
    }
    const joined = { ...withoutKeptOut(e), frameId, version: e.version + 1, versionNonce: random(), updated: Date.now() } as T;
    moved.set(frameId, [...(moved.get(frameId) ?? []), joined]);
  }
  const placed = new Set<string>();
  const next = rest.flatMap((e) => {
    const children = moved.get(e.id);
    if (!children) return [e];
    placed.add(e.id);
    return [...children, e];
  });
  // A frame not in `elements` (it cannot be: it was read there) leaves its children at the end.
  for (const [frameId, children] of moved) if (!placed.has(frameId)) next.push(...children);
  return next;
}

/**
 * `after`, a change of `before` that grew group frames, with what a grown frame reached of its own (`looseRelatives`
 * of its agents, the outputs and boards of its agents: `itemAnchor`) taken into it: it now covers more of it than it
 * did. Null when it reached none.
 */
export function coveredTakenIn<T extends ExcalidrawElement>(
  before: readonly ExcalidrawElement[],
  after: readonly T[],
  parentOf: ParentOf,
  itemAnchor: (element: ExcalidrawElement) => Attachment | null,
): T[] | null {
  const was = new Map(before.filter((e) => !e.isDeleted).map((e) => [e.id, e]));
  const grew = (frame: ExcalidrawElement) => {
    const then = was.get(frame.id);
    return !then || frame.x < then.x - 0.5 || frame.y < then.y - 0.5 || frame.x + frame.width > then.x + then.width + 0.5 || frame.y + frame.height > then.y + then.height + 0.5;
  };
  const frames = after.filter((e) => takesIn(e) && grew(e));
  if (frames.length === 0) return null;
  const joining = new Map<string, string>();
  const reached = (e: ExcalidrawElement, frame: ExcalidrawElement) => {
    const then = was.get(frame.id);
    return overlap(e, frame) > (then ? overlap(was.get(e.id) ?? e, then) : 0) + 1;
  };
  for (const frame of frames) {
    // A frame that grew, not one just made: what a new group holds, its maker decides (a family's leaves a Fleet's mission out).
    if (!was.has(frame.id)) continue;
    const memberIds = agentsIn(after, frame.id);
    for (const relative of looseRelatives(after, frame.id, parentOf)) if (!joining.has(relative.id) && reached(relative, frame)) joining.set(relative.id, frame.id);
    for (const e of after) {
      if (e.isDeleted || e.frameId !== null || e.locked || isKeptOut(e) || joining.has(e.id) || !isGroupItem(e)) continue;
      const attachment = itemAnchor(e);
      if (attachment && !attachment.beside && memberIds.has(attachment.anchor) && reached(e, frame)) joining.set(e.id, frame.id);
    }
  }
  return joining.size > 0 ? withJoined(after, joining) : null;
}

/**
 * For a group's Arrange (./arrange.ts), before its layout: `elements` with what belongs to the groups `frameIds` and
 * stands outside or under them gathered in, and the ids that changed:
 * - the loose sub-agents and spawners of their agents join them (`looseRelatives`): the layout then lays the family
 *   out in the group, where it else left the whole group alone;
 * - an output or a board of their agents in no frame that the frame covers joins it: standing under the frame, it is
 *   in the group to the eye (one outside the frame is `strandedTakenIn`'s); one the user took out (`isKeptOut`) stays
 *   out, and the layout moves it out from under the frame;
 * - a quick note of their agents left apart from its host (`standsApart`: pushed off, left behind, or under all its host
 *   made, where a family's layout once put it) goes back beside
 *   it, as its "Back beside" puts it: the layout lays a note out with its host, and one far off made a column as wide
 *   as the canvas.
 * Not a locked item (the user pinned it). Null when nothing changes.
 */
export function gatheredForArrange(
  elements: readonly ExcalidrawElement[],
  frameIds: readonly string[],
  parentOf: ParentOf,
  itemAnchor: (element: ExcalidrawElement) => Attachment | null,
): { elements: ExcalidrawElement[]; changed: Set<string> } | null {
  const byId = new Map(elements.filter((e) => !e.isDeleted).map((e) => [e.id, e]));
  const frames = frameIds.map((id) => byId.get(id)).filter(takesIn);
  if (frames.length === 0) return null;
  const joining = new Map<string, string>();
  for (const frame of frames) {
    for (const relative of looseRelatives(elements, frame.id, parentOf)) if (!joining.has(relative.id) && !relative.locked) joining.set(relative.id, frame.id);
  }
  let next: ExcalidrawElement[] = withJoined(elements, joining);
  for (const frame of frames) {
    const memberIds = agentsIn(next, frame.id);
    const items = new Map<string, string>();
    for (const e of next) {
      if (e.isDeleted || e.frameId !== null || e.locked || isKeptOut(e) || !isGroupItem(e)) continue;
      const attachment = itemAnchor(e);
      if (attachment && !attachment.beside && memberIds.has(attachment.anchor) && overlap(e, frame) > 0) items.set(e.id, frame.id);
    }
    for (const [id, frameId] of items) joining.set(id, frameId);
    next = withJoined(next, items);
  }
  const changed = new Set(joining.keys());
  // The notes left apart from the group's agents, back beside them.
  const inFrames = new Set(frames.map((f) => f.id));
  const noted = withNotesBack(next, new Set([...liveHosts(next).values()].flatMap((host) => (host.frameId && inFrames.has(host.frameId) ? [host.id] : []))));
  next = noted.elements;
  for (const id of noted.changed) changed.add(id);
  return changed.size > 0 ? { elements: next, changed } : null;
}

/** `elements` with each quick note of `hostIds` that stands apart from its host (`standsApart`) back beside it, as its "Back beside" puts it, and the notes moved; not one the user locked. */
export function withNotesBack(elements: readonly ExcalidrawElement[], hostIds: ReadonlySet<string>): { elements: ExcalidrawElement[]; changed: Set<string> } {
  let next = [...elements];
  const changed = new Set<string>();
  const hosts = liveHosts(next);
  for (const note of next.filter((e) => isNote(e) && !e.locked)) {
    const host = hostOf(note, hosts);
    if (!host || !hostIds.has(host.id)) continue;
    const siblings: Rect[] = notesOf(next, host.id).filter((n) => n.id !== note.id);
    if (!standsApart(note, host, siblings)) continue;
    // Beside its host among its host's notes alone: the layout moves the rest, its grid making room for the note in the
    // host's place. Among them all, a packed grid would put it above or left of its host, and the grid would keep it there.
    const ownIds = new Set([host.id, ...notesOf(next, host.id).map((n) => n.id)]);
    const own = next.filter((e) => ownIds.has(e.id));
    const placed = withNoteBackBeside(own, note.id)?.find((e) => e.id === note.id);
    if (!placed) continue;
    next = next.map((e) => (e.id === note.id ? placed : e));
    changed.add(note.id);
  }
  return { elements: next, changed };
}

/**
 * The nodes a drag (`before` to `after`) left in no frame with their middle inside a group's frame, and that group (the
 * topmost, as `groupAt` reads it): Excalidraw decides a drop by where the pointer is, so a terminal dragged by its header
 * and let go with the pointer above the frame's top line left the group while its body stood in it, under the label, as
 * no member. What stands in the frame to the eye is in the group: it joins it. Not one that did not move, a quick note
 * (it stays beside its host), a Fleet (linked to groups, never in one), nor what `excluded` names (a mission's Manager).
 */
export function droppedInto(before: readonly ExcalidrawElement[], after: readonly ExcalidrawElement[], excluded: (id: string) => boolean = () => false): Map<string, string> {
  const was = new Map(before.filter((e) => !e.isDeleted).map((e) => [e.id, e]));
  const frames = after.filter(takesIn);
  const landed = new Map<string, string>();
  if (frames.length === 0) return landed;
  for (const e of after) {
    if (e.isDeleted || e.frameId !== null || e.locked || excluded(e.id)) continue;
    const kind = nodeKindOf(e);
    if (kind === null || kind === "note" || kind === "fleet") continue;
    const then = was.get(e.id);
    if (!then || (Math.abs(then.x - e.x) <= 0.5 && Math.abs(then.y - e.y) <= 0.5)) continue;
    const middle = { x: e.x + e.width / 2, y: e.y + e.height / 2 };
    for (let i = frames.length - 1; i >= 0; i--) {
      const f = frames[i];
      if (middle.x >= f.x && middle.x <= f.x + f.width && middle.y >= f.y && middle.y <= f.y + f.height) {
        landed.set(e.id, f.id);
        break;
      }
    }
  }
  return landed;
}

/**
 * What stands under a group's frame, its middle inside it, and belongs to it, though no member: a loose sub-agent or
 * spawner of one of its agents (`looseRelatives`), an output or a board of one of its agents. It is in the group to the
 * eye, and nothing would ever move it out of the frame's way: it joins (the user's "Throne of Glass" kept Celaena, a
 * sub-agent of Cyborg's, on its frame's top edge as no member). By id, the group it joins. Not a locked one.
 */
export function standingInside(elements: readonly ExcalidrawElement[], parentOf: ParentOf, itemAnchor: (element: ExcalidrawElement) => Attachment | null): Map<string, string> {
  const joining = new Map<string, string>();
  const inside = (e: ExcalidrawElement, f: ExcalidrawElement) => {
    const x = e.x + e.width / 2;
    const y = e.y + e.height / 2;
    return x >= f.x && x <= f.x + f.width && y >= f.y && y <= f.y + f.height;
  };
  for (const frame of elements.filter(takesIn)) {
    for (const relative of looseRelatives(elements, frame.id, parentOf)) if (!relative.locked && !joining.has(relative.id) && inside(relative, frame)) joining.set(relative.id, frame.id);
    const agents = agentsIn(elements, frame.id);
    for (const e of elements) {
      if (e.isDeleted || e.frameId !== null || e.locked || isKeptOut(e) || joining.has(e.id) || !isGroupItem(e)) continue;
      const attachment = itemAnchor(e);
      if (attachment && !attachment.beside && agents.has(attachment.anchor) && inside(e, frame)) joining.set(e.id, frame.id);
    }
  }
  return joining;
}
