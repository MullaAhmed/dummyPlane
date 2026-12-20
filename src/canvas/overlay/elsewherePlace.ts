import type { Rect } from "../groups";

/*
 * Where the card of an agent of another canvas stands (./ElsewhereCards.tsx): beside the agent it is linked to, clear of
 * every node and group. It is no element of the scene, so nothing makes room for it: it takes the nearest free place,
 * and moves on when a node comes to stand there. Dragged, it keeps its distance from its agent, while that is free.
 */

/** The card's size, in the scene's units: one for all, so that a place can be told before it is drawn. */
export const CARD = { width: 288, height: 204 };
/** Between the agent and its card: room for the wire to be seen. */
export const CARD_GAP = 96;
/** What a card keeps clear of. */
const AIR = 28;
/** How far out it looks, and how many places along each side. */
const RINGS = 5;
const ALONG = 4;

export interface Point {
  x: number;
  y: number;
}

/** A card to place: its agent's box, the box it stands clear of (its agent's group's, else its own), and the user's drag. */
export interface CardToPlace {
  id: string;
  host: Rect;
  around: Rect;
  offset?: { dx: number; dy: number };
}

const overlaps = (a: Rect, b: Rect, air: number) => a.x < b.x + b.width + air && b.x < a.x + a.width + air && a.y < b.y + b.height + air && b.y < a.y + a.height + air;
const boxAt = ({ x, y }: Point): Rect => ({ x, y, ...CARD });

/** The places around `around`, the nearest first: right of it, left, below, above; then along each side, then further out. */
function* placesAround(host: Rect, around: Rect): Generator<Point> {
  const middle = { x: host.x + (host.width - CARD.width) / 2, y: host.y + (host.height - CARD.height) / 2 };
  for (let ring = 0; ring < RINGS; ring++) {
    const out = CARD_GAP + ring * (CARD.width + AIR);
    for (let step = 0; step <= ALONG; step++) {
      for (const along of step === 0 ? [0] : [step, -step]) {
        const y = middle.y + along * (CARD.height + AIR);
        const x = middle.x + along * (CARD.width + AIR);
        yield { x: around.x + around.width + out, y };
        yield { x: around.x - out - CARD.width, y };
        yield { x, y: around.y + around.height + out };
        yield { x, y: around.y - out - CARD.height };
      }
    }
  }
}

/**
 * The corner of each card. `nodes`: every node's box, which no card covers; `groups`: the groups' frames, which a card
 * stays out of unless the user dragged it in, as it is no member.
 */
export function placeCards(cards: readonly CardToPlace[], nodes: readonly Rect[], groups: readonly Rect[]): Record<string, Point> {
  const placed: Record<string, Point> = {};
  const taken: Rect[] = [];
  const free = (box: Rect, among: readonly Rect[]) => !among.some((other) => overlaps(box, other, AIR)) && !taken.some((other) => overlaps(box, other, AIR));
  // Those the user put somewhere first: the others go round them.
  for (const card of [...cards].sort((a, b) => Number(b.offset !== undefined) - Number(a.offset !== undefined))) {
    let at: Point | undefined;
    if (card.offset) {
      const dragged = { x: card.host.x + card.offset.dx, y: card.host.y + card.offset.dy };
      if (!nodes.some((node) => overlaps(boxAt(dragged), node, 0)) && free(boxAt(dragged), [])) at = dragged;
    }
    if (!at) {
      const clear = [...nodes, ...groups];
      for (const place of placesAround(card.host, card.around)) {
        if (!free(boxAt(place), clear)) continue;
        at = place;
        break;
      }
    }
    // A canvas full all round: beside it all the same, over what is there.
    at ??= { x: card.around.x + card.around.width + CARD_GAP, y: card.host.y };
    placed[card.id] = at;
    taken.push(boxAt(at));
  }
  return placed;
}

export interface Curve {
  from: Point;
  to: Point;
  c1: Point;
  c2: Point;
}

/** The wire from an agent to its card: a soft curve between the two sides that face each other. */
export function curveBetween(host: Rect, card: Rect): Curve {
  const middle = (r: Rect): Point => ({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
  const [a, b] = [middle(host), middle(card)];
  const right = card.x - (host.x + host.width);
  const left = host.x - (card.x + card.width);
  const below = card.y - (host.y + host.height);
  const above = host.y - (card.y + card.height);
  if (Math.max(right, left) >= Math.max(below, above)) {
    const way = right >= left ? 1 : -1;
    const from = { x: way > 0 ? host.x + host.width : host.x, y: a.y };
    const to = { x: way > 0 ? card.x : card.x + card.width, y: b.y };
    const pull = Math.max(24, Math.abs(to.x - from.x) / 2) * way;
    return { from, to, c1: { x: from.x + pull, y: from.y }, c2: { x: to.x - pull, y: to.y } };
  }
  const way = below >= above ? 1 : -1;
  const from = { x: a.x, y: way > 0 ? host.y + host.height : host.y };
  const to = { x: b.x, y: way > 0 ? card.y : card.y + card.height };
  const pull = Math.max(24, Math.abs(to.y - from.y) / 2) * way;
  return { from, to, c1: { x: from.x, y: from.y + pull }, c2: { x: to.x, y: to.y - pull } };
}

export const curvePath = ({ from, to, c1, c2 }: Curve): string => `M ${from.x} ${from.y} C ${c1.x} ${c1.y} ${c2.x} ${c2.y} ${to.x} ${to.y}`;

/** How finely the wire is followed to find where a press may take it. */
const STEPS = 48;

/**
 * The wire's lengths a press may take: those over no node, as the wire runs under them and a press there is the node's.
 */
export function openLengths({ from, to, c1, c2 }: Curve, nodes: readonly Rect[]): string {
  const at = (t: number): Point => {
    const [u, v] = [1 - t, t];
    const mix = (p: number, q: number, r: number, s: number) => u * u * u * p + 3 * u * u * v * q + 3 * u * v * v * r + v * v * v * s;
    return { x: mix(from.x, c1.x, c2.x, to.x), y: mix(from.y, c1.y, c2.y, to.y) };
  };
  let path = "";
  let drawing = false;
  for (let i = 0; i <= STEPS; i++) {
    const { x, y } = at(i / STEPS);
    const covered = nodes.some((node) => x >= node.x && x <= node.x + node.width && y >= node.y && y <= node.y + node.height);
    // The agent's own edge is the wire's start: the end of a length, not the inside of a node.
    if (covered && i > 0 && i < STEPS) {
      drawing = false;
      continue;
    }
    path += `${drawing ? "L" : "M"} ${Math.round(x)} ${Math.round(y)} `;
    drawing = true;
  }
  return path.trim();
}
