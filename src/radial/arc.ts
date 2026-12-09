import type { CommandContext } from "@/commands/command";
import { ICONS } from "@/commands/icons";
import { messages } from "@/i18n";
import type { Point } from "@/agents/terminals";
import { FULL_RING, placeAt, SLIDE_THRESHOLD } from "./gesture";
import { radialMessages } from "./messages";
import { closeRadial, radialStore, updateRadial, type OpenArc, type RadialOpen } from "./radialState";
import { ringSlotsOf } from "./ringSlots";
import { arcOf, lineOf, moreLine, soleEntry, type RingLine, type RingSlot } from "./rings";

/*
 * A choice among items (More, Arrange's layouts, Other agent's agents) opens as a level of the dial: its entries take the
 * ring's places, the hub goes back. Hover never opens one: a click, a slide released on its chip, Enter or Space do, and a
 * held slide that rests on it for ARC_INTENT_MS.
 */

/**
 * How long a held slide rests on a chip with a level (More, Arrange, Other agent) before its level opens under the pointer:
 * long enough that sweeping across the chip on the way to another does not open it, short enough to feel like a slide's
 * hover. A click, a slide released there, Enter or Space opens it at once. The one constant to tune.
 */
export const ARC_INTENT_MS = 180;

/** What a level opens from: a place of the ring, or a place of the open level (More's Arrange, whose layouts take its level's place). */
export type ArcFrom = { slot: number } | { item: number };

/** What is on screen in the dial: the places, clockwise from the top (an empty one is null), and the context they run in. */
export interface View {
  count: number;
  places: readonly (RingSlot | null)[];
  context: CommandContext;
  /** A level of more than the dial's places: how many entries "More (n)", in the last place, leads to. */
  turn?: { size: number };
}

/** The entries a page of a level of more than 8 holds: the ring's places but the last, which is "More (n)". */
const PAGE = FULL_RING - 1;
/** The chip in the last place of a paged level, whose line is drawn for its page (`lineAt`). */
const TURN: RingSlot = { command: null, short: "more", icon: ICONS.more };

/** How many pages a level has: one up to 8 entries, else 7 to a page. */
export const pagesOf = (arc: OpenArc): number => (arc.slots.length <= FULL_RING ? 1 : Math.ceil(arc.slots.length / PAGE));

/**
 * The dial a level shows. Up to 8 entries, they spread evenly round it, as a ring of fewer chips does. More than 8: the
 * ring's 8 places on every page, the entries in the first seven and "More (n)" in the last (where the ring's own More
 * stands); a short last page leaves its other places empty, so no place changes under a hand that has learnt it.
 */
export function levelView(arc: OpenArc): View {
  if (arc.slots.length <= FULL_RING) return { count: arc.slots.length, places: arc.slots, context: arc.context };
  const pages = pagesOf(arc);
  const page = arc.page ?? 0;
  const next = (page + 1) % pages;
  const places: (RingSlot | null)[] = Array.from({ length: PAGE }, (_, i) => arc.slots[page * PAGE + i] ?? null);
  return { count: FULL_RING, places: [...places, TURN], context: arc.context, turn: { size: Math.min(PAGE, arc.slots.length - next * PAGE) } };
}

/** Whether `place` of `view` turns the page. */
export const isTurn = (view: View, place: number): boolean => view.places[place] === TURN;

/** What the dial shows now: the ring's own chips, or those of the open level. */
export function viewOf(ring: RadialOpen): View {
  if (ring.arc) return levelView(ring.arc);
  const places = ringSlotsOf(ring.kind, ring.context);
  return { count: places.length, places, context: ring.context };
}

/** The chip of place `place` as it shows now; null for an empty place, or a command not found. */
export function lineAt(view: View, place: number): RingLine | null {
  const slot = view.places[place];
  if (!slot) return null;
  if (slot !== TURN) return lineOf(slot, view.context);
  const name = messages(radialMessages).morePage(view.turn?.size ?? 0);
  return { ...moreLine(view.context), opens: false, label: name, short: name };
}

/** Which level is open, as a key: its wedge on the ring, then the places it opened from (More's Arrange: `7.4`). A new level enters anew. */
export function arcKey(arc: OpenArc): string {
  return arc.parent ? `${arcKey(arc.parent.arc)}.${arc.parent.item}` : `${arc.slot}`;
}

const viewKeyOf = (ring: RadialOpen): string => (ring.arc ? arcKey(ring.arc) : "ring");

interface Owner {
  slot: RingSlot;
  /** The context it reads: the ring's, or the open level's. */
  context: CommandContext;
  /** The ring's wedge the level hangs from. */
  root: number;
  /** The level it replaces, at the place it opens from. */
  parent: OpenArc["parent"];
}

/** The one-entry rule: a chip whose level would hold one entry is that entry, and so on down (More's lone Arrange opens Arrange's layouts). */
function settled(owner: Owner): Owner {
  const only = soleEntry(owner.slot, owner.slot.context?.(owner.context) ?? owner.context);
  return only ? settled({ ...owner, slot: only.slot, context: only.context }) : owner;
}

/** What a chip stands for: its slot and the context it reads, the one entry of its level when it holds just one. */
export function entryOf(ring: RadialOpen, from: ArcFrom): Owner | null {
  let owner: Owner | null = null;
  if ("slot" in from) {
    const slot = ringSlotsOf(ring.kind, ring.context)[from.slot];
    owner = slot ? { slot, context: ring.context, root: from.slot, parent: null } : null;
  } else if (ring.arc) {
    const slot = levelView(ring.arc).places[from.item];
    owner = slot && slot !== TURN ? { slot, context: ring.arc.context, root: ring.arc.slot, parent: { arc: ring.arc, item: from.item } } : null;
  }
  return owner && settled(owner);
}

/** Whether `from`, on the dial on screen, opens a level: it has one of two entries or more, and is not greyed (the selection's Arrange for drawings alone). */
export function opensArc(from: ArcFrom): boolean {
  const { ring } = radialStore.getState();
  const owner = ring ? entryOf(ring, from) : null;
  if (!owner?.slot.arc) return false;
  const line = lineOf(owner.slot, owner.context);
  return line?.opens === true && line.enabled;
}

/** Where the pointer last was over this ring: where the level a click, a release or a rest opens finds it. */
let lastPointer: { point: Point; context: CommandContext } | null = null;

/** The entries a level lists, by their commands: to tell whether a look changed them. */
const idsOf = (slots: readonly RingSlot[], context: CommandContext) => slots.map((slot) => lineOf(slot, context)?.command?.id ?? "").join(" ");

/**
 * Opens the level of `from` (by default, the ring's wedge pointed at), its entries in the ring's places, its wedge on the
 * ring pointed at. From the keyboard, its first place is pointed at too, and nothing eases. Opened by the pointer (`at`: a
 * click, a slide released on the chip, a slide's rest), its places came under the pointer and are unarmed
 * (`OpenArc.under`) until it moves; a rest also keeps the place under the pointer from opening by rest in its turn
 * (`OpenArc.rested`). A level that waits for a first look (the agents found on this machine) opens once it is over, if its
 * chip is still pointed at, on what it found: a look that failed ends the wait, and the chip says why it opens none. If it
 * found one entry or none, `chooseAfterLook` is what a click or Enter does instead (it runs the one entry).
 */
export function openArc(options: { keyboard?: boolean; from?: ArcFrom; at?: Point; looked?: boolean; rest?: boolean; chooseAfterLook?: () => void } = {}) {
  cancelArcIntent();
  const { ring } = radialStore.getState();
  if (!ring) return;
  const from = options.from ?? (ring.hovered !== null && !ring.arc ? { slot: ring.hovered } : null);
  const owner = from ? entryOf(ring, from) : null;
  if (!from || !owner) return;
  const key = viewKeyOf(ring);
  const look = options.looked ? null : owner.slot.look?.();
  if (look && !look.ready) {
    void look.done.then(() => {
      const now = radialStore.getState().ring;
      if (now?.context !== ring.context || viewKeyOf(now) !== key || !stillPointed(now, from)) return;
      // What the look found left no choice (Fleet in a repo with no type: Generic alone): a click or Enter that asked for a level chooses the one entry; a rest never does.
      if (options.chooseAfterLook && !opensArc(from)) options.chooseAfterLook();
      else openArc({ ...options, at: undefined, from, looked: true });
    });
    return;
  }
  const open = arcOf(owner.slot, owner.context);
  if (!open || open.slots.length === 0) return;
  const keyboard = options.keyboard === true;
  const at = keyboard ? null : (options.at ?? (lastPointer?.context === ring.context ? lastPointer.point : null));
  const arc: OpenArc = { slot: owner.root, slots: open.slots, context: open.context, label: open.label, parent: owner.parent, under: at, rested: null };
  if (options.rest && at) arc.rested = placeAt(ring.center, at, levelView(arc).count);
  updateRadial({ arc, item: keyboard ? 0 : null, hovered: owner.root, arcInstant: keyboard, ...(keyboard ? { keyboard: true } : {}) });
  // A look made since (an agent installed meanwhile) that changes what the level lists: it is laid out again, in place.
  if (look) {
    void look.done.then(() => {
      const now = radialStore.getState().ring;
      if (!now?.arc || now.arc.slots !== arc.slots) return;
      const again = arcOf(owner.slot, owner.context);
      if (!again || again.slots.length === 0 || idsOf(again.slots, again.context) === idsOf(arc.slots, arc.context)) return;
      const laid = { ...now.arc, slots: again.slots, context: again.context, page: 0 };
      updateRadial({ arc: laid, item: now.item != null && levelView(laid).places[now.item] ? now.item : null });
    });
  }
}

/**
 * Back one step: from a level that took another's place (Arrange's layouts, from More's), to that one, the place it opened
 * from pointed at (by the keyboard: the pointer is on the hub); else to the ring, its wedge still pointed at.
 */
export function closeArc(options: { keyboard?: boolean } = {}) {
  cancelArcIntent();
  const { ring } = radialStore.getState();
  const arc = ring?.arc;
  if (!ring || !arc) return;
  const keyboard = options.keyboard ? { keyboard: true } : {};
  if (arc.parent) updateRadial({ arc: arc.parent.arc, item: options.keyboard ? arc.parent.item : null, hovered: arc.slot, arcInstant: true, ...keyboard });
  else updateRadial({ arc: null, item: null, hovered: options.keyboard ? arc.slot : null, ...keyboard });
}

/**
 * "More (n)" of a paged level: the next page, the last one back to the first. Its place stays pointed (by the pointer or the
 * keyboard) and armed, so that a second click or Enter turns on. `rest`: a held slide's rest turned it, and it does not turn
 * by rest again until the pointer has pointed at another place.
 */
export function turnPage(options: { keyboard?: boolean; rest?: boolean } = {}) {
  cancelArcIntent();
  const { ring } = radialStore.getState();
  const arc = ring?.arc;
  if (!ring || !arc || pagesOf(arc) < 2) return;
  const place = levelView(arc).count - 1;
  const page = ((arc.page ?? 0) + 1) % pagesOf(arc);
  updateRadial({ arc: { ...arc, page, under: null, rested: options.rest ? place : (arc.rested ?? null) }, item: place, ...(options.keyboard ? { keyboard: true } : {}) });
}

/** The hub, Escape and Backspace: back one step from a level, and from the ring closes it (Backspace excepted: install.ts). */
export function backOrClose(options: { keyboard?: boolean } = {}) {
  if (radialStore.getState().ring?.arc) closeArc(options);
  else closeRadial();
}

/** The keyboard points at place `item` of the open level: a level unarmed under the pointer is armed, the keyboard chose to be there. */
export function pointItemByKeyboard(item: number | null) {
  const arc = radialStore.getState().ring?.arc;
  updateRadial({ item, keyboard: true, ...(arc?.under ? { arc: { ...arc, under: null } } : {}) });
}

/** Whether `from` is still where the pointer (or the keyboard) rests, its level not open yet. */
function stillPointed(ring: RadialOpen, from: ArcFrom): boolean {
  if ("slot" in from) return ring.hovered === from.slot && !ring.arc;
  return ring.arc != null && ring.item === from.item && !ring.arc.under;
}

let intent: { timer: ReturnType<typeof setTimeout>; key: string } | null = null;

// No timer outlives the ring: a close (Tab, the wheel, a press outside, a chip that runs) ends a held slide's pending rest.
radialStore.subscribe((state) => {
  if (!state.ring && intent !== null) clearIntent();
});

/** A held slide has come to rest on a chip with a level: its level opens after ARC_INTENT_MS, unless it moves on or lets go. */
function scheduleArcIntent(from: ArcFrom) {
  const open = radialStore.getState().ring;
  if (!open) return;
  const key = `${viewKeyOf(open)}:${"slot" in from ? `r${from.slot}` : `a${from.item}`}`;
  if (intent?.key === key) return;
  clearIntent();
  const timer = setTimeout(() => {
    intent = null;
    const { ring } = radialStore.getState();
    // Only a slide rests: a button let go or a press the system took away since, and nothing opens.
    if (!ring?.pressed || !ring.sliding || viewKeyOf(ring) !== viewKeyOf(open) || !stillPointed(ring, from)) return;
    if ("item" in from && isTurn(viewOf(ring), from.item)) turnPage({ rest: true });
    else openArc({ from, rest: true });
  }, ARC_INTENT_MS);
  intent = { timer, key };
}

function clearIntent() {
  if (intent !== null) clearTimeout(intent.timer);
  intent = null;
}

export function cancelArcIntent() {
  clearIntent();
}

/**
 * The pointer, at `pointer`, now points at place `place` of the dial on screen (the ring's chips, or the open level's):
 * null over the hub, past the dial or over an empty place. A level's places lie under the pointer, unarmed, until it has
 * moved past SLIDE_THRESHOLD from where they came under it. A held slide that rests on a chip with a level opens it (hover
 * never does), once: not on the place that was under it when the last level opened.
 */
export function pointTo(place: number | null, pointer?: Point) {
  const { ring } = radialStore.getState();
  if (!ring) return;
  if (pointer) lastPointer = { point: pointer, context: ring.context };
  let arc = ring.arc ?? null;
  if (arc?.under && pointer && Math.hypot(pointer.x - arc.under.x, pointer.y - arc.under.y) > SLIDE_THRESHOLD) {
    arc = { ...arc, under: null };
    updateRadial({ arc });
  }
  const view = arc ? levelView(arc) : viewOf(ring);
  const at = place !== null && view.places[place] && !arc?.under ? place : null;
  if (arc?.rested != null && at !== null && at !== arc.rested) {
    arc = { ...arc, rested: null };
    updateRadial({ arc });
  }
  const rests = ring.pressed && ring.sliding && at !== null && !(arc && at === arc.rested);
  const from: ArcFrom | null = at === null ? null : arc ? { item: at } : { slot: at };
  if (rests && from && (opensArc(from) || (arc && isTurn(view, at!)))) scheduleArcIntent(from);
  else clearIntent();
  if (arc) {
    if (at !== (ring.item ?? null) || ring.hovered !== arc.slot) updateRadial({ item: at, hovered: arc.slot });
  } else if (at !== ring.hovered) updateRadial({ hovered: at });
}
