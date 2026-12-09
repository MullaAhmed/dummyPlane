import { describe, expect, it } from "vitest";
import { TITLE_BAR_HEIGHT } from "@/shell/layout";
import { OVERLAY_TOP } from "@/shell/overlayBounds";
import {
  aimAt,
  placeAt,
  POP,
  slideAim,
  DEAD_ZONE,
  HIT_RADIUS,
  HUB_RADIUS,
  isSlide,
  popOffset,
  ringArea,
  ringCenter,
  slideSlot,
  slotAt,
  slotPosition,
  CHIP_H,
  CHIP_RING,
  CHIP_W,
  DIAL_RADIUS,
} from "./gesture";

/** A chip's rectangle, from the dial's center, for a ring of `count`: its center and the 84 x 56 box round it. */
function chipBox(slot: number, count: number) {
  const { x, y } = slotPosition(slot, count);
  return { left: x - CHIP_W / 2, right: x + CHIP_W / 2, top: y - CHIP_H / 2, bottom: y + CHIP_H / 2 };
}
/** The gap between two chips' rectangles: negative when they overlap, else the larger of the two axes' (the clear space). */
function gapBetween(a: ReturnType<typeof chipBox>, b: ReturnType<typeof chipBox>): number {
  return Math.max(Math.max(a.left, b.left) - Math.min(a.right, b.right), Math.max(a.top, b.top) - Math.min(a.bottom, b.bottom));
}

describe("the dial's geometry", () => {
  it("sizes the dial: a hub, chips of 84 x 56 on a circle of 132, a disc of 192 and a hit circle 16 px past it", () => {
    expect([HUB_RADIUS, CHIP_RING, DIAL_RADIUS, HIT_RADIUS]).toEqual([56, 132, 192, 208]);
    expect([CHIP_W, CHIP_H, POP]).toEqual([84, 56, 4]);
    // A slide released over the hub chooses nothing.
    expect(DEAD_ZONE).toBe(HUB_RADIUS);
  });

  it("sets each chip's center clockwise from the top, on one circle", () => {
    expect([0, 2, 4, 6].map((slot) => slotPosition(slot))).toEqual([
      { x: 0, y: -132 },
      { x: 132, y: 0 },
      { x: 0, y: 132 },
      { x: -132, y: 0 },
    ]);
    // The diagonals, alike.
    const [ne, se, sw, nw] = [1, 3, 5, 7].map((slot) => slotPosition(slot));
    expect(ne.x).toBe(-ne.y);
    expect([se, sw, nw]).toEqual([
      { x: ne.x, y: -ne.y },
      { x: -ne.x, y: -ne.y },
      { x: -ne.x, y: ne.y },
    ]);
    expect(Math.hypot(ne.x, ne.y)).toBeCloseTo(132, 0);
  });

  it("moves the chip pointed at 4 px out, along its direction", () => {
    expect([popOffset(0), popOffset(2), popOffset(4)]).toEqual([
      { x: 0, y: -4 },
      { x: 4, y: 0 },
      { x: 0, y: 4 },
    ]);
  });

  it("never lets two chips overlap, at any count from 1 to 8: they clear each other by 8 px", () => {
    for (let count = 2; count <= 8; count++) {
      for (let slot = 0; slot < count; slot++) {
        const next = (slot + 1) % count;
        expect(gapBetween(chipBox(slot, count), chipBox(next, count)), `${slot}/${count}`).toBeGreaterThanOrEqual(8);
      }
    }
  });

  it("keeps every chip inside the disc, the pointed one's move out included", () => {
    for (let count = 1; count <= 8; count++) {
      for (let slot = 0; slot < count; slot++) {
        const box = chipBox(slot, count);
        const pop = popOffset(slot, count);
        for (const x of [box.left, box.right]) for (const y of [box.top, box.bottom]) expect(Math.hypot(x + pop.x, y + pop.y), `${slot}/${count}`).toBeLessThan(DIAL_RADIUS);
      }
    }
  });

  it("points at the chip in the pointer's direction, from the hub out to 16 px past the disc", () => {
    const center = { x: 300, y: 300 };
    const toward = (dx: number, dy: number) => slotAt(center, { x: 300 + dx, y: 300 + dy });
    expect([toward(0, -100), toward(70, -70), toward(100, 0), toward(70, 70), toward(0, 100), toward(-70, 70), toward(-100, 0), toward(-70, -70)]).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7,
    ]);
    // On the hub: nothing; just past the hub: the chip.
    expect([toward(0, -30), toward(0, -55), toward(0, -57)]).toEqual([null, null, 0]);
    // Past the disc: still the chip, within the slack; beyond, nothing.
    expect([toward(0, -192), toward(0, -208), toward(0, -209)]).toEqual([0, 0, null]);
    // A gap between two chips belongs to the one whose share it is in.
    expect([toward(38, -100), toward(43, -100)]).toEqual([0, 1]);
  });

  it("spreads a ring of fewer chips evenly, with no empty place", () => {
    expect([0, 1, 2, 3].map((slot) => slotPosition(slot, 4))).toEqual([
      { x: 0, y: -132 },
      { x: 132, y: 0 },
      { x: 0, y: 132 },
      { x: -132, y: 0 },
    ]);
    const center = { x: 300, y: 300 };
    const toward = (dx: number, dy: number) => slotAt(center, { x: 300 + dx, y: 300 + dy }, 4);
    expect([toward(0, -100), toward(100, 0), toward(0, 100), toward(-100, 0)]).toEqual([0, 1, 2, 3]);
    // Five chips: a fifth of the circle each, the second one up and to the right.
    expect(slotAt(center, { x: 300 + 100, y: 300 - 32 }, 5)).toBe(1);
    expect(slotAt(center, { x: 300 - 100, y: 300 - 32 }, 5)).toBe(4);
  });

  it("points at nothing within 24 px of the press, the ring moved off an edge (final review)", () => {
    const center = { x: 200, y: 200 };
    const press = { x: 290, y: 200 };
    expect(slideSlot(center, press, { x: 290, y: 215 })).toBeNull();
    expect(slideSlot(center, press, { x: 290, y: 230 })).toBe(2);
    expect(slideSlot(press, press, { x: 290, y: 260 })).toBe(4);
    // Back over the hub: nothing.
    expect(slideSlot(press, press, { x: 290, y: 240 })).toBeNull();
  });

  it("tells a slide from a click by 6 px", () => {
    expect(isSlide({ x: 0, y: 0 }, { x: 4, y: 4 })).toBe(false);
    expect(isSlide({ x: 0, y: 0 }, { x: 5, y: 5 })).toBe(true);
  });

  it("keeps the dial inside the window, 8 px from the edges", () => {
    const window = { width: 1000, height: 800 };
    expect(ringCenter({ x: 500, y: 400 }, window)).toEqual({ x: 500, y: 400 });
    expect(ringCenter({ x: 10, y: 10 }, window)).toEqual({ x: 200, y: 200 });
    expect(ringCenter({ x: 995, y: 795 }, window)).toEqual({ x: 800, y: 600 });
  });

  it("keeps the dial whole under the title bar at the 960x600 minimum: its top 8 px below the bar, wherever the click was", () => {
    const area = ringArea({ innerWidth: 960, innerHeight: 600 });
    expect(area).toEqual({ width: 960, height: 600, top: TITLE_BAR_HEIGHT });
    // The ring-on-canvas frame: a click at y 152 put the wheel's top at y 6, over the title bar.
    const center = ringCenter({ x: 480, y: 152 }, area);
    expect(center).toEqual({ x: 480, y: TITLE_BAR_HEIGHT + 8 + DIAL_RADIUS });
    expect(center.y - DIAL_RADIUS).toBe(OVERLAY_TOP);
    // Still whole at the bottom (2 x 200 fits the 562 under the bar), and a click in the middle stays where it was.
    expect(ringCenter({ x: 480, y: 599 }, area).y + DIAL_RADIUS).toBe(600 - 8);
    expect(2 * (DIAL_RADIUS + 8)).toBeLessThanOrEqual(600 - TITLE_BAR_HEIGHT);
    expect(ringCenter({ x: 480, y: 300 }, area)).toEqual({ x: 480, y: 300 });
  });
});

describe("what the pointer is over, on the ring or in a level of it", () => {
  const center = { x: 300, y: 300 };
  const over = (dx: number, dy: number, count?: number) => aimAt(center, { x: 300 + dx, y: 300 + dy }, count);

  it("tells the hub from a place of the dial from past it", () => {
    expect(over(0, -30)).toEqual({ zone: "hub" });
    expect(over(0, -55)).toEqual({ zone: "hub" });
    expect(over(0, -100)).toEqual({ zone: "place", place: 0 });
    expect(over(100, 0)).toEqual({ zone: "place", place: 2 });
    expect(over(0, -208)).toEqual({ zone: "place", place: 0 });
    expect(over(0, -209)).toEqual({ zone: "out" });
  });

  it("takes the places of a level of fewer entries from the same dial, evenly", () => {
    expect([over(0, -100, 5), over(95, -31, 5), over(59, 81, 5), over(-59, 81, 5), over(-95, -31, 5)].map((aim) => (aim.zone === "place" ? aim.place : null))).toEqual([0, 1, 2, 3, 4]);
    expect(placeAt(center, { x: 300, y: 300 + 100 }, 2)).toBe(1);
    expect(placeAt(center, { x: 300, y: 300 - 30 }, 2)).toBeNull();
  });

  it("points a slide at nothing near the press, the hub aside: back over it, it is the hub", () => {
    const edge = { x: 200, y: 200 };
    const press = { x: 290, y: 200 };
    expect(slideAim(edge, press, { x: 290, y: 215 })).toEqual({ zone: "press" });
    expect(slideAim(edge, press, { x: 290, y: 230 })).toEqual({ zone: "place", place: 2 });
    expect(slideAim(press, press, { x: 290, y: 240 })).toEqual({ zone: "hub" });
    expect(slideAim(press, press, { x: 290, y: 420 })).toEqual({ zone: "out" });
  });
});
