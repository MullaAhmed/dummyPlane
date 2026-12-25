import { describe, expect, it, vi } from "vitest";
import type { AgentPreset } from "@/agentPresets/types";
import type { FleetType } from "@/fleetTypes/types";
import { libraryItem } from "./testItem";
import type { Part } from "./types";
import { chosenOf, hereOf, missingLines, myFleets, myPlugins, myPresets, partGroups, rowLine, sameFile, toShare, type Yours } from "./view";

const sha = async (text: string) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)))].map((byte) => byte.toString(16).padStart(2, "0")).join("");

const preset = (id: string, name: string): AgentPreset => ({ id, name, agent: "claude", model: null, effort: null, permission: null, skills: [], plugins: [], mcpServers: [], subagents: [], carriedMcpServers: [], instructions: "" });
const fleet = (id: string, name: string, presetId: string | null): FleetType => ({
  id,
  name,
  description: "",
  playbook: "",
  roles: [{ name: "Reviewer", description: "", presetId, level: null, maxAtOnce: null, isolation: "own" }],
  phases: [],
  switches: { budgets: "enforced", planApproval: "whole" },
  maxActive: null,
  reportsFolder: "",
  scratchFolder: "",
  templateId: null,
});

const yours: Yours = { presets: [preset("p1", "Reviewer"), preset("p2", "Docs")], fleets: [fleet("f1", "Design audit", "p1")], plugins: [], marketplaces: [] };

describe("a row's line", () => {
  it("says where the item stands when that is news, else what it is for", () => {
    expect(rowLine(libraryItem("preset", "a", { description: "Reviews a change" }))).toBe("Reviews a change");
    expect(rowLine(libraryItem("preset", "a"))).toBeUndefined();
    expect(rowLine(libraryItem("preset", "a", { description: "x", held: { why: "newer", subject: "" } }))).toBe("Cannot be checked");
    expect(rowLine(libraryItem("preset", "a", { description: "x", needs: [{ kind: "skill", name: "review", here: false }] }))).toBe("Something is missing");
    // Not known is not missing.
    expect(rowLine(libraryItem("preset", "a", { needs: [{ kind: "skill", name: "review", here: null }] }))).toBeUndefined();
  });
});

describe("what is missing", () => {
  it("says each lack that makes an item incomplete, and nothing of what is here or not known", () => {
    const item = libraryItem("preset", "a", {
      missingItems: [{ kind: "skill", key: "lint" }],
      missingValues: [{ server: "docs", name: "TOKEN" }],
      needs: [
        { kind: "skill", name: "here", here: true },
        { kind: "plugin", name: "absent", here: false },
        { kind: "mcpServer", name: "unknown", here: null },
      ],
    });
    expect(missingLines(item)).toEqual(["The skill lint is not in this project", "The MCP server docs needs a value for TOKEN", "The plugin absent is not on this PC"]);
    expect(missingLines(libraryItem("plugin", "p"))).toEqual(["Not installed on this PC"]);
    expect(missingLines(libraryItem("plugin", "p", { installed: "1.0.0" }))).toEqual([]);
  });

  it("marks each need here, not here or not known", () => {
    expect([true, false, null].map(hereOf)).toEqual(["here", "missing", "unknown"]);
  });
});

it("groups what an item would run or read by kind, in one order", () => {
  const part = (what: Part["what"], name: string): Part => ({ what, name, path: null, digest: "", files: [] });
  expect(partGroups([part("server", "b"), part("item", "a"), part("server", "c")]).map((group) => [group.what, group.parts.map((p) => p.name)])).toEqual([
    ["item", ["a"]],
    ["server", ["b", "c"]],
  ]);
});

describe("what there is to share", () => {
  it("knows its own file again, whatever line ends git checked it out with", async () => {
    const text = '{\n  "name": "a"\n}\n';
    expect(await sameFile(text, await sha(text))).toBe(true);
    expect(await sameFile(text, await sha(text.replace(/\n/g, "\r\n")))).toBe(true);
    expect(await sameFile(text, await sha(text.replace("a", "b")))).toBe(false);
  });

  it("offers what is not shared yet, and what is shared as another file; never what is shared as it is", async () => {
    const items = [libraryItem("preset", "reviewer", { fileDigest: await sha("reviewer") }), libraryItem("preset", "docs", { fileDigest: await sha("older") })];
    const preview = vi.fn(async (own: { key: string }) => ({ text: own.key }));
    const offered = await toShare(myPresets({ ...yours, presets: [...yours.presets, preset("p3", "New one")] }), items, preview);
    expect(offered.map((one) => [one.name, one.differs])).toEqual([
      ["Docs", true],
      ["New one", false],
    ]);
    // Nothing to compare for one the Library does not have.
    expect(preview.mock.calls.map(([own]) => own.key)).toEqual(["reviewer", "docs"]);
  });

  it("offers one it cannot compare: no text, no file digest, a read that fails", async () => {
    const items = [libraryItem("preset", "reviewer", { fileDigest: null }), libraryItem("preset", "docs")];
    const offered = await toShare(myPresets(yours), items, async (own) => {
      if (own.key === "docs") throw new Error("no");
      return { text: null };
    });
    expect(offered.map((one) => one.differs)).toEqual([true, true]);
  });

  it("lists the plugins installed here, not what comes with the CLI nor what another project has", () => {
    const plugin = (id: string, group: "here" | "builtIn" | "elsewhere") => ({ id, name: id.split("@")[0], marketplace: "m", group }) as never;
    expect(myPlugins({ plugins: [plugin("a@m", "here"), plugin("b@m", "builtIn"), plugin("c@m", "elsewhere")], marketplaces: [] }).map((one) => one.name)).toEqual(["a"]);
  });
});

describe("an export", () => {
  const items = [libraryItem("skill", "lint"), libraryItem("preset", "docs")];
  const mine = () => [...myPresets(yours), ...myFleets(yours, items)];

  it("asks for the ticked shared items and the ticked own ones", () => {
    const chosen = chosenOf(new Set(["shared:skill:lint", "own:preset:p2"]), items, mine(), yours.presets);
    expect(chosen.shared).toEqual([{ kind: "skill", key: "lint" }]);
    expect(chosen.own.map((own) => own.key)).toEqual(["docs"]);
  });

  it("lets a fleet type name the own presets ticked with it, besides those the Library has", () => {
    // "Docs" is shared already; "Reviewer", the role's preset, is not: alone, the export would refuse the role.
    const alone = chosenOf(new Set(["own:fleet:f1"]), items, mine(), yours.presets);
    expect(alone.own[0].presets).toEqual({ p2: "docs" });
    const along = chosenOf(new Set(["own:fleet:f1", "own:preset:p1"]), items, mine(), yours.presets);
    expect(along.own.find((own) => own.kind === "fleet")!.presets).toEqual({ p1: "reviewer", p2: "docs" });
  });
});
