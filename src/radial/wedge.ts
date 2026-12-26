import { DIAL_RADIUS, HUB_RADIUS, INNER_RADIUS, WEDGE_CORNER, WEDGE_GAP } from "./gesture";

/**
 * The outline of a wedge of the dial, as Open Tangerine draws its wheel (RadialView.swift, WedgeShape): the band from
 * INNER_RADIUS to DIAL_RADIUS, its share of the circle less half the gap on each side, its four corners rounded. An SVG
 * path in a box of the dial's size, the dial's center at its middle: a wedge's button clips itself to it, and draws its
 * edge along it.
 */

const fmt = (n: number) => +n.toFixed(2);

/** The corners' radius: WEDGE_CORNER, smaller where a narrow wedge cannot take it (Tangerine's limit). */
export function wedgeCorner(count: number): number {
  const slice = (2 * Math.PI) / Math.max(count, 1);
  const s = Math.sin(slice * 0.34);
  const limit = (INNER_RADIUS * s - WEDGE_GAP / 2) / (1 - s);
  return Math.max(4, Math.min(WEDGE_CORNER, limit));
}

/**
 * Wedge `slot` of a ring of `count`, clockwise from the top. Angles are a circle's own (counter-clockwise, 0 at the
 * right) and turned into the screen's (y down) at the last step. A ring of one is the whole band, with no gap.
 */
export function wedgePath(slot: number, count: number, r0: number = INNER_RADIUS, r1: number = DIAL_RADIUS): string {
  const c = DIAL_RADIUS;
  if (count <= 1) {
    // Two circles, the hole cut by the even-odd rule.
    const ring = (r: number) => `M${fmt(c - r)} ${c}A${r} ${r} 0 1 0 ${fmt(c + r)} ${c}A${r} ${r} 0 1 0 ${fmt(c - r)} ${c}Z`;
    return ring(r1) + ring(r0);
  }
  const slice = (2 * Math.PI) / count;
  const mid = Math.PI / 2 - slice * slot;
  const a0 = mid - slice / 2;
  const a1 = mid + slice / 2;
  const k = wedgeCorner(count);
  const half = WEDGE_GAP / 2;
  const phiOuter = Math.asin((k + half) / (r1 - k));
  const phiInner = Math.asin((k + half) / (r0 + k));
  const point = (r: number, a: number) => ({ x: c + Math.cos(a) * r, y: c - Math.sin(a) * r });
  // The unit vector toward a larger angle, across the side at angle `a`, on the screen.
  const across = (a: number) => ({ x: -Math.sin(a), y: -Math.cos(a) });
  const move = (p: { x: number; y: number }, v: { x: number; y: number }, d: number) => ({ x: p.x + v.x * d, y: p.y + v.y * d });
  const xy = (p: { x: number; y: number }) => `${fmt(p.x)} ${fmt(p.y)}`;

  const outerStart = point(r1, a0 + phiOuter);
  const outerEnd = point(r1, a1 - phiOuter);
  const outerEndTangent = move(point(r1 - k, a1 - phiOuter), across(a1), k);
  const innerEndTangent = move(point(r0 + k, a1 - phiInner), across(a1), k);
  const innerEnd = point(r0, a1 - phiInner);
  const innerStart = point(r0, a0 + phiInner);
  const innerStartTangent = move(point(r0 + k, a0 + phiInner), across(a0), -k);
  const outerStartTangent = move(point(r1 - k, a0 + phiOuter), across(a0), -k);
  const largeOuter = a1 - phiOuter - (a0 + phiOuter) > Math.PI ? 1 : 0;
  const largeInner = a1 - phiInner - (a0 + phiInner) > Math.PI ? 1 : 0;
  const corner = `A${fmt(k)} ${fmt(k)} 0 0 0`;
  // Round the wedge the way the screen turns: the outer arc and the corners counter-clockwise, the inner arc back.
  return [
    `M${xy(outerStart)}`,
    `A${r1} ${r1} 0 ${largeOuter} 0 ${xy(outerEnd)}`,
    `${corner} ${xy(outerEndTangent)}`,
    `L${xy(innerEndTangent)}`,
    `${corner} ${xy(innerEnd)}`,
    `A${r0} ${r0} 0 ${largeInner} 1 ${xy(innerStart)}`,
    `${corner} ${xy(innerStartTangent)}`,
    `L${xy(outerStartTangent)}`,
    `${corner} ${xy(outerStart)}`,
    "Z",
  ].join("");
}

/** The outline of the hub, in the same box. */
const HUB_PATH = `M${DIAL_RADIUS - HUB_RADIUS} ${DIAL_RADIUS}a${HUB_RADIUS} ${HUB_RADIUS} 0 1 0 ${2 * HUB_RADIUS} 0a${HUB_RADIUS} ${HUB_RADIUS} 0 1 0 ${-2 * HUB_RADIUS} 0Z`;

/** What a dial of `count` covers: its wedges at `places` (an empty place has none) and its hub, as one path (even-odd). */
export function dialPath(places: readonly number[], count: number): string {
  return places.map((place) => wedgePath(place, count)).join("") + HUB_PATH;
}

const maskLayer = (path: string): string => {
  const side = 2 * DIAL_RADIUS;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${side} ${side}"><path fill-rule="evenodd" d="${path}"/></svg>`;
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
};

/**
 * The mask of the dial's one layer of glass: its wedges at `places` and its hub, and nothing between them, where what lies
 * behind shows sharp. One mask image per outline, never one for them all: a petal that is picked leaves the list, and the
 * others keep images already drawn, where a new image would leave the glass unmasked or gone until it loads.
 */
export function glassMask(places: readonly number[], count: number): string {
  return [...places.map((place) => wedgePath(place, count)), HUB_PATH].map(maskLayer).join(", ");
}
