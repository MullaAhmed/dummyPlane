import { describe, expect, it, vi } from "vitest";
import { slotAt, slotPosition } from "./gesture";
import { RINGS, type RingSlot } from "./rings";

vi.mock("@excalidraw/excalidraw", () => ({}));

/**
 * The petals' layout is the user's and stays (2026-12-26: "i love the petal layout"): how many each ring has, their order
 * and where they stand, written out as they were before the wheel's look was drawn anew.
 */
describe("the petals' layout, kept through the new look", () => {
  it("keeps the number of petals of each ring", () => {
    expect(Object.fromEntries(Object.entries(RINGS).map(([kind, slots]) => [kind, slots.length]))).toEqual({ canvas: 8, terminal: 8, group: 8, fleet: 7, selection: 8 });
  });

  it("keeps each ring's petals in their order, clockwise from the top", () => {
    const name = (slot: RingSlot) => slot.key ?? (typeof slot.command === "string" ? slot.command : slot.command === null ? "more" : "own");
    expect(Object.fromEntries(Object.entries(RINGS).map(([kind, slots]) => [kind, slots.map(name)]))).toMatchInlineSnapshot(`
      {
        "canvas": [
          "launch.default",
          "launch.second",
          "agent.inFolder",
          "agent.fleet",
          "drawing.paste",
          "scene.arrange",
          "agent.other",
          "studio.kanban",
        ],
        "fleet": [
          "fleet.write",
          "fleet.rename",
          "fleet.remove",
          "fleet.link",
          "fleet.paste",
          "fleet.note",
          "more",
        ],
        "group": [
          "group.addAgent",
          "group.rename",
          "group.linkFleet",
          "group.pause",
          "group.close",
          "group.arrange",
          "group.resume",
          "more",
        ],
        "selection": [
          "drawing.copy",
          "selection.grouping",
          "drawing.duplicate",
          "drawing.front",
          "drawing.delete",
          "drawing.back",
          "scene.arrangeSelection",
          "more",
        ],
        "terminal": [
          "terminal.review",
          "terminal.paste",
          "terminal.rename",
          "terminal.relaunch",
          "terminal.close",
          "terminal.note",
          "terminal.pauseResume",
          "more",
        ],
      }
    `);
  });

  it("keeps each petal's place and its share of the circle, 45 degrees each from the top", () => {
    expect(Array.from({ length: 8 }, (_, slot) => slotPosition(slot, 8))).toEqual([
      { x: 0, y: -108 }, { x: 76, y: -76 }, { x: 108, y: 0 }, { x: 76, y: 76 },
      { x: 0, y: 108 }, { x: -76, y: 76 }, { x: -108, y: 0 }, { x: -76, y: -76 },
    ]);
    const at = (degrees: number) => slotAt({ x: 0, y: 0 }, { x: 110 * Math.sin((degrees * Math.PI) / 180), y: -110 * Math.cos((degrees * Math.PI) / 180) }, 8);
    for (let slot = 0; slot < 8; slot++) expect([at(slot * 45 - 22), at(slot * 45), at(slot * 45 + 22)]).toEqual([slot, slot, slot]);
  });
});
