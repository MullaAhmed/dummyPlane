// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import { ALIASES, ICONS, type IconName } from "./icons";
import { RINGS, type RingKind, type RingSlot } from "@/radial/rings";
import { arrangePetals } from "@/radial/petals";
import { COMMANDS } from "@/commands/registry";

vi.mock("@excalidraw/excalidraw", () => ({}));

const ctx = { project: true, workspaceId: "w1", terminalCount: 1, terminalId: "batman", at: { x: 0, y: 0 }, groupId: "g1", fleetId: "chef" };

/** Every glyph a ring or an arc can show, with where it stands. */
function ringGlyphs(): { where: string; glyph: unknown }[] {
  const out: { where: string; glyph: unknown }[] = [];
  const visit = (where: string, slot: RingSlot) => {
    out.push({ where, glyph: slot.icon });
    if (slot.iconOf) out.push({ where: `${where} (of the moment)`, glyph: slot.iconOf(ctx) });
  };
  for (const kind of Object.keys(RINGS) as RingKind[]) {
    RINGS[kind].forEach((slot, i) => {
      visit(`${kind}[${i}]`, slot);
      slot.arc?.(ctx).forEach((petal, j) => visit(`${kind}[${i}] arc[${j}]`, petal));
    });
  }
  arrangePetals(() => null)(ctx).forEach((petal, i) => visit(`layout[${i}]`, petal));
  return out;
}

describe("the icon map", () => {
  const values = Object.values(ICONS) as unknown[];

  it("gives no two meanings the same glyph unless it declares them aliases", () => {
    const names = Object.keys(ICONS) as IconName[];
    const shared: [IconName, IconName][] = [];
    names.forEach((a, i) => names.slice(i + 1).forEach((b) => ICONS[a] === ICONS[b] && shared.push([a, b])));
    expect(shared).toEqual(ALIASES.map(([a, b]) => [a, b]));
  });

  it("tells a terminal's two copy-link rows apart by their glyphs", () => {
    const glyph = (id: string) => COMMANDS.find((c) => c.id === id)?.icon;
    expect([glyph("terminal.copyLink"), glyph("terminal.copyDummyPlaneLink")]).toEqual(["copyLink", "copyAddress"]);
  });

  it("holds the glyph of every chip of every ring and every layout, in its place of the moment too", () => {
    const outside = ringGlyphs().filter(({ glyph }) => !values.includes(glyph));
    // An agent's launch shows the agent's own mark (AgentMark), never a glyph of the map.
    expect(outside.map(({ where }) => where).filter((where) => !/^canvas\[[01]\] \(of the moment\)$|arc\[\d+\]$/.test(where))).toEqual([]);
  });

  it("keeps the Fleet's glyph for the Fleet, Close for closing and, on the rings, Trash for deleting a drawing only", () => {
    expect(ICONS.fleet).toBe(ICONS.linkFleet);
    expect(RINGS.canvas.find((s) => s.short === "fleet")?.icon).toBe(ICONS.fleet);
    expect(RINGS.fleet.find((s) => s.short === "close")?.icon).toBe(ICONS.close);
    const trash = ringGlyphs().filter(({ glyph }) => glyph === ICONS.delete).map(({ where }) => where);
    expect(trash).toEqual(["selection[4]"]);
    // The tree layout is no Fleet, the grid layout no Arrange.
    const [grid, , , , , , tree] = arrangePetals(() => null)(ctx);
    expect([grid.icon, tree.icon]).toEqual([ICONS.layoutGrid, ICONS.layoutTree]);
    expect([ICONS.layoutGrid, ICONS.layoutTree]).not.toContain(ICONS.arrange);
    expect([ICONS.layoutGrid, ICONS.layoutTree]).not.toContain(ICONS.fleet);
  });
});
