import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { stretched } from "@/agents/groupLayout";
import type { Rect } from "@/canvas/groups";
import { nestLinkOf } from "@/canvas/nests";
import { nodeKindOf } from "@/canvas/nodeElement";
import { TIMELINE_ROOM } from "@/canvas/overlay/timeline";
import { AGENT_NOTE, changed, hostOf, isNote, isNoteAway, linkFor, liveHosts, nearestFree, NOTE_GAP, notesOf, overlaps, spotBeside, withNoteLink } from "./link";

/** The host a note is placed beside: where it stands, and the group it is in. */
type NoteHost = Rect & { id: string; frameId?: string | null };

/**
 * What a new note must not cover: every node and frame, and the frieze of steps
 * under a terminal or a Fleet. Not the frame of its host's group, nor the nest
 * around that group (src/canvas/nests.ts): a note of an agent in a group stands
 * in that group, beside it, and the frame grows to hold it (src/agents/frameFit.ts).
 * Another group's frame counts: a note never goes into a group not its host's.
 */
function blockersOf(elements: readonly ExcalidrawElement[], ignore: ReadonlySet<string>, host: NoteHost): Rect[] {
  const frame = host.frameId ? elements.find((e) => e.id === host.frameId && !e.isDeleted) : undefined;
  const own = new Set([frame?.id, nestLinkOf(frame)].filter((id): id is string => typeof id === "string"));
  return elements
    .filter((e) => !e.isDeleted && !ignore.has(e.id) && !own.has(e.id) && (nodeKindOf(e) !== null || e.type === "frame"))
    .map((e) => {
      const kind = nodeKindOf(e);
      const frieze = kind === "terminal" || kind === "fleet" ? TIMELINE_ROOM : 0;
      return { x: e.x, y: e.y, width: e.width, height: e.height + frieze };
    });
}

/** `blockersOf`, NOTE_GAP around each. */
const obstaclesOf = (elements: readonly ExcalidrawElement[], ignore: ReadonlySet<string>, host: NoteHost): Rect[] =>
  blockersOf(elements, ignore, host).map((r) => ({ x: r.x - NOTE_GAP, y: r.y - NOTE_GAP, width: r.width + 2 * NOTE_GAP, height: r.height + 2 * NOTE_GAP }));

/** How far from beside its host a note may be moved to clear a lane: about a screen and a half; farther, it stays where it would be. */
const NEAR = 1600;

/**
 * Where a new note of `size` goes beside `host`: right of it, its top level
 * with the host's, or under the last of the host's notes already in that
 * column, so a host's notes stack. When that covers something (another node,
 * another group's frame), the nearest free spot instead: right of or under an
 * obstacle's edge, left or above costing double, so it stays close. What
 * `ignore` names is not in the way: a layout moves it afterwards. A note that
 * would stand under `avoid` (an occupied lane, agents/laneCover.ts), cut by the
 * Agents panel, goes to the nearest spot left of it instead, below its host
 * when there is no room beside it; where there is none left of the lane at
 * all, it stands as it would have (audit 3 F-20).
 *
 * A host in a group: its note stands in the group (its frame is no obstacle,
 * and grows to hold it: src/agents/frameFit.ts), and beside it, never away
 * (`isNoteAway`): in a packed grid, whose cell right of the host is another
 * member's, the nearest free spot beside the host (`spotBeside`: above it, or
 * left of it), not past the next column, where the frame would hold it far from its host.
 */
export function newNoteRect(
  elements: readonly ExcalidrawElement[],
  host: NoteHost,
  size: { width: number; height: number },
  ignore: ReadonlySet<string> = new Set(),
  avoid: readonly Rect[] = [],
): Rect {
  const rect = freeNoteRect(elements, host, size, ignore, avoid);
  if (!host.frameId || !isNoteAway(rect, host)) return rect;
  return spotBeside(size, host, [...blockersOf(elements, new Set([...ignore, host.id]), host), ...avoid]) ?? rect;
}

/** `newNoteRect` but for the group's rule: right of the host, or the nearest free spot, however far. */
function freeNoteRect(
  elements: readonly ExcalidrawElement[],
  host: NoteHost,
  size: { width: number; height: number },
  ignore: ReadonlySet<string>,
  avoid: readonly Rect[],
): Rect {
  const right = host.x + host.width;
  const column = notesOf(elements, host.id).filter((n) => n.x >= right);
  const top = column.length > 0 ? Math.max(...column.map((n) => n.y + n.height)) + NOTE_GAP : host.y;
  const wanted: Rect = { x: right + NOTE_GAP, y: top, width: size.width, height: size.height };
  const obstacles = obstaclesOf(elements, ignore, host);
  const met = avoid.filter((box) => overlaps(wanted, box));
  if (met.length > 0) {
    // The lane's band runs right of its edge at any height: the way out is to its left.
    const bands = met.map((box) => stretched({ ...box, x: box.x - NOTE_GAP, width: box.width + NOTE_GAP }));
    // Under its host, not above it: a column of notes reads downward.
    const clear = nearestFree(wanted, size, [...obstacles, ...bands], 4);
    const near = clear !== undefined && Math.abs(clear.x - wanted.x) <= NEAR && Math.abs(clear.y - wanted.y) <= NEAR;
    if (clear && near && met.every((box) => clear.x + clear.width + NOTE_GAP <= box.x)) return clear;
  }
  return nearestFree(wanted, size, obstacles) ?? { ...wanted, x: Math.max(wanted.x, ...obstacles.map((o) => o.x + o.width)) };
}

/**
 * The scene with the note `noteId` standing beside `hostId` (a live terminal or Fleet) from now on: the user linked it
 * to that agent. Its link names the new host, and it goes where a new note of that host would (`newNoteRect`), as
 * "Back beside" puts one; an agent's own quick note (`agentNote`) becomes a plain note there, so neither agent's
 * quick_note writes over it. Null when the note or the host is not live, or the note is the host's already.
 */
export function withNoteRehosted<T extends ExcalidrawElement>(elements: readonly T[], noteId: string, hostId: string, avoid: readonly Rect[] = []): readonly T[] | null {
  const note = elements.find((e) => e.id === noteId && isNote(e));
  const host = liveHosts(elements).get(hostId);
  if (!note || !host || hostOf(note, liveHosts(elements))?.id === hostId) return null;
  const rest = elements.filter((e) => e.id !== noteId);
  const rect = newNoteRect(rest, host, { width: note.width, height: note.height }, new Set(), avoid);
  const { [AGENT_NOTE]: _mark, ...data } = note.customData ?? {};
  return elements.map((e) => (e.id === noteId ? changed(e, { x: rect.x, y: rect.y, customData: withNoteLink(data, linkFor(host.id, rect, host)) } as Partial<T>) : e));
}

/**
 * The scene with the note `noteId` back beside its host: where a new note of
 * its size would go (`newNoteRect`, in its host's group when it has one), or,
 * when even that is away from the host (behind a long column), the free spot
 * nearest the host. Its link is kept from there. Null when it has no live host,
 * or already stands there. A group's frame that no longer holds it is the
 * caller's to grow (src/agents/groupRoom.ts `withFramesHolding`).
 */
export function withNoteBackBeside<T extends ExcalidrawElement>(elements: readonly T[], noteId: string, avoid: readonly Rect[] = []): readonly T[] | null {
  const note = elements.find((e) => e.id === noteId && isNote(e));
  const host = note && hostOf(note, liveHosts(elements));
  if (!note || !host) return null;
  const rest = elements.filter((e) => e.id !== noteId);
  let rect = newNoteRect(rest, host, { width: note.width, height: note.height }, new Set(), avoid);
  if (isNoteAway(rect, host)) {
    const others = rest.filter((e) => !e.isDeleted && e.id !== host.id && nodeKindOf(e) !== null);
    rect = spotBeside(note, host, [...others, ...avoid]) ?? rect;
  }
  if (Math.abs(rect.x - note.x) <= 0.5 && Math.abs(rect.y - note.y) <= 0.5) return null;
  const link = linkFor(host.id, rect, host);
  return elements.map((e) => (e.id === noteId ? changed(e, { x: rect.x, y: rect.y, customData: withNoteLink(e.customData, link) } as Partial<T>) : e));
}
