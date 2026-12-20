import { expect, it } from "vitest";
import type { Rect } from "../groups";
import { CARD, CARD_GAP, curveBetween, openLengths, placeCards } from "./elsewherePlace";

const host: Rect = { x: 0, y: 0, width: 600, height: 420 };
const place = (nodes: Rect[], groups: Rect[] = [], more: object = {}) => placeCards([{ id: "a", host, around: host, ...more }], [host, ...nodes], groups).a;
const clear = (at: { x: number; y: number }, rect: Rect) => at.x >= rect.x + rect.width || at.x + CARD.width <= rect.x || at.y >= rect.y + rect.height || at.y + CARD.height <= rect.y;

it("stands right of its agent, at its middle", () => {
  expect(place([])).toEqual({ x: 600 + CARD_GAP, y: (420 - CARD.height) / 2 });
});

it("takes the next free side when a node stands there, and never covers one", () => {
  const right: Rect = { x: 700, y: 0, width: 600, height: 420 };
  expect(place([right])).toEqual({ x: -CARD_GAP - CARD.width, y: (420 - CARD.height) / 2 });
  // Boxed in on the four sides: further out, still over nothing.
  const all = [right, { x: -700, y: 0, width: 600, height: 420 }, { x: 0, y: 520, width: 600, height: 420 }, { x: 0, y: -520, width: 600, height: 420 }];
  const at = place(all);
  for (const node of [host, ...all]) expect(clear(at, node)).toBe(true);
});

it("stays out of its agent's group, which it is no member of", () => {
  const group: Rect = { x: -40, y: -40, width: 1400, height: 500 };
  expect(place([], [group], { around: group }).x).toBe(1360 + CARD_GAP);
});

it("keeps where the user dragged it, from its agent, and gives way to a node that comes to stand there", () => {
  const offset = { dx: 900, dy: 300 };
  expect(place([], [], { offset })).toEqual({ x: 900, y: 300 });
  const moved = { ...host, x: 1000 };
  expect(placeCards([{ id: "a", host: moved, around: moved, offset }], [moved], []).a).toEqual({ x: 1900, y: 300 });
  const at = place([{ x: 950, y: 320, width: 400, height: 300 }], [], { offset });
  expect(at).not.toEqual({ x: 900, y: 300 });
  expect(clear(at, { x: 950, y: 320, width: 400, height: 300 })).toBe(true);
});

it("puts two cards of one agent side by side, not on each other", () => {
  const both = placeCards([{ id: "a", host, around: host }, { id: "b", host, around: host }], [host], []);
  expect(clear(both.a, { ...both.b, ...CARD })).toBe(true);
});

it("leaves a press on a node the wire runs under to that node", () => {
  const card = { x: 2000, y: 100, ...CARD };
  const curve = curveBetween(host, card);
  expect([curve.from.x, curve.to.x]).toEqual([600, 2000]);
  // Whole when nothing is in its way; in two lengths round a node in the middle.
  expect(openLengths(curve, [host]).match(/M/g)).toHaveLength(1);
  const between: Rect = { x: 1000, y: 0, width: 500, height: 500 };
  const path = openLengths(curve, [host, between]);
  expect(path.match(/M/g)).toHaveLength(2);
  const xs = [...path.matchAll(/[ML] (-?\d+)/g)].map((m) => Number(m[1]));
  expect(xs.some((x) => x > 1000 && x < 1500)).toBe(false);
});
