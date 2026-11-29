import { describe, expect, it } from "vitest";
import type { SceneFrame } from "@/canvas/groups";
import {
  capturePreset,
  freePresetName,
  MAX_NAME,
  MAX_PRESETS,
  presetAgentCount,
  presetNameOf,
  presetsLeftOut,
  readPresets,
  storedPresets,
  withoutPreset,
  withPreset,
  type TeamPreset,
} from "./model";

const frame = (id: string, x: number, y: number, role: string, memberIds: string[], speciality?: string): SceneFrame =>
  ({ id, name: id.toUpperCase(), x, y, width: 800, height: 400, group: { role, pantheon: "egyptian", ...(speciality ? { speciality } : {}) }, memberIds }) as SceneFrame;
const plain = { id: "p", name: "dessin", x: 0, y: 0, width: 10, height: 10, group: null, memberIds: ["t9"] } as SceneFrame;
const agents: Record<string, string> = { a: "claude", b: "codex", c: "claude", d: "gemini" };

const input = (over: Partial<Parameters<typeof capturePreset>[0]> = {}) => ({
  frames: [frame("back", 1000, 500, "backend", ["a", "b"], "API"), frame("tests", 1900, 500, "testers", ["c"]), plain],
  agentOf: (id: string) => agents[id] as never,
  fleets: [{ id: "chef", name: "Chef" }, { id: "seul", name: "Seul" }],
  links: { chef: { groupIds: ["tests", "back", "p"], nodeIds: ["x"] }, seul: { groupIds: [], nodeIds: ["a"] } },
  ...over,
});

describe("capturePreset", () => {
  it("keeps the groups, their agents and the fleets linked to a group, positions relative to the top-left", () => {
    const preset = capturePreset(input(), "Dev HQ", "id1", 5)!;
    expect(preset).toMatchObject({ id: "id1", name: "Dev HQ", savedAt: 5 });
    expect(preset.groups).toEqual([
      { name: "BACK", role: "backend", speciality: "API", agents: ["claude", "codex"], x: 0, y: 0 },
      { name: "TESTS", role: "testers", agents: ["claude"], x: 900, y: 0 },
    ]);
    // Linked to a plain frame and a terminal too: only the groups stay; the fleet without a group is left out.
    expect(preset.fleets).toEqual([{ name: "Chef", groups: [1, 0] }]);
    expect(presetAgentCount(preset)).toBe(3);
  });

  it("keeps the fleet type of a fleet that has one, and no key for a Generic fleet", () => {
    const preset = capturePreset(input({ fleets: [{ id: "chef", name: "Chef", fleetTypeId: "t-audit" }, { id: "seul", name: "Seul" }], links: { chef: { groupIds: ["back"], nodeIds: [] }, seul: { groupIds: ["tests"], nodeIds: [] } } }), "X", "i", 1)!;
    expect(preset.fleets).toEqual([{ name: "Chef", groups: [0], fleetTypeId: "t-audit" }, { name: "Seul", groups: [1] }]);
    expect("fleetTypeId" in preset.fleets[1]).toBe(false);
  });

  it("leaves out a group without agent, and is null without any group to keep", () => {
    const preset = capturePreset(input({ frames: [frame("vide", 0, 0, "docs", []), frame("back", 40, 60, "backend", ["a"])] }), "X", "i", 1)!;
    expect(preset.groups.map((g) => g.name)).toEqual(["BACK"]);
    expect(preset.groups[0]).toMatchObject({ x: 0, y: 0 });
    expect(capturePreset(input({ frames: [plain] }), "X", "i", 1)).toBeNull();
  });

  it("drops a member whose agent is unknown", () => {
    const preset = capturePreset(input({ agentOf: (id) => (id === "a" ? ("claude" as never) : undefined) }), "X", "i", 1)!;
    expect(preset.groups[0].agents).toEqual(["claude"]);
  });
});

describe("readPresets", () => {
  const good: TeamPreset = { id: "1", name: "A", savedAt: 1, groups: [{ name: "G", role: "backend", agents: ["claude"], x: 0, y: 0 }], fleets: [{ name: "C", groups: [0] }] };

  // The preset as the setting holds it: its fleets are under the key they have always had, "orchestrators".
  const { fleets: goodFleets, ...goodFields } = good;
  const saved = { ...goodFields, orchestrators: goodFleets };

  it("reads a good list, and nothing from a damaged setting", () => {
    expect(readPresets({ version: 1, presets: [saved] })).toEqual([good]);
    for (const bad of [null, undefined, 3, "x", [], { version: 2, presets: [saved] }, { version: 1, presets: "no" }]) expect(readPresets(bad)).toEqual([]);
  });

  it("says how much of a saved setting it leaves out: nothing, some of its presets, or all of it", () => {
    expect(presetsLeftOut(null)).toBe("none");
    expect(presetsLeftOut({ version: 1, presets: [] })).toBe("none");
    expect(presetsLeftOut({ version: 1, presets: [saved] })).toBe("none");
    // A damaged preset among good ones: only it is left out.
    expect(presetsLeftOut({ version: 1, presets: [saved, { ...saved, id: "2", name: "" }] })).toBe("some");
    // Another version, another shape: it reads as an empty list, and the next save would replace what it holds.
    for (const other of [{ version: 2, presets: [saved] }, { presets: [saved] }, { version: 1, presets: "no" }, "x", 3, [saved]]) expect(presetsLeftOut(other), JSON.stringify(other)).toBe("all");
  });

  it("drops a preset that is invalid and keeps the others", () => {
    const broken = [
      { ...saved, id: "2", name: "" },
      { ...saved, id: "3", groups: [] },
      { ...saved, id: "4", groups: [{ ...good.groups[0], role: "nope" }] },
      { ...saved, id: "5", groups: [{ ...good.groups[0], agents: ["claude", "robot"] }] },
      { ...saved, id: "6", orchestrators: [{ name: "C", groups: [7] }] },
      { ...saved, id: "7", groups: [{ ...good.groups[0], agents: Array(13).fill("claude") }] },
      { ...saved, id: "8", groups: [{ ...good.groups[0], x: "left" }] },
    ];
    expect(readPresets({ version: 1, presets: [...broken, saved] })).toEqual([good]);
  });

  it("saves the fleets under the stored key, so an older build still reads them", () => {
    expect(storedPresets([good])).toEqual({ version: 1, presets: [saved] });
    expect(readPresets(storedPresets([good]))).toEqual([good]);
  });

  it("reads a preset saved before fleet types, whose fleets have none: they stay Generic", () => {
    const [read] = readPresets({ version: 1, presets: [saved] });
    expect(read.fleets).toEqual([{ name: "C", groups: [0] }]);
    expect("fleetTypeId" in read.fleets[0]).toBe(false);
  });

  it("keeps a fleet's type through a save and a read, and drops one that is not a text without losing the fleet", () => {
    const typed: TeamPreset = { ...good, fleets: [{ name: "C", groups: [0], fleetTypeId: "t-audit" }] };
    expect(storedPresets([typed]).presets[0]).toMatchObject({ orchestrators: [{ name: "C", groups: [0], fleetTypeId: "t-audit" }] });
    expect(readPresets(storedPresets([typed]))).toEqual([typed]);
    for (const fleetTypeId of [4, null, {}, "", "  "]) {
      expect(readPresets({ version: 1, presets: [{ ...goodFields, orchestrators: [{ name: "C", groups: [0], fleetTypeId }] }] }), String(fleetTypeId)).toEqual([good]);
    }
    expect(readPresets({ version: 1, presets: [{ ...goodFields, orchestrators: [{ name: "C", groups: [0], fleetTypeId: " t-audit " }] }] })[0].fleets[0].fleetTypeId).toBe("t-audit");
  });

  it("does not read the in-memory key as a stored one", () => {
    expect(readPresets({ version: 1, presets: [{ ...goodFields, fleets: goodFleets }] })).toEqual([]);
  });

  it("keeps at most 50 presets and trims names", () => {
    const many = Array.from({ length: MAX_PRESETS + 5 }, (_, i) => ({ ...saved, id: String(i), name: ` n${i} ` }));
    const read = readPresets({ version: 1, presets: many });
    expect(read).toHaveLength(MAX_PRESETS);
    expect(read[0].name).toBe("n0");
  });
});

describe("names and the list", () => {
  const preset = (name: string, id = name): TeamPreset => ({ id, name, savedAt: 1, groups: [{ name: "G", role: "docs", agents: ["claude"], x: 0, y: 0 }], fleets: [] });

  it("trims a name, refuses an empty one and cuts a long one", () => {
    expect(presetNameOf("  Dev   HQ ")).toBe("Dev HQ");
    expect(presetNameOf("   ")).toBeNull();
    expect(presetNameOf("x".repeat(MAX_NAME + 20))).toHaveLength(MAX_NAME);
  });

  it("never cuts a long name inside a character: an emoji at the limit goes whole, never as half of itself", () => {
    // Half an emoji is a lone surrogate, which the saved setting's JSON cannot carry to Rust.
    expect(presetNameOf(`${"a".repeat(MAX_NAME - 1)}😀 team`)).toBe("a".repeat(MAX_NAME - 1));
    expect(presetNameOf(`${"a".repeat(MAX_NAME - 2)}😀 team`)).toBe(`${"a".repeat(MAX_NAME - 2)}😀`);
  });

  it("finds a name of its own for a preset whose name another took, as agents' names go, within the limit", () => {
    const list = [preset("Dev HQ", "1"), preset("dev hq 2", "2")];
    expect(freePresetName(list, "QA")).toBe("QA");
    expect(freePresetName(list, "DEV HQ")).toBe("DEV HQ 3");
    const long = "x".repeat(MAX_NAME);
    expect(freePresetName([preset(long, "3")], long)).toBe(`${"x".repeat(MAX_NAME - 2)} 2`);
  });

  it("replaces a preset of the same name whatever the case, else appends, and is full at 50", () => {
    const list = [preset("Dev HQ", "1"), preset("Tests", "2")];
    expect(withPreset(list, preset("dev hq", "9"))!.map((p) => p.id)).toEqual(["9", "2"]);
    expect(withPreset(list, preset("Docs", "3"))!.map((p) => p.id)).toEqual(["1", "2", "3"]);
    const full = Array.from({ length: MAX_PRESETS }, (_, i) => preset(`p${i}`));
    expect(withPreset(full, preset("new"))).toBeNull();
    expect(withPreset(full, preset("P3", "z"))).not.toBeNull();
  });

  it("removes a preset by id", () => {
    expect(withoutPreset([preset("A", "1"), preset("B", "2")], "1").map((p) => p.id)).toEqual(["2"]);
  });
});
