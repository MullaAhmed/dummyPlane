import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { Rect } from "@/canvas/groups";
import { nodeKindOf, type NodeKind } from "@/canvas/nodeElement";
import { isFoldedIn } from "@/canvas/strips";

/**
 * A quick note stands beside the node it was written for, its host (a terminal
 * or a Fleet), and keeps its place there: its element's `customData.note` says
 * which host and where, from the host's nearer edges. The note follows when the
 * host moves, is laid out, shrinks to a card or grows back; moved by hand, it
 * keeps its new place from then on. A note goes with its host: when the host
 * leaves the canvas (closed, deleted, a group closed with it) every note of it
 * leaves too, written or empty, marked `LEFT_WITH_HOST`; an undo that brings the
 * host back brings those notes back, where they stood, their text intact.
 *
 * Pure: the scene goes in, the scene comes out (tests cannot load Excalidraw).
 */

/** The nodes a note can stand beside. */
export const NOTE_HOSTS: readonly NodeKind[] = ["terminal", "fleet"];

export interface NoteLink {
  /** The host's node id. */
  of: string;
  /** The host's edge the note is measured from, across: its left or its right. */
  x: "left" | "right";
  dx: number;
  /** And down: its top, or its bottom for a note under it. */
  y: "top" | "bottom";
  dy: number;
  /** Its host's family put it under the host with what the host made (@/agents/familyLayout): it stands with it, however far down. */
  stacked?: true;
  /** The user moved it there: their place for it, which no layout of its host's family changes. */
  byHand?: true;
}

/** The mark on an agent's own quick note, in its element's `customData` (./agentNote.ts). */
export const AGENT_NOTE = "agentNote";

/**
 * The mark on a note that left with its host, in its element's `customData` (beside `note` and `agentNote`): the note is
 * deleted outside the undo history, as an orphaned wire is, and `withNotesRevived` brings it back once its host stands
 * again. A note deleted on its own never has it, so it is never brought back that way.
 */
export const LEFT_WITH_HOST = "leftWithHost";

/** Air between a host and its notes, and between two notes of a stack. */
export const NOTE_GAP = 16;

/** How much air between a note and its host still reads as the two standing together; more, and the note is away from it. */
export const AWAY_GAP = 120;

/** Whether more than AWAY_GAP of air parts `note` from `host`, across or down: it no longer stands with it. */
export function isNoteAway(note: Rect, host: Rect): boolean {
  const across = Math.max(note.x - (host.x + host.width), host.x - (note.x + note.width), 0);
  const down = Math.max(note.y - (host.y + host.height), host.y - (note.y + note.height), 0);
  return Math.max(across, down) > AWAY_GAP;
}

/**
 * Whether `note` stands apart from its host: away from it (`isNoteAway`) and from every other note of that host
 * standing with it, step by step (`siblings`, their rects). A stack beside a terminal shrunk to a card, or a long
 * column, reads as one with its host: only a note left elsewhere stands apart, and offers to go back beside it.
 */
export function standsApart(note: Rect, host: Rect, siblings: readonly Rect[]): boolean {
  if (!isNoteAway(note, host)) return false;
  const withHost = siblings.filter((s) => !isNoteAway(s, host));
  let waiting = siblings.filter((s) => isNoteAway(s, host));
  for (let grew = true; grew; ) {
    const reached = waiting.filter((s) => withHost.some((w) => !isNoteAway(s, w)));
    grew = reached.length > 0;
    withHost.push(...reached);
    waiting = waiting.filter((s) => !reached.includes(s));
  }
  return withHost.every((w) => isNoteAway(note, w));
}

export function isNote(element: ExcalidrawElement): boolean {
  return !element.isDeleted && nodeKindOf(element) === "note";
}

export function isNoteHost(element: ExcalidrawElement): boolean {
  const kind = nodeKindOf(element);
  return !element.isDeleted && kind !== null && NOTE_HOSTS.includes(kind);
}

/** A note element's link, or null for another element or one unreadable. */
export function noteLinkOf(element: ExcalidrawElement): NoteLink | null {
  if (nodeKindOf(element) !== "note") return null;
  const raw = element.customData?.note as Record<string, unknown> | undefined;
  if (!raw || typeof raw.of !== "string" || !raw.of) return null;
  const { dx, dy } = raw;
  if (typeof dx !== "number" || !Number.isFinite(dx) || typeof dy !== "number" || !Number.isFinite(dy)) return null;
  return { of: raw.of, x: raw.x === "left" ? "left" : "right", dx, y: raw.y === "bottom" ? "bottom" : "top", dy, ...(raw.stacked === true ? { stacked: true as const } : {}), ...(raw.byHand === true ? { byHand: true as const } : {}) };
}

/** A note element's `customData` with `link`. */
export function withNoteLink(customData: ExcalidrawElement["customData"], link: NoteLink): Record<string, unknown> {
  return { ...customData, note: { ...link } };
}

const rectOf = (e: Rect): Rect => ({ x: e.x, y: e.y, width: e.width, height: e.height });

/**
 * The link that keeps `note` where it stands beside `host`: measured from the
 * host's right edge when the note is right of the host's middle (it stays
 * beside a terminal that shrinks to a card), from its bottom when the note is
 * wholly under it.
 */
export function linkFor(of: string, note: Rect, host: Rect): NoteLink {
  const x = note.x + note.width / 2 >= host.x + host.width / 2 ? "right" : "left";
  const y = note.y >= host.y + host.height ? "bottom" : "top";
  return {
    of,
    x,
    dx: note.x - (x === "right" ? host.x + host.width : host.x),
    y,
    dy: note.y - (y === "bottom" ? host.y + host.height : host.y),
  };
}

/** Where a note's top-left corner goes beside `host`. */
export function noteSpotFor(link: NoteLink, host: Rect): { x: number; y: number } {
  return {
    x: (link.x === "right" ? host.x + host.width : host.x) + link.dx,
    y: (link.y === "bottom" ? host.y + host.height : host.y) + link.dy,
  };
}

export function sameLink(a: NoteLink | null, b: NoteLink | null): boolean {
  if (!a || !b) return a === b;
  return a.of === b.of && a.x === b.x && a.y === b.y && a.stacked === b.stacked && a.byHand === b.byHand && Math.abs(a.dx - b.dx) <= 0.5 && Math.abs(a.dy - b.dy) <= 0.5;
}

/** The live hosts of the scene by id. */
export function liveHosts(elements: readonly ExcalidrawElement[]): Map<string, ExcalidrawElement> {
  return new Map(elements.filter(isNoteHost).map((e) => [e.id, e]));
}

/** The live notes standing beside `hostId`, in scene order. */
export function notesOf(elements: readonly ExcalidrawElement[], hostId: string): ExcalidrawElement[] {
  return elements.filter((e) => isNote(e) && noteLinkOf(e)?.of === hostId);
}

/** The live host a note stands beside; null when it has none (its host just closed: the note leaves with it a frame later, `withNotesLeft`). */
export function hostOf(note: ExcalidrawElement, hosts: ReadonlyMap<string, ExcalidrawElement>): ExcalidrawElement | null {
  const link = noteLinkOf(note);
  return (link && hosts.get(link.of)) ?? null;
}

/** Each live host's live notes: what the layouts move and make room for with it. */
export function notesByHost(elements: readonly ExcalidrawElement[]): Map<string, ExcalidrawElement[]> {
  const hosts = liveHosts(elements);
  const byHost = new Map<string, ExcalidrawElement[]>();
  for (const e of elements) {
    if (!isNote(e)) continue;
    const host = hostOf(e, hosts);
    if (host) byHost.set(host.id, [...(byHost.get(host.id) ?? []), e]);
  }
  return byHost;
}

/** Each attached note's host, by note id: what a note's card names, and hides with (a folded group). */
export function noteHostsOf(elements: readonly ExcalidrawElement[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [hostId, notes] of notesByHost(elements)) for (const note of notes) out[note.id] = hostId;
  return out;
}

/** The ids of the notes a family's layout put under their host (`NoteLink.stacked`). */
export function stackedNoteIds(elements: readonly ExcalidrawElement[]): string[] {
  return elements.filter((e) => isNote(e) && noteLinkOf(e)?.stacked === true).map((e) => e.id);
}

/** The ids of the notes that stand beside a live host. */
export function attachedNoteIds(elements: readonly ExcalidrawElement[]): Set<string> {
  return new Set([...notesByHost(elements).values()].flat().map((e) => e.id));
}

function boundsOf(rects: readonly Rect[]): Rect {
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return { x, y, width: Math.max(...rects.map((r) => r.x + r.width)) - x, height: Math.max(...rects.map((r) => r.y + r.height)) - y };
}

/** Where `notes` stand when their host stands at `host`: each at its link's place; none for one folded in a strip with its host. */
export function notesAt(host: Rect, notes: readonly ExcalidrawElement[]): Rect[] {
  return notes.flatMap((note) => {
    const link = isFoldedIn(note) ? null : noteLinkOf(note);
    return link ? [{ ...noteSpotFor(link, host), width: note.width, height: note.height }] : [];
  });
}

/**
 * Where the notes of a host standing at `host` go, each at its link's place beside it (`notesAt`), but for one the user
 * left apart from it (`standsApart`: moved off by hand, far from it and from its stack; never one `stacked` under it). `notes`, the host's (`notesOf`).
 * What a group's frame holds with its member (src/agents/frameFit.ts): an agent's note stands in its group, beside it.
 */
export function notesStandingWith(host: Rect, notes: readonly ExcalidrawElement[]): Rect[] {
  const linked = notes.filter((note) => noteLinkOf(note) !== null && !isFoldedIn(note));
  const spots = notesAt(host, linked);
  return spots.filter((spot, i) => noteLinkOf(linked[i])!.stacked === true || !standsApart(spot, host, [...spots.slice(0, i), ...spots.slice(i + 1)]));
}

/**
 * What a host takes on the canvas with its notes beside it, standing at
 * `host`: the box of both, and where the host sits in it. The layouts place
 * this box, then put the host at its offset in it.
 */
export function footprint(host: Rect, notes: readonly ExcalidrawElement[]): { rect: Rect; offset: { x: number; y: number } } {
  const rect = notes.length === 0 ? rectOf(host) : boundsOf([rectOf(host), ...notesAt(host, notes)]);
  return { rect, offset: { x: host.x - rect.x, y: host.y - rect.y } };
}

const random = () => Math.floor(Math.random() * 2 ** 31);

/** `element` with `fields`, its version bumped as Excalidraw's newElementWith does. */
export function changed<T extends ExcalidrawElement>(element: T, fields: Partial<T>): T {
  return { ...element, ...fields, version: element.version + 1, versionNonce: random(), updated: Date.now() };
}

/**
 * The scene with every attached note at its place beside its host, and in no
 * frame: a frame would clip it and count it as one of its terminals. A note of
 * an agent in a group still stands inside the group's frame, which grows to
 * hold it (src/agents/frameFit.ts), and goes with the group as its host does. A note
 * whose host is gone (about to leave with it) stays where it is. The scene itself when nothing moves;
 * calling it again changes nothing.
 */
export function settleNotes<T extends ExcalidrawElement>(elements: readonly T[]): readonly T[] {
  const hosts = liveHosts(elements);
  let moved = false;
  const next = elements.map((e) => {
    if (!isNote(e)) return e;
    const host = hostOf(e, hosts);
    if (isFoldedIn(e)) {
      // One folded with its agent stands where it does, in the strip, its link kept for when it comes out (@/canvas/strips).
      if (!host || !isFoldedIn(host) || sameRect(e, host)) return e;
      moved = true;
      return changed(e, rectOf(host) as Partial<T>);
    }
    const link = noteLinkOf(e);
    const spot = host && link ? noteSpotFor(link, host) : null;
    const away = spot !== null && (Math.abs(spot.x - e.x) > 0.5 || Math.abs(spot.y - e.y) > 0.5);
    if (!away && e.frameId === null) return e;
    moved = true;
    return changed(e, { ...(away ? spot : {}), frameId: null } as Partial<T>);
  });
  return moved ? next : elements;
}

/** The scene with these notes' links set (where they now stand, kept from now on); the scene itself when none changes. */
export function relinkNotes<T extends ExcalidrawElement>(elements: readonly T[], links: ReadonlyMap<string, NoteLink>): readonly T[] {
  let moved = false;
  const next = elements.map((e) => {
    const link = links.get(e.id);
    if (!link || e.isDeleted || sameLink(noteLinkOf(e), link)) return e;
    moved = true;
    return changed(e, { customData: withNoteLink(e.customData, link) } as Partial<T>);
  });
  return moved ? next : elements;
}

const sameRect = (a: Rect, b: Rect) => Math.abs(a.x - b.x) <= 0.5 && Math.abs(a.y - b.y) <= 0.5 && Math.abs(a.width - b.width) <= 0.5 && Math.abs(a.height - b.height) <= 0.5;

/**
 * What the canvas did to the notes since it was last seen (`seen`, the rects of
 * the notes and their hosts then, copied: Excalidraw moves a dragged element in
 * place). A note that moved while its host stood still was moved by hand, or
 * by an undo of such a move: it keeps its new place (a new link). A note first
 * seen (the scene loaded, a copy, a note brought back) keeps the place it has.
 * Every other note goes back beside its host (`settleNotes`). `seen` is brought
 * up to date. Called between gestures only: during a drag, nothing is decided.
 */
export function noteChanges(elements: readonly ExcalidrawElement[], seen: Map<string, Rect>): Map<string, NoteLink> {
  const hosts = liveHosts(elements);
  const relinks = new Map<string, NoteLink>();
  for (const note of elements) {
    if (!isNote(note) || isFoldedIn(note)) continue;
    const host = hostOf(note, hosts);
    if (!host) continue;
    const before = seen.get(note.id);
    const hostBefore = seen.get(host.id);
    const moved = !before || !sameRect(before, note);
    const hostMoved = hostBefore !== undefined && !sameRect(hostBefore, host);
    if (!moved || hostMoved) continue;
    // Where its link puts it (settled there, or both moved as one): its link stays, sides included, so a
    // stack beside a terminal that shrinks to a card and grows back comes back where it was.
    const spot = noteSpotFor(noteLinkOf(note)!, host);
    if (Math.abs(spot.x - note.x) <= 0.5 && Math.abs(spot.y - note.y) <= 0.5) continue;
    // Nudged, one a layout stacked under its host was given no other place: it goes back (`settleNotes`).
    if (noteLinkOf(note)!.stacked && Math.hypot(spot.x - note.x, spot.y - note.y) <= NOTE_GAP) continue;
    relinks.set(note.id, { ...linkFor(host.id, note, host), byHand: true });
  }
  for (const e of elements) if (!e.isDeleted && (isNote(e) || hosts.has(e.id))) seen.set(e.id, rectOf(e));
  return relinks;
}

/**
 * Notes copied with their host (Ctrl+D, copy-paste of both): each copy stands
 * beside the host's copy, where it was put, not beside the original. `copyOf`
 * maps an original node id to its copy's; a note copied alone keeps its host.
 */
export function remapCopiedNotes<T extends ExcalidrawElement>(elements: readonly T[], copyOf: ReadonlyMap<string, string>, noteIds: ReadonlySet<string>): readonly T[] {
  const hosts = liveHosts(elements);
  const links = new Map<string, NoteLink>();
  for (const e of elements) {
    if (!noteIds.has(e.id) || !isNote(e)) continue;
    const copyId = copyOf.get(noteLinkOf(e)?.of ?? "");
    const host = copyId ? hosts.get(copyId) : undefined;
    if (host) links.set(e.id, linkFor(host.id, e, host));
  }
  return relinkNotes(elements, links);
}

/** The live notes of `hostIds`, all of them, written or empty, the agent's own and the user's: they leave with their host. */
export function notesLeavingWith(elements: readonly ExcalidrawElement[], hostIds: Iterable<string>): string[] {
  const hosts = new Set(hostIds);
  return elements.filter((e) => isNote(e) && hosts.has(noteLinkOf(e)?.of ?? "")).map((e) => e.id);
}

/** Whether `element` is a note that left with its host (`withNotesLeft`) and is still deleted. */
export const leftWithHost = (element: ExcalidrawElement): boolean => element.isDeleted && nodeKindOf(element) === "note" && element.customData?.[LEFT_WITH_HOST] === true;

/** `elements` with the notes `ids` deleted, marked as gone with their host, so that their host's undo brings them back (`withNotesRevived`). The array itself when none stands live. */
export function withNotesLeft<T extends ExcalidrawElement>(elements: readonly T[], ids: ReadonlySet<string>): readonly T[] {
  let marked = false;
  const next = elements.map((e) => {
    if (!ids.has(e.id) || e.isDeleted) return e;
    marked = true;
    const customData: Record<string, unknown> = { ...e.customData, [LEFT_WITH_HOST]: true };
    return changed(e, { isDeleted: true, customData } as Partial<T>);
  });
  return marked ? next : elements;
}

/**
 * The notes that left with a host (`leftWithHost`) whose host stands live again: a host brought back by an undo has its
 * notes back with it. An agent's own note is not brought back beside a host that has one already (the agent wrote a new
 * one meanwhile): it would be a second.
 */
export function revivableNotes(elements: readonly ExcalidrawElement[]): ExcalidrawElement[] {
  const hosts = liveHosts(elements);
  const agentOwned = new Set(elements.filter((e) => isNote(e) && e.customData?.[AGENT_NOTE] === true).map((e) => noteLinkOf(e)?.of ?? ""));
  return elements.filter((e) => {
    if (!leftWithHost(e)) return false;
    const of = noteLinkOf(e)?.of;
    if (!of || !hosts.has(of)) return false;
    return !(e.customData?.[AGENT_NOTE] === true && agentOwned.has(of));
  });
}

/**
 * `elements` with the notes that left with a host brought back now that it stands again (`revivableNotes`): live, beside
 * the host where their link puts them, the mark gone. The array itself when none is to come back; a second call changes
 * nothing, so a note comes back once.
 */
export function withNotesRevived<T extends ExcalidrawElement>(elements: readonly T[]): readonly T[] {
  const back = new Set(revivableNotes(elements).map((e) => e.id));
  if (back.size === 0) return elements;
  const hosts = liveHosts(elements);
  return elements.map((e) => {
    if (!back.has(e.id)) return e;
    const link = noteLinkOf(e)!;
    const spot = noteSpotFor(link, hosts.get(link.of)!);
    const customData: Record<string, unknown> = { ...e.customData };
    delete customData[LEFT_WITH_HOST];
    return changed(e, { isDeleted: false, x: spot.x, y: spot.y, customData } as Partial<T>);
  });
}

/**
 * The scene with no attached note covering another node: one that a terminal
 * landed on (a group's new column, a sub-agent's place) or that was dropped on
 * one moves right of that node, level where it was, and keeps that place from
 * then on. When that would take it away from its own host (`isNoteAway`), it
 * goes to the nearest free spot beside the host instead (`spotBeside`): a note
 * pushed past one agent never ends up beside another. A note may stand over its
 * own host, over a group's frame (its host's grows to hold it, src/agents/frameFit.ts;
 * Arrange makes room for it in the group's grid), and over another note. The scene itself when no note covers a node.
 */
export function notesClearOfNodes<T extends ExcalidrawElement>(elements: readonly T[]): readonly T[] {
  const hosts = liveHosts(elements);
  const nodes = elements.filter((e) => !e.isDeleted && nodeKindOf(e) !== null && nodeKindOf(e) !== "note");
  if (nodes.length === 0) return elements;
  const spots = new Map<string, Rect>();
  /** Where each host's notes stand once decided: one brought home stacks with them, never exactly on one. */
  const stacks = new Map<string, Rect[]>();
  const stack = (hostId: string, rect: Rect) => stacks.set(hostId, [...(stacks.get(hostId) ?? []), rect]);
  const strayed: { note: T; host: ExcalidrawElement; others: Rect[] }[] = [];
  for (const note of elements) {
    if (!isNote(note) || isFoldedIn(note)) continue;
    const host = hostOf(note, hosts);
    if (!host) continue;
    const rect = rectOf(note);
    const others = nodes.filter((n) => n.id !== host.id).map(rectOf);
    // Past one node, the note may land on the next: as many passes as there are nodes.
    for (let pass = 0; pass < others.length; pass++) {
      const under = others.find((o) => overlaps(rect, o));
      if (!under) break;
      rect.x = under.x + under.width + NOTE_GAP;
    }
    if (rect.x !== note.x && isNoteAway(rect, host)) {
      strayed.push({ note, host, others });
      continue;
    }
    if (rect.x !== note.x) spots.set(note.id, rect);
    stack(host.id, rect);
  }
  // Last, once the notes that keep their rows are placed.
  for (const { note, host, others } of strayed) {
    const spot = spotBeside(rectOf(note), host, [...others, ...(stacks.get(host.id) ?? [])]);
    if (!spot) continue;
    spots.set(note.id, spot);
    stack(host.id, spot);
  }
  if (spots.size === 0) return elements;
  return elements.map((e) => {
    const spot = spots.get(e.id);
    const host = spot ? hostOf(e, hosts) : null;
    if (!spot || !host) return e;
    const link = { ...linkFor(host.id, spot, host), ...(noteLinkOf(e)!.byHand ? { byHand: true as const } : {}) };
    return changed(e, { x: spot.x, y: spot.y, customData: withNoteLink(e.customData, link) } as Partial<T>);
  });
}

export function overlaps(a: Rect, b: Rect): boolean {
  return Math.min(a.x + a.width, b.x + b.width) > Math.max(a.x, b.x) && Math.min(a.y + a.height, b.y + b.height) > Math.max(a.y, b.y);
}

/**
 * `wanted` if it covers none of `obstacles`, else the nearest spot that covers
 * none: right of or under an edge, left costing double and above `up` times.
 * Only a spot that `accept` takes counts.
 */
export function nearestFree(wanted: Rect, size: { width: number; height: number }, obstacles: readonly Rect[], up = 2, accept: (spot: Rect) => boolean = () => true): Rect | undefined {
  const isFree = (r: Rect) => accept(r) && obstacles.every((o) => !overlaps(r, o));
  if (isFree(wanted)) return wanted;
  const xs = [wanted.x, ...obstacles.flatMap((o) => [o.x + o.width, o.x - size.width])];
  const ys = [wanted.y, ...obstacles.flatMap((o) => [o.y + o.height, o.y - size.height])];
  const cost = (r: Rect) => {
    const dx = r.x - wanted.x;
    const dy = r.y - wanted.y;
    return Math.hypot(dx < 0 ? 2 * dx : dx, dy < 0 ? up * dy : dy);
  };
  const candidates = xs.flatMap((x) => ys.map((y) => ({ ...wanted, x, y }))).sort((a, b) => cost(a) - cost(b));
  return candidates.find(isFree);
}

const padded = (r: Rect): Rect => ({ x: r.x - NOTE_GAP, y: r.y - NOTE_GAP, width: r.width + 2 * NOTE_GAP, height: r.height + 2 * NOTE_GAP });

/**
 * The free spot nearest to a note's home beside `host` (right of it, tops
 * level), NOTE_GAP clear of each of `others`, and not away from the host:
 * clear of the host too when there is room, else over its own host (a packed
 * group). Away from it only when neither has a spot.
 */
export function spotBeside(size: { width: number; height: number }, host: Rect, others: readonly Rect[]): Rect | undefined {
  const home: Rect = { x: host.x + host.width + NOTE_GAP, y: host.y, width: size.width, height: size.height };
  const inTheWay = others.map(padded);
  const beside = (spot: Rect) => !isNoteAway(spot, host);
  return nearestFree(home, size, [...inTheWay, padded(host)], 2, beside) ?? nearestFree(home, size, inTheWay, 2, beside) ?? nearestFree(home, size, inTheWay);
}
