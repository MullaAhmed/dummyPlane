import type { Point } from "@/agents/terminals";
import { TITLE_BAR_BOTTOM } from "@/shell/layout";

/**
 * The dial, after Open Tangerine's wheel: a ring of rounded wedges round a hub, up to 8 of them, a gap between each and
 * round the hub, over one disc of glass. A choice among items (More, Arrange, Other agent) takes the same dial:
 * its items take the ring's places (a level), the hub going back. Every size is from the center, in CSS pixels.
 */
/** Where the wedges start, and where they end: Tangerine's 64 and 150. */
export const INNER_RADIUS = 64;
export const DIAL_RADIUS = 150;
/** The gap, the disc of glass showing in it, between two wedges, and between the wedges and the hub. */
export const WEDGE_GAP = 4;
/** The round of a wedge's four corners, smaller where a narrow wedge cannot take it (./wedge.ts). */
export const WEDGE_CORNER = 14;
/** The hub fills the hole, the wedges' gap round it. */
export const HUB_RADIUS = INNER_RADIUS - WEDGE_GAP;
/** The disc of glass under them all: the same gap past the wedges as between them, so its rim follows their outer edge. */
export const DISC_RADIUS = DIAL_RADIUS + WEDGE_GAP;
/**
 * The circle the glyph and name of a wedge are centered on: the band's middle and a little out (Tangerine's 56% is 112),
 * so that a name written across a wedge at the side, along the band, keeps clear of both its ends.
 */
export const LABEL_RADIUS = 108;
/** A wedge's glyph over its name: a 16 px glyph, a 4 px gap and one line of 12/600 text, and air round them. */
export const LABEL_H = 40;
/** A name is never wider than the band less 8 px: written across a wedge at the side, it runs along the band. */
const LABEL_MAX = DIAL_RADIUS - INNER_RADIUS - 8;
/**
 * The width a wedge's name has: the chord of its wedge on the label circle, less 6 px (Tangerine's), up to LABEL_MAX.
 * 76 on a ring of 8, where the longest short names measure 71 ("Leave group") and 69 ("One column") in Inter.
 */
export function labelWidth(count: number): number {
  if (count < 2) return LABEL_MAX;
  return Math.min(LABEL_MAX, Math.floor(2 * LABEL_RADIUS * Math.sin(Math.PI / count) - 6));
}
/** How far the wedge pointed at moves out, along its direction; it also grows by LIFT_SCALE, from the hub. */
export const POP = 4;
export const LIFT_SCALE = 1.025;
/** Past the dial, the pointer still points at the wedge in its direction, up to this far; farther, a click closes the ring. */
export const HOVER_SLACK = 16;
/** The circle that catches the pointer: the dial and the slack around it. */
export const HIT_RADIUS = DIAL_RADIUS + HOVER_SLACK;
/** On the hub, the pointer points at nothing: a slide released there chooses nothing. */
export const DEAD_ZONE = HUB_RADIUS;
/** Closer to the press, a slide points at nothing either: the ring moved off an edge sits away from it. */
export const PRESS_DEAD_ZONE = 24;
/** Farther from the press, the right button slides rather than clicks. */
export const SLIDE_THRESHOLD = 6;
const MARGIN = 8;
/** The dial's reach from its center: the wedge pointed at, moved out and grown, included. */
export const REACH = Math.ceil(DIAL_RADIUS * LIFT_SCALE + POP);

/** The places of a full ring. */
export const FULL_RING = 8;

/** The direction of place `slot`'s middle, in radians: 0 at the top, clockwise, evenly spaced. */
function slotAngle(slot: number, count: number): number {
  return ((slot * (360 / count) - 90) * Math.PI) / 180;
}

/** Where the glyph and name of wedge `slot` are centered, from the dial's center, at `radius` (LABEL_RADIUS by default). */
export function slotPosition(slot: number, count: number = FULL_RING, radius: number = LABEL_RADIUS): Point {
  const angle = slotAngle(slot, count);
  // `+ 0` turns -0 into 0.
  return { x: Math.round(radius * Math.cos(angle)) + 0, y: Math.round(radius * Math.sin(angle)) + 0 };
}

/** The pointed wedge's move outward, along its direction. */
export function popOffset(slot: number, count: number = FULL_RING): Point {
  const angle = slotAngle(slot, count);
  return { x: +(POP * Math.cos(angle)).toFixed(2) + 0, y: +(POP * Math.sin(angle)).toFixed(2) + 0 };
}

/**
 * The slot the pointer points at, from its distance and direction to the
 * center, never from the element under it: the wedge pointed at moves out, and
 * its edge would flicker. Nothing on the hub, nothing past the slack around the
 * dial; each wedge owns its share of the circle, the gaps between wedges included.
 */
export function slotAt(center: Point, pointer: Point, count: number = FULL_RING): number | null {
  const dx = pointer.x - center.x;
  const dy = pointer.y - center.y;
  const distance = Math.hypot(dx, dy);
  // A ring with nothing on it (everything hidden) has no place to point at.
  if (count === 0 || distance < DEAD_ZONE || distance > HIT_RADIUS) return null;
  const fromTop = (Math.atan2(dy, dx) * 180) / Math.PI + 90;
  return ((Math.round(fromTop / (360 / count)) % count) + count) % count;
}

/**
 * The slot a slide points at; nothing within the dead zone of the press too,
 * for a ring moved off an edge sits away from it: a jitter there would point
 * at a wedge.
 */
export function slideSlot(center: Point, press: Point, pointer: Point, count: number = FULL_RING): number | null {
  if (Math.hypot(pointer.x - press.x, pointer.y - press.y) < PRESS_DEAD_ZONE) return null;
  return slotAt(center, pointer, count);
}

export function isSlide(press: Point, pointer: Point): boolean {
  return Math.hypot(pointer.x - press.x, pointer.y - press.y) > SLIDE_THRESHOLD;
}

/** Where the ring may stand: the window, from `top` down (0 when left out). */
export interface RingArea {
  width: number;
  height: number;
  top?: number;
}

/** The window less the title bar: the dial never rises over it (at 960x600 it did, from y 6). */
export function ringArea(window: { innerWidth: number; innerHeight: number }): RingArea {
  return { width: window.innerWidth, height: window.innerHeight, top: TITLE_BAR_BOTTOM };
}

/** The ring's center: the click point, moved off the area's edges (MARGIN inside them) so that the dial shows whole. */
export function ringCenter(point: Point, area: RingArea): Point {
  const clamp = (value: number, low: number, high: number) => Math.min(Math.max(value, low), high);
  return {
    x: clamp(point.x, REACH + MARGIN, area.width - REACH - MARGIN),
    y: clamp(point.y, (area.top ?? 0) + REACH + MARGIN, area.height - REACH - MARGIN),
  };
}

const at = (radius: number, angle: number): Point => ({ x: radius * Math.cos(angle), y: radius * Math.sin(angle) });

/** The direction of wedge `slot`'s middle on a ring of `count` (radians, 0 at the right, clockwise). */
export const slotDirection = (slot: number, count: number): number => slotAngle(slot, count);

/** A point of the circle at `radius`, in the direction of wedge `slot`'s middle (for tests and drawing). */
export function pointToward(slot: number, count: number, radius: number): Point {
  return at(radius, slotAngle(slot, count));
}

/**
 * What a point is over, in the ring or in a level of it (the dial is the same): the hub, a place of the dial (its index,
 * clockwise from the top), nothing past the dial's slack, or, for a slide, too near the press to point at anything.
 */
export type Aim = { zone: "hub" } | { zone: "out" } | { zone: "press" } | { zone: "place"; place: number };

/** What the pointer is over: the hub, a place of a dial of `count`, or past it. A gap belongs to the place whose share of the circle it is in. */
export function aimAt(center: Point, pointer: Point, count: number = FULL_RING): Aim {
  const distance = Math.hypot(pointer.x - center.x, pointer.y - center.y);
  if (distance < DEAD_ZONE) return { zone: "hub" };
  const place = slotAt(center, pointer, count);
  return place === null ? { zone: "out" } : { zone: "place", place };
}

/** A slide's aim (`slideSlot`): nothing within the dead zone of the press, the hub's own aside. */
export function slideAim(center: Point, press: Point, pointer: Point, count: number = FULL_RING): Aim {
  const aim = aimAt(center, pointer, count);
  if (aim.zone === "place" && Math.hypot(pointer.x - press.x, pointer.y - press.y) < PRESS_DEAD_ZONE) return { zone: "press" };
  return aim;
}

/** The place of a dial of `count` the pointer points at, null over the hub, past it, or in no place. */
export function placeAt(center: Point, pointer: Point, count: number = FULL_RING): number | null {
  const aim = aimAt(center, pointer, count);
  return aim.zone === "place" ? aim.place : null;
}
