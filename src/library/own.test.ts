import { describe, expect, it } from "vitest";
import type { AgentPreset } from "@/agentPresets/types";
import type { FleetType } from "@/fleetTypes/types";
import type { InstalledPlugin } from "@/plugins/ipc";
import { ofKind, otherVersion, ownFleet, ownPlugin, ownPreset, sharedAs, standingOf } from "./own";
import { libraryItem } from "./testItem";

const preset = (id: string, name: string) => ({ id, name }) as AgentPreset;
const type = { id: "t", name: "Full audit", roles: [{ name: "Critic", presetId: "p1" }] } as FleetType;

describe("one of the user's own", () => {
  it("is shared under its name, so the same name replaces its own file", () => {
    const own = ownPreset(preset("p1", "Code Reviewer"));
    expect(own).toMatchObject({ kind: "preset", key: "code-reviewer" });
    const there = libraryItem("preset", "code-reviewer");
    expect(sharedAs(own, [libraryItem("fleet", "code-reviewer"), there])).toBe(there);
    expect(sharedAs(own, [])).toBeUndefined();
  });

  it("names a fleet type's presets by key only when they are shared, or go along", () => {
    const presets = [preset("p1", "Critic"), preset("p2", "Writer")];
    expect(ownFleet(type, presets, []).presets).toEqual({});
    expect(ownFleet(type, presets, [libraryItem("preset", "critic"), libraryItem("skill", "writer")]).presets).toEqual({ p1: "critic" });
    expect(ownFleet(type, presets, [], [presets[1]]).presets).toEqual({ p2: "writer" });
  });

  it("names a plugin by where others can get it, and leaves an unknown marketplace to be refused", () => {
    const plugin = { id: "linter@acme", marketplace: "acme", version: "1.2.0" } as InstalledPlugin;
    expect(ownPlugin(plugin, [{ name: "acme", source: "acme/tools", own: true }])).toEqual({
      kind: "plugin",
      key: "linter-acme",
      content: { plugin: "linter@acme", marketplace: "acme/tools", release: "1.2.0", description: "" },
    });
    expect(ownPlugin(plugin, []).content).toMatchObject({ marketplace: "" });
  });
});

describe("where an item stands", () => {
  it("is held before anything else, then lacks something, else is complete", () => {
    expect(standingOf(libraryItem("preset", "a"))).toBe("complete");
    expect(standingOf(libraryItem("preset", "a", { held: { why: "link", subject: "x" }, missingItems: [{ kind: "skill", key: "b" }] }))).toBe("held");
    for (const lack of [
      { missingItems: [{ kind: "skill" as const, key: "b" }] },
      { missingValues: [{ server: "db", name: "KEY" }] },
      { needs: [{ kind: "plugin" as const, name: "x@y", here: false }] },
    ])
      expect(standingOf(libraryItem("preset", "a", lack)), JSON.stringify(lack)).toBe("incomplete");
    // Not known is not missing.
    expect(standingOf(libraryItem("preset", "a", { needs: [{ kind: "skill", name: "x", here: null }] }))).toBe("complete");
  });

  it("says of a plugin whether it is installed, and in which version", () => {
    const content = { plugin: "linter@acme", marketplace: "acme/tools", release: "1.2.0", description: "" };
    const plugin = (installed: string | null) => libraryItem("plugin", "linter", { installed, content });
    expect([null, "1.2.0", "1.3.0"].map((version) => [standingOf(plugin(version)), otherVersion(plugin(version))])).toEqual([
      ["incomplete", false],
      ["complete", false],
      ["complete", true],
    ]);
  });

  it("is listed by kind", () => {
    const items = [libraryItem("skill", "a"), libraryItem("preset", "b"), libraryItem("skill", "c")];
    expect(ofKind(items, "skill").map((item) => item.key)).toEqual(["a", "c"]);
  });
});
