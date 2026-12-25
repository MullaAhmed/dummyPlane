import { describe, expect, it } from "vitest";
import type { ExtensionItem } from "@/ipc/claudeExtensions";
import { agentPresetsMessages } from "./messages";
import { freeName, installHintOf, joinArgs, joinEnv, missingText, presetCounts, presetFacts, presetRows, presetRowState, presetSwitch, splitArgs, splitEnv } from "./presetLists";
import type { AgentPreset } from "./types";

const preset = (patch: Partial<AgentPreset> = {}): AgentPreset => ({
  id: "p1",
  name: "Frontend",
  agent: "claude",
  model: null,
  effort: null,
  permission: null,
  skills: [],
  plugins: [],
  mcpServers: [],
  subagents: [],
  carriedMcpServers: [],
  instructions: "",
  ...patch,
});

const item = (id: string, patch: Partial<ExtensionItem> = {}): ExtensionItem => ({ id, name: id, source: "user", enabled: true, ...patch });

const words = { ownServer: "always on", followsPlugin: "follows its plugin", pluginOff: "its plugin is off", missing: () => "missing" };

describe("presetRows", () => {
  it("lists what is installed, then each name the preset holds that is not, as an item of its own", () => {
    const { items, missingNames } = presetRows("skills", [item("lint"), item("review")], preset({ skills: ["ghost", "review", "phantom"] }));
    expect(items.map((i) => i.id)).toEqual(["lint", "review", "ghost", "phantom"]);
    expect([...missingNames]).toEqual(["ghost", "phantom"]);
    expect(items.slice(2).every((i) => i.enabled === false)).toBe(true);
  });

  it("has no missing row when the folder has everything the preset names", () => {
    const { items, missingNames } = presetRows("mcp", [item("a"), item("b")], preset({ mcpServers: ["a"] }));
    expect(items.map((i) => i.id)).toEqual(["a", "b"]);
    expect(missingNames.size).toBe(0);
  });

  it("reads the list of the kind asked for", () => {
    const p = preset({ skills: ["s"], plugins: ["x@market"], subagents: ["reviewer"] });
    expect(presetRows("plugins", [], p).items.map((i) => i.id)).toEqual(["x@market"]);
    expect(presetRows("agents", [], p).items.map((i) => i.id)).toEqual(["reviewer"]);
  });
});

describe("presetRowState", () => {
  it("keeps dummyPlane's own server on and locked, whatever the preset names", () => {
    expect(presetRowState("mcp", item("dummyplane", { source: "app", fixed: "own" }), preset(), words)).toEqual({ on: true, locked: true, why: "always on" });
  });

  it("makes a plugin's skill follow the preset's plugins, locked", () => {
    const skill = item("pl:review", { source: "plugin", fixed: "plugin", plugin: "pl@market" });
    expect(presetRowState("skills", skill, preset({ plugins: ["pl@market"] }), words)).toEqual({ on: true, locked: true, why: "follows its plugin" });
    expect(presetRowState("skills", skill, preset({ plugins: [] }), words)).toEqual({ on: false, locked: true, why: "its plugin is off" });
  });

  it("reads an item of the plugin source as following its plugin too, off without one named", () => {
    const orphan = item("pl:x", { source: "plugin" });
    expect(presetRowState("skills", orphan, preset({ skills: ["pl:x"] }), words)).toEqual({ on: false, locked: true, why: "its plugin is off" });
  });

  it("makes a plain item on exactly when the preset names it, never locked", () => {
    expect(presetRowState("skills", item("lint"), preset({ skills: ["lint"] }), words)).toEqual({ on: true, locked: false });
    expect(presetRowState("skills", item("lint"), preset({ skills: ["other"] }), words)).toEqual({ on: false, locked: false });
    expect(presetRowState("mcp", item("playwright"), preset({ mcpServers: ["playwright"] }), words).on).toBe(true);
    // The names of another kind do not count.
    expect(presetRowState("mcp", item("playwright"), preset({ skills: ["playwright"] }), words).on).toBe(false);
  });
});

describe("presetSwitch", () => {
  const items = [item("a"), item("b"), item("c")];

  it("adds the given items that are off, once each, and nothing else", () => {
    expect(presetSwitch(preset({ skills: ["a"] }), "skills", items, true)).toEqual({ skills: ["a", "b", "c"] });
  });

  it("removes the given items that are on, and keeps a name it was not shown", () => {
    expect(presetSwitch(preset({ skills: ["a", "b", "z"] }), "skills", [item("a"), item("b")], false)).toEqual({ skills: ["z"] });
  });

  it("writes the field of the kind asked for", () => {
    expect(presetSwitch(preset(), "mcp", [item("a")], true)).toEqual({ mcpServers: ["a"] });
    expect(presetSwitch(preset(), "plugins", [item("a@m")], true)).toEqual({ plugins: ["a@m"] });
    expect(presetSwitch(preset(), "agents", [item("r")], true)).toEqual({ subagents: ["r"] });
  });

  it("returns null when nothing changes", () => {
    expect(presetSwitch(preset({ skills: ["a", "b", "c"] }), "skills", items, true)).toBeNull();
    expect(presetSwitch(preset({ skills: [] }), "skills", items, false)).toBeNull();
    expect(presetSwitch(preset(), "skills", [], true)).toBeNull();
  });

  it("leaves a fixed item, and a plugin's own item outside the plugins list, as they are", () => {
    const fixed = [item("dummyplane", { source: "app", fixed: "own" }), item("pl:x", { source: "plugin", fixed: "plugin", plugin: "pl@m" })];
    expect(presetSwitch(preset(), "mcp", fixed, true)).toBeNull();
    expect(presetSwitch(preset(), "skills", [item("pl:y", { source: "plugin", plugin: "pl@m" })], true)).toBeNull();
    // A plugin of the plugins kind is switchable.
    expect(presetSwitch(preset(), "plugins", [item("pl@m", { source: "plugin" })], true)).toEqual({ plugins: ["pl@m"] });
  });
});

describe("splitArgs and joinArgs", () => {
  it("split on spaces and keep a quoted part whole", () => {
    expect(splitArgs('-y @playwright/mcp --name "my server" --flag')).toEqual(["-y", "@playwright/mcp", "--name", "my server", "--flag"]);
    expect(splitArgs("")).toEqual([]);
    expect(splitArgs("   ")).toEqual([]);
  });

  it("round-trip an argument holding a space", () => {
    const args = ["-y", "pkg", "--dir", "C:/my projects/x", "--flag"];
    expect(joinArgs(args)).toBe('-y pkg --dir "C:/my projects/x" --flag');
    expect(splitArgs(joinArgs(args))).toEqual(args);
  });

  it("quote an empty argument so that it survives", () => {
    expect(splitArgs(joinArgs(["a", "", "b"]))).toEqual(["a", "", "b"]);
  });
});

describe("splitEnv and joinEnv", () => {
  it("read KEY=value lines, dropping blank and keyless ones", () => {
    expect(splitEnv("A=1\n\n=orphan\nnoequals\n  B = two words \r\nC=")).toEqual({ A: "1", B: " two words ", C: "" });
  });

  it("keep an equals sign inside the value", () => {
    expect(splitEnv("URL=https://x/?a=b")).toEqual({ URL: "https://x/?a=b" });
  });

  it("round-trip", () => {
    const env = { A: "1", B: "x y" };
    expect(splitEnv(joinEnv(env))).toEqual(env);
  });
});

describe("freeName", () => {
  const named = (...names: string[]) => names.map((name, n) => preset({ id: `p${n}`, name }));

  it("keeps a free name", () => {
    expect(freeName("Frontend", named("Backend"))).toBe("Frontend");
    expect(freeName("Frontend", [])).toBe("Frontend");
  });

  it('gives "X (2)", then "X (3)", whatever the case', () => {
    expect(freeName("New preset", named("New preset"))).toBe("New preset (2)");
    expect(freeName("New preset", named("New preset", "New preset (2)"))).toBe("New preset (3)");
    expect(freeName("New preset", named("NEW PRESET"))).toBe("New preset (2)");
    expect(freeName("New preset", named("new preset", "NEW PRESET (2)"))).toBe("New preset (3)");
  });

  it("takes the first gap", () => {
    expect(freeName("X", named("X", "X (3)"))).toBe("X (2)");
  });
});

describe("installHintOf", () => {
  it("names the family of a missing command", () => {
    expect(installHintOf("npx")).toBe("node");
    expect(installHintOf("C:/x/npx.cmd")).toBe("node");
    expect(installHintOf("C:\\Program Files\\nodejs\\NPX.CMD")).toBe("node");
    expect(installHintOf("uvx")).toBe("uv");
    expect(installHintOf("python3")).toBe("python");
    expect(installHintOf("docker.exe")).toBe("docker");
    expect(installHintOf("bunx")).toBe("bun");
    expect(installHintOf("deno")).toBe("deno");
    expect(installHintOf("foo")).toBe("other");
    expect(installHintOf("")).toBe("other");
  });
});

describe("missingText and presetCounts", () => {
  const words = agentPresetsMessages.missing;

  it("says what to install for a command not found, by its family", () => {
    expect(missingText({ kind: "mcpServer", name: "playwright", reason: "commandNotFound", detail: "npx" }, words)).toContain("Node.js");
    expect(missingText({ kind: "mcpServer", name: "x", reason: "commandNotFound", detail: "mytool" }, words)).toContain("mytool");
  });

  it("falls back to Not installed without a reason, else says the reason's own words", () => {
    expect(missingText(undefined, words)).toBe(words.reasons.notInstalled);
    expect(missingText({ kind: "skill", name: "s", reason: "notApproved" }, words)).toBe(words.reasons.notApproved);
  });

  it("counts each kind a preset names, carried servers among the MCP servers, and leaves the others out", () => {
    const carried = { name: "pw", command: "npx", args: [], env: {} };
    expect(presetCounts(preset(), agentPresetsMessages.counts)).toEqual([]);
    expect(presetCounts(preset({ skills: ["a", "b"], mcpServers: ["m"], carriedMcpServers: [carried] }), agentPresetsMessages.counts)).toEqual(["2 skills", "2 MCP servers"]);
  });
});

describe("presetFacts", () => {
  const counts = agentPresetsMessages.counts;
  const nb = "\u00a0";
  const carried = { name: "pw", command: "npx", args: [], env: {} };

  it("is one line: the model first when it names one, then each count, joined by ' · '", () => {
    const full = preset({ skills: ["a", "b"], plugins: ["p"], mcpServers: ["m"], carriedMcpServers: [carried], subagents: ["Explore"] });
    expect(presetFacts(full, counts, "Opus 4.5")).toBe(["Opus\u00a04.5", "2\u00a0skills", "1\u00a0plugin", "2\u00a0MCP\u00a0servers", "1\u00a0sub-agent"].join(" · "));
  });

  it("starts with the model and no word for the router when none is named", () => {
    const some = preset({ skills: ["a"] });
    expect(presetFacts(some, counts, null)).toBe(`1${nb}skill`);
    expect(presetFacts(some, counts, null).toLowerCase()).not.toContain("router");
    expect(presetFacts(some, counts, "Sonnet")).toBe(`Sonnet · 1${nb}skill`);
  });

  it("is the model alone when the preset loads nothing, and empty with neither", () => {
    expect(presetFacts(preset(), counts, "Opus")).toBe("Opus");
    expect(presetFacts(preset(), counts, null)).toBe("");
    // An empty model is none, not a fact with nothing in it.
    expect(presetFacts(preset({ skills: ["a"] }), counts, "")).toBe(`1${nb}skill`);
  });

  it("holds each fact together with no-break spaces, so a row wraps between facts and never inside one", () => {
    const text = presetFacts(preset({ skills: ["a", "b", "c"], plugins: ["p", "q"] }), counts, "Claude Opus 4.5");
    // Between facts a breaking space stays; inside a fact there is none.
    const facts = text.split(" · ");
    expect(facts).toEqual([`Claude${nb}Opus${nb}4.5`, `3${nb}skills`, `2${nb}plugins`]);
    for (const fact of facts) expect(fact).not.toContain(" ");
    expect(text.match(/ /g)).toHaveLength(2 * 2);
  });

  it("keeps the counts' own order: skills, plugins, MCP servers, subagents", () => {
    const text = presetFacts(preset({ subagents: ["x"], mcpServers: ["m"], plugins: ["p"], skills: ["s"] }), counts, null);
    expect(text.split(" · ").map((fact) => fact.replace(/\u00a0/g, " "))).toEqual(["1 skill", "1 plugin", "1 MCP server", "1 sub-agent"]);
  });
});
