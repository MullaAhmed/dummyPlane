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
  DIAL_RADIUS,
  INNER_RADIUS,
  LABEL_H,
  LABEL_RADIUS,
  labelWidth,
  LIFT_SCALE,
  REACH,
  WEDGE_GAP,
} from "./gesture";
import { wedgeCorner, wedgePath } from "./wedge";

/** The box of a wedge's glyph and name, from the dial's center, for a ring of `count`: its center and the box round it. */
function labelBox(slot: number, count: number) {
  const { x, y } = slotPosition(slot, count);
  const w = labelWidth(count);
  return { left: x - w / 2, right: x + w / 2, top: y - LABEL_H / 2, bottom: y + LABEL_H / 2 };
}
/** The gap between two boxes: negative when they overlap, else the larger of the two axes' (the clear space). */
function gapBetween(a: ReturnType<typeof labelBox>, b: ReturnType<typeof labelBox>): number {
  return Math.max(Math.max(a.left, b.left) - Math.min(a.right, b.right), Math.max(a.top, b.top) - Math.min(a.bottom, b.bottom));
}

describe("the dial's geometry", () => {
  it("sizes the dial as Open Tangerine's wheel: wedges from 64 to 150, a gap of 4, the hub filling the hole, a hit circle 16 px past it", () => {
    expect([INNER_RADIUS, DIAL_RADIUS, WEDGE_GAP, HUB_RADIUS, HIT_RADIUS]).toEqual([64, 150, 4, 60, 166]);
    expect([LABEL_RADIUS, LABEL_H, POP, LIFT_SCALE]).toEqual([108, 40, 4, 1.025]);
    // A slide released over the hub chooses nothing.
    expect(DEAD_ZONE).toBe(HUB_RADIUS);
    // The wedge pointed at, moved out and grown, still within the dial's reach.
    expect(REACH).toBeGreaterThanOrEqual(DIAL_RADIUS * LIFT_SCALE + POP);
  });

  it("gives a name the chord of its wedge, never wider than the band, room for the longest short names on a ring of 8", () => {
    expect(labelWidth(8)).toBe(76);
    expect([1, 2, 3, 4, 5, 6, 7].map(labelWidth).every((w) => w === 78)).toBe(true);
    // "Leave group" measures 71 in Inter at 12/500.
    expect(labelWidth(8)).toBeGreaterThanOrEqual(71);
  });

  it("sets each wedge's glyph and name clockwise from the top, on one circle", () => {
    expect([0, 2, 4, 6].map((slot) => slotPosition(slot))).toEqual([
      { x: 0, y: -108 },
      { x: 108, y: 0 },
      { x: 0, y: 108 },
      { x: -108, y: 0 },
    ]);
    // The diagonals, alike.
    const [ne, se, sw, nw] = [1, 3, 5, 7].map((slot) => slotPosition(slot));
    expect(ne.x).toBe(-ne.y);
    expect([se, sw, nw]).toEqual([
      { x: ne.x, y: -ne.y },
      { x: -ne.x, y: -ne.y },
      { x: -ne.x, y: ne.y },
    ]);
    expect(Math.abs(Math.hypot(ne.x, ne.y) - 108)).toBeLessThan(1);
  });

  it("moves the wedge pointed at 4 px out, along its direction", () => {
    expect([popOffset(0), popOffset(2), popOffset(4)]).toEqual([
      { x: 0, y: -4 },
      { x: 4, y: 0 },
      { x: 0, y: 4 },
    ]);
  });

  it("never lets two wedges' names overlap, at any count from 2 to 8", () => {
    for (let count = 2; count <= 8; count++) {
      for (let slot = 0; slot < count; slot++) {
        const next = (slot + 1) % count;
        expect(gapBetween(labelBox(slot, count), labelBox(next, count)), `${slot}/${count}`).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it("keeps every name inside its band: never over the hub, never past the dial, a name at the side included", () => {
    for (let count = 1; count <= 8; count++) {
      for (let slot = 0; slot < count; slot++) {
        const { x, y } = slotPosition(slot, count);
        const half = labelWidth(count) / 2;
        // The line of the name runs across the box; its two ends stay between the hub's gap and the dial's edge.
        for (const end of [x - half, x + half]) {
          const r = Math.hypot(end, y);
          expect(r, `${slot}/${count}`).toBeLessThan(DIAL_RADIUS);
          expect(r, `${slot}/${count}`).toBeGreaterThan(INNER_RADIUS);
        }
      }
    }
  });

  it("draws a wedge as a closed path in the dial's box, its corners rounded 14 px, less on a wedge too narrow for them", () => {
    const path = wedgePath(0, 8);
    expect(path.startsWith("M")).toBe(true);
    expect(path.endsWith("Z")).toBe(true);
    // Every point of the outline lies in the band, the dial's center at (150, 150).
    const numbers = path.match(/-?\d+(\.\d+)?/g)!.map(Number);
    expect(Math.min(...numbers)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...numbers)).toBeLessThanOrEqual(2 * DIAL_RADIUS);
    expect(wedgeCorner(8)).toBe(14);
    expect(wedgeCorner(1)).toBe(14);
    // A ring of one is the whole band, its hole cut out.
    expect(wedgePath(0, 1).match(/M/g)).toHaveLength(2);
  });

  it("points at the wedge in the pointer's direction, from the hub out to 16 px past the dial", () => {
    const center = { x: 300, y: 300 };
    const toward = (dx: number, dy: number) => slotAt(center, { x: 300 + dx, y: 300 + dy });
    expect([toward(0, -100), toward(70, -70), toward(100, 0), toward(70, 70), toward(0, 100), toward(-70, 70), toward(-100, 0), toward(-70, -70)]).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7,
    ]);
    // On the hub: nothing; in the gap round it: the wedge.
    expect([toward(0, -30), toward(0, -59), toward(0, -61)]).toEqual([null, null, 0]);
    // Past the dial: still the wedge, within the slack; beyond, nothing.
    expect([toward(0, -150), toward(0, -166), toward(0, -167)]).toEqual([0, 0, null]);
    // A gap between two wedges belongs to the one whose share it is in.
    expect([toward(38, -100), toward(43, -100)]).toEqual([0, 1]);
  });

  it("spreads a ring of fewer wedges evenly, with no empty place", () => {
    expect([0, 1, 2, 3].map((slot) => slotPosition(slot, 4))).toEqual([
      { x: 0, y: -108 },
      { x: 108, y: 0 },
      { x: 0, y: 108 },
      { x: -108, y: 0 },
    ]);
    const center = { x: 300, y: 300 };
    const toward = (dx: number, dy: number) => slotAt(center, { x: 300 + dx, y: 300 + dy }, 4);
    expect([toward(0, -100), toward(100, 0), toward(0, 100), toward(-100, 0)]).toEqual([0, 1, 2, 3]);
    // Five wedges: a fifth of the circle each, the second one up and to the right.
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
    expect(ringCenter({ x: 10, y: 10 }, window)).toEqual({ x: REACH + 8, y: REACH + 8 });
    expect(ringCenter({ x: 995, y: 795 }, window)).toEqual({ x: 1000 - REACH - 8, y: 800 - REACH - 8 });
  });

  it("keeps the dial whole under the title bar at the 960x600 minimum: its top 8 px below the bar, wherever the click was", () => {
    const area = ringArea({ innerWidth: 960, innerHeight: 600 });
    expect(area).toEqual({ width: 960, height: 600, top: TITLE_BAR_HEIGHT });
    // The ring-on-canvas frame: a click at y 152 put the wheel's top at y 6, over the title bar.
    const center = ringCenter({ x: 480, y: 152 }, area);
    expect(center).toEqual({ x: 480, y: TITLE_BAR_HEIGHT + 8 + REACH });
    expect(center.y - REACH).toBe(OVERLAY_TOP);
    // Still whole at the bottom (2 x 166 fits the 562 under the bar), and a click in the middle stays where it was.
    expect(ringCenter({ x: 480, y: 599 }, area).y + REACH).toBe(600 - 8);
    expect(2 * (REACH + 8)).toBeLessThanOrEqual(600 - TITLE_BAR_HEIGHT);
    expect(ringCenter({ x: 480, y: 300 }, area)).toEqual({ x: 480, y: 300 });
  });
});

describe("what the pointer is over, on the ring or in a level of it", () => {
  const center = { x: 300, y: 300 };
  const over = (dx: number, dy: number, count?: number) => aimAt(center, { x: 300 + dx, y: 300 + dy }, count);

  it("tells the hub from a place of the dial from past it", () => {
    expect(over(0, -30)).toEqual({ zone: "hub" });
    expect(over(0, -59)).toEqual({ zone: "hub" });
    expect(over(0, -100)).toEqual({ zone: "place", place: 0 });
    expect(over(100, 0)).toEqual({ zone: "place", place: 2 });
    expect(over(0, -166)).toEqual({ zone: "place", place: 0 });
    expect(over(0, -167)).toEqual({ zone: "out" });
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
