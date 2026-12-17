import { describe, expect, it } from "vitest";
import { proposalDiff, type DiffRow } from "./proposalDiff";
import { BLANK_PRESET } from "./store";
import type { AgentPreset, CarriedMcpServer } from "./types";

/** The rows a proposal's card shows: only what Apply would change, a looser permission marked. */

const preset = (extra: Partial<AgentPreset> = {}): AgentPreset => ({ ...BLANK_PRESET, id: "x", name: "Frontend", ...extra });
const server = (name: string, args: string[] = [], env: Record<string, string> = {}): CarriedMcpServer => ({ name, command: "npx", args, env });

describe("a change", () => {
  it("has no row when nothing differs", () => {
    const current = preset({ model: "opus", skills: ["a"], carriedMcpServers: [server("web", ["-y"], { A: "1", B: "2" })], instructions: "Go." });
    // The order of a server's env is no change.
    expect(proposalDiff(current, { ...current, carriedMcpServers: [server("web", ["-y"], { B: "2", A: "1" })] })).toEqual([]);
  });

  it("has a row for each changed value alone", () => {
    const current = preset({ model: "opus", effort: "high", permission: "work" });
    const proposed = { ...current, name: "Web", agent: "codex" as const, model: null };
    expect(proposalDiff(current, proposed)).toEqual([
      { field: "name", now: "Frontend", proposed: "Web" },
      { field: "agent", now: "claude", proposed: "codex" },
      { field: "model", now: "opus", proposed: null },
    ]);
  });

  it("lists what each list gains and loses, whatever its order", () => {
    const current = preset({ skills: ["a", "b"], plugins: ["p"], mcpServers: ["m", "n"], subagents: [] });
    const proposed = { ...current, skills: ["b", "c"], plugins: [], mcpServers: ["n", "m"], subagents: ["Explore"] };
    expect(proposalDiff(current, proposed)).toEqual([
      { field: "skills", added: ["c"], removed: ["a"] },
      { field: "plugins", added: [], removed: ["p"] },
      { field: "subagents", added: ["Explore"], removed: [] },
    ]);
  });

  it("lists carried servers added and removed, a changed one as both", () => {
    const old = server("web", ["-y", "one"]);
    const gone = server("db");
    const current = preset({ carriedMcpServers: [old, gone] });
    const changed = server("web", ["-y", "two"]);
    const added = server("docs");
    expect(proposalDiff(current, { ...current, carriedMcpServers: [changed, added] })).toEqual([{ field: "carried", added: [changed, added], removed: [old, gone] }]);
  });

  it("counts a changed env value or command as a changed server", () => {
    const old = server("web", [], { KEY: "1" });
    const current = preset({ carriedMcpServers: [old] });
    for (const next of [server("web", [], { KEY: "2" }), { ...old, command: "bunx" }]) {
      expect(proposalDiff(current, { ...current, carriedMcpServers: [next] })).toEqual([{ field: "carried", added: [next], removed: [old] }]);
    }
  });

  it("shows the instructions before and after", () => {
    const current = preset({ instructions: "Old." });
    expect(proposalDiff(current, { ...current, instructions: "New." })).toEqual([{ field: "instructions", now: "Old.", proposed: "New." }]);
  });

  it.each<[AgentPreset["permission"], AgentPreset["permission"], boolean]>([
    [null, "work", true],
    [null, "edits", true],
    ["ask", "edits", true],
    ["edits", "work", true],
    ["work", "ask", false],
    ["work", "edits", false],
    [null, "ask", false],
    ["edits", null, false],
  ])("marks the permission going from %s to %s as looser: %s", (now, next, looser) => {
    const rows = proposalDiff(preset({ permission: now }), preset({ permission: next }));
    expect(rows).toEqual([{ field: "permission", now, proposed: next, ...(looser ? { looser: true } : {}) }]);
  });
});

describe("a new preset", () => {
  it("has a row for the name and the agent alone when it sets nothing else", () => {
    expect(proposalDiff(undefined, preset())).toEqual([
      { field: "name", now: null, proposed: "Frontend" },
      { field: "agent", now: null, proposed: "claude" },
    ]);
  });

  it("has a row for every field it sets", () => {
    const web = server("web");
    const proposed = preset({ model: "opus", effort: "max", permission: "work", skills: ["a"], plugins: ["p"], mcpServers: ["m"], subagents: ["s"], carriedMcpServers: [web], instructions: "Go." });
    expect(proposalDiff(undefined, proposed)).toEqual<DiffRow[]>([
      { field: "name", now: null, proposed: "Frontend" },
      { field: "agent", now: null, proposed: "claude" },
      { field: "model", now: null, proposed: "opus" },
      { field: "effort", now: null, proposed: "max" },
      { field: "permission", now: null, proposed: "work", looser: true },
      { field: "skills", added: ["a"], removed: [] },
      { field: "plugins", added: ["p"], removed: [] },
      { field: "mcpServers", added: ["m"], removed: [] },
      { field: "subagents", added: ["s"], removed: [] },
      { field: "carried", added: [web], removed: [] },
      { field: "instructions", now: "", proposed: "Go." },
    ]);
  });
});

describe("a description", () => {
  it("is a row of its own on a new preset that sets one, after the name and before the agent", () => {
    expect(proposalDiff(undefined, preset({ description: "Reviews the page" }))).toEqual<DiffRow[]>([
      { field: "name", now: null, proposed: "Frontend" },
      { field: "description", now: null, proposed: "Reviews the page" },
      { field: "agent", now: null, proposed: "claude" },
    ]);
  });

  it("is no row on a new preset that sets none, whether left out or empty", () => {
    for (const description of [undefined, ""]) {
      expect(proposalDiff(undefined, preset({ description })).map((row) => row.field)).toEqual(["name", "agent"]);
    }
  });

  it("shows now and proposed on an update", () => {
    const current = preset({ description: "Reviews the page" });
    expect(proposalDiff(current, { ...current, description: "Reviews pages at three sizes" })).toEqual([
      { field: "description", now: "Reviews the page", proposed: "Reviews pages at three sizes" },
    ]);
  });

  it("shows a first description as from none, and a cleared one as to none", () => {
    const bare = preset();
    expect(proposalDiff(bare, { ...bare, description: "Reviews the page" })).toEqual([{ field: "description", now: null, proposed: "Reviews the page" }]);
    const described = preset({ description: "Reviews the page" });
    expect(proposalDiff(described, { ...described, description: "" })).toEqual([{ field: "description", now: "Reviews the page", proposed: null }]);
    expect(proposalDiff(described, { ...described, description: undefined })).toEqual([{ field: "description", now: "Reviews the page", proposed: null }]);
  });

  it("counts undefined and an empty string as the same none, so neither is a change", () => {
    const left = preset({ model: "opus" });
    expect(proposalDiff(left, { ...left, description: "" })).toEqual([]);
    expect(proposalDiff({ ...left, description: "" }, left)).toEqual([]);
    expect(proposalDiff({ ...left, description: "" }, { ...left, description: undefined })).toEqual([]);
  });

  it("is no row when it is the same text", () => {
    const current = preset({ description: "Reviews the page" });
    expect(proposalDiff(current, { ...current })).toEqual([]);
  });

  it("is never marked looser, and sits among the other rows in the card's order", () => {
    const current = preset({ model: "opus" });
    const rows = proposalDiff(current, { ...current, name: "Web", description: "Builds the web", model: "sonnet" });
    expect(rows.map((row) => row.field)).toEqual(["name", "description", "model"]);
    expect(rows[1]).not.toHaveProperty("looser");
  });
});
