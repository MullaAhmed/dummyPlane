// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { toldProposed } from "@/agentPresets/proposalNews";
import { MAX_PROPOSALS, proposalsOf, proposedPreset, resetProposals } from "@/agentPresets/proposals";
import { agentPresetsStore, BLANK_PRESET } from "@/agentPresets/store";
import { MAX_DESCRIPTION, PRESET_AGENTS, type AgentPreset } from "@/agentPresets/types";
import { messages } from "@/i18n";
import { ANY_EFFORT_LEVELS } from "@/mission/router";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import type { ToolResult } from "./agentTools";
import { presetMessages } from "./presetMessages";
import { MAX_REASON, MAX_SOURCES, PRESET_TOOLS, presetTool, presetTools } from "./presetTools";

/** An agent's preset tools: list_presets reads, create_preset and update_preset only propose, preset_guide answers a guide. */

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/agentPresets/proposalNews", () => ({ toldProposed: vi.fn() }));

const t = () => messages(presetMessages);

const preset = (name: string, extra: Partial<AgentPreset> = {}): AgentPreset => ({ ...BLANK_PRESET, id: `id-${name.toLowerCase()}`, name, ...extra });

const FRONTEND = preset("Frontend", {
  model: "opus",
  effort: "high",
  permission: "edits",
  skills: ["impeccable"],
  mcpServers: ["playwright"],
  carriedMcpServers: [{ name: "docs", command: "npx", args: ["-y", "docs-mcp"], env: { DOCS_TOKEN: "s3cret-value", DOCS_URL: "https://private.example" } }],
  instructions: "Shoot the page at three sizes.\nThen report in full.",
});
const LEAN = preset("Lean");

/** Every IPC command called. */
let calls: string[];

function repoHas(presets: AgentPreset[], defaultId: string | null = null, subagentDefaultId: string | null = null) {
  agentPresetsStore.setState({ byProject: { p1: { presets, defaultId, subagentDefaultId } }, status: { p1: "ready" }, deleted: {}, version: 0 });
}

const addAgent = (id: string, name: string, workspaceId = "w1") =>
  nodesStore.getState().create(id, { workspaceId, kind: "terminal", payload: { title: "", name, agent: "claude", cwd: "C:/code", shell: "default", command: "" } });

const call = async (name: string, args: Record<string, unknown> = {}, nodeId = "a1") => (await presetTool(nodeId, name, args)) as ToolResult;
const textOf = (result: ToolResult) => result.content[0].text;

const create = (args: Record<string, unknown> = {}, nodeId = "a1") => call("create_preset", { name: "Backend", reason: "The repo needs it.", ...args }, nodeId);
const update = (args: Record<string, unknown> = {}, nodeId = "a1") => call("update_preset", { preset: "Frontend", reason: "Better.", ...args }, nodeId);
const waiting = () => proposalsOf("p1");

/** Refused with exactly these words: nothing kept, nobody told. */
function expectRefused(result: ToolResult, words: string) {
  expect(result.isError).toBe(true);
  expect(textOf(result)).toBe(words);
  expect(waiting()).toEqual([]);
  expect(toldProposed).not.toHaveBeenCalled();
}

beforeEach(async () => {
  calls = [];
  mockIPC((cmd) => {
    calls.push(cmd);
    return cmd === "projects_of_nodes" ? {} : null;
  });
  vi.clearAllMocks();
  resetProposals();
  nodesStore.setState({ nodes: {} });
  workspacesStore.setState({ projectId: "p1", workspaces: [{ id: "w1", projectId: "p1", name: "A", position: 0, pantheon: null, kind: "canvas", folder: null }] });
  repoHas([FRONTEND, LEAN], FRONTEND.id, LEAN.id);
  await addAgent("a1", "Rowan");
});
afterEach(() => clearMocks());

describe("the tools", () => {
  it("are four, each with the arguments it requires, and no name of another's", () => {
    const specs = presetTools();
    // Plain JSON Schema, as every other tool's: no type lists, no null in an enum, nothing a model's API might refuse.
    expect(JSON.stringify(specs)).not.toMatch(/"type":\[|null|additionalProperties/);
    expect(specs.map((s) => s.name)).toEqual(["list_presets", "create_preset", "update_preset", "preset_guide"]);
    expect(specs.map((s) => s.name)).toEqual([...PRESET_TOOLS]);
    expect(specs.map((s) => s.inputSchema.required)).toEqual([[], ["name", "reason"], ["preset", "reason"], []]);
    expect(presetTool("a1", "spawn_agent", {})).toBeNull();
  });
});

describe("list_presets", () => {
  it("says there are none", async () => {
    repoHas([]);
    expect(textOf(await call("list_presets"))).toBe(t().list.none);
  });

  it("lists each with its marks, the first line of its instructions and what it sets", async () => {
    const text = textOf(await call("list_presets"));
    expect(text).toContain(`- Frontend (Claude)${t().list.defaultMark}`);
    expect(text).toContain(`- Lean (Claude)${t().list.subagentMark}`);
    expect(text).toContain(t().list.marks("Frontend", "Lean"));
    expect(text).toContain(t().list.count(2));
    expect(text).toContain("model: opus; effort: high; permission: edits");
    expect(text).toContain("skills: impeccable");
    expect(text).toContain("Shoot the page at three sizes.");
    expect(text).not.toContain("Then report in full.");
  });

  it("shows a carried server's command line and its env keys, never their values", async () => {
    for (const args of [{}, { preset: "Frontend" }]) {
      const text = textOf(await call("list_presets", args));
      expect(text).toContain(`docs: npx -y docs-mcp (${t().list.envKeys("DOCS_TOKEN, DOCS_URL")})`);
      expect(text).not.toContain("s3cret-value");
      expect(text).not.toContain("private.example");
    }
  });

  it("answers one named, whatever its case, with its instructions whole", async () => {
    const text = textOf(await call("list_presets", { preset: "  frontEND " }));
    expect(text).toContain("Shoot the page at three sizes.\nThen report in full.");
    expect(text).not.toContain("- Lean");
  });

  it("refuses a name no preset has, naming those there are", async () => {
    const result = await call("list_presets", { preset: "Nope" });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(t().refused.unknownPreset("Nope", ["Frontend", "Lean"]));
  });

  it("lists the caller's own waiting proposals, not another agent's", async () => {
    await addAgent("a2", "Sage");
    await create();
    await update({ model: "sonnet" });
    await create({ name: "Theirs" }, "a2");
    const text = textOf(await call("list_presets"));
    expect(text).toContain(t().list.yours(2));
    expect(text).toContain(t().list.yourCreate("Backend"));
    expect(text).toContain(t().list.yourUpdate("Frontend"));
    expect(text).not.toContain("Theirs");
  });

  it('prints a "for:" line for a preset that has its own description, under its name, and for none that has not', async () => {
    const described = preset("Described", { description: "Reviews the page at three sizes", instructions: "Shoot the page." });
    repoHas([described, LEAN, FRONTEND]);
    const text = textOf(await call("list_presets"));
    expect(text).toContain(`- Described (Claude)\n  ${t().list.description}: Reviews the page at three sizes\n  ${t().list.model}:`);
    // Lean and Frontend have none: their first instruction line stays on its own line, with no "for" beside it.
    expect(text.match(new RegExp(`^  ${t().list.description}: `, "gm"))).toHaveLength(1);
    expect(text).toContain("Shoot the page at three sizes.");
  });

  it('prints no "for:" line from the instructions alone: only a description of its own is one', async () => {
    repoHas([preset("Plain", { instructions: "# Reviews the page\nBe brief." })]);
    const text = textOf(await call("list_presets"));
    expect(text).not.toContain(`${t().list.description}:`);
    expect(text).toContain("Reviews the page");
  });

  it("says what it is for in the answer for one preset too, with its instructions whole beneath", async () => {
    repoHas([preset("Described", { description: "Reviews the page", instructions: "Line one.\nLine two." })]);
    const text = textOf(await call("list_presets", { preset: "described" }));
    expect(text).toContain(`  ${t().list.description}: Reviews the page`);
    expect(text).toContain("Line one.\nLine two.");
  });

  it("puts a description that holds a newline or a control character on one line", async () => {
    repoHas([preset("Odd", { description: "Reviews\nthe page\u0007 at sizes" })]);
    const text = textOf(await call("list_presets"));
    expect(text).toContain(`  ${t().list.description}: Reviews the page at sizes`);
  });

  it("says the presets could not be read", async () => {
    agentPresetsStore.setState({ byProject: {}, status: {} });
    mockIPC((cmd) => {
      if (cmd === "get_setting") throw { kind: "db", message: "locked" };
      return cmd === "projects_of_nodes" ? {} : null;
    });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expectRefused(await call("list_presets"), t().refused.unread);
    warn.mockRestore();
  });
});

describe("create_preset", () => {
  it("proposes, saves nothing, tells the user and says so", async () => {
    const result = await create({ model: "sonnet", sources: ["https://example.com/a", "https://example.com/a"] });
    expect(result.isError).toBeUndefined();
    expect(textOf(result)).toBe(`${t().proposed.create("Backend")} ${t().proposed.next("Backend")}`);
    expect(waiting()).toHaveLength(1);
    expect(waiting()[0]).toMatchObject({ agentId: "a1", agentName: "Rowan", kind: "create", presetName: "Backend", change: { name: "Backend", model: "sonnet" }, reason: "The repo needs it.", sources: ["https://example.com/a"] });
    expect(agentPresetsStore.getState().list("p1")).toEqual([FRONTEND, LEAN]);
    expect(calls).not.toContain("set_setting");
    expect(toldProposed).toHaveBeenCalledExactlyOnceWith(waiting()[0], false);
  });

  it("says it replaced the caller's earlier proposal of the same name", async () => {
    await create();
    const result = await create({ name: "backend", model: "opus" });
    expect(textOf(result)).toBe(`${t().proposed.create("backend")} ${t().proposed.replaced} ${t().proposed.next("backend")}`);
    expect(waiting()).toHaveLength(1);
    expect(toldProposed).toHaveBeenLastCalledWith(waiting()[0], true);
  });

  it("reads every field into the change, lists trimmed and distinct", async () => {
    await create({
      agent: " Codex ",
      model: " gpt ",
      effort: "HIGH",
      permission: "Work",
      skills: [" a ", "a", "", "b"],
      plugins: ["p@m"],
      mcp_servers: ["github"],
      subagents: ["Explore"],
      carried_mcp_servers: [{ name: " web ", command: " npx " }],
      instructions: "Do it.",
    });
    expect(waiting()[0].change).toEqual({
      name: "Backend",
      agent: "codex",
      model: "gpt",
      effort: "high",
      permission: "work",
      skills: ["a", "b"],
      plugins: ["p@m"],
      mcpServers: ["github"],
      subagents: ["Explore"],
      carriedMcpServers: [{ name: "web", command: "npx", args: [], env: {} }],
      instructions: "Do it.",
    });
  });

  it.each(ANY_EFFORT_LEVELS)("keeps the effort %s through the store's check", async (effort) => {
    await create({ effort });
    expect(proposedPreset(waiting()[0]).effort).toBe(effort);
  });

  it.each<[string, Record<string, unknown>, () => string]>([
    ["a blank reason", { reason: "  " }, () => t().refused.blank("reason")],
    ["a reason over the limit", { reason: "x".repeat(MAX_REASON + 1) }, () => t().refused.tooLong("reason", MAX_REASON)],
    ["a reason that is no text", { reason: 3 }, () => t().refused.notText("reason")],
    ["a blank name", { name: " " }, () => t().refused.blank("name")],
    ["a bad permission", { permission: "all" }, () => t().refused.oneOf("permission", ["ask", "edits", "work"])],
    ["a bad effort", { effort: "huge" }, () => t().refused.oneOf("effort", ANY_EFFORT_LEVELS)],
    ["an agent that takes no preset", { agent: "cursor" }, () => t().refused.agentOneOf(PRESET_AGENTS)],
    ["a model that is no text", { model: 4 }, () => t().refused.notText("model")],
    ["skills that are no list", { skills: "deploy" }, () => t().refused.notList("skills")],
    ["skills that are not all texts", { skills: ["a", 1] }, () => t().refused.notList("skills")],
    ["a carried server without a command", { carried_mcp_servers: [{ name: "web" }] }, () => t().refused.carried(0)],
    ["a second carried server with a bad env", { carried_mcp_servers: [{ name: "a", command: "npx" }, { name: "b", command: "npx", env: { K: 1 } }] }, () => t().refused.carried(1)],
    ["a source that is no web page", { sources: ["file:///etc/passwd"] }, () => t().refused.sources(MAX_SOURCES)],
    ["too many sources", { sources: Array.from({ length: MAX_SOURCES + 1 }, (_, i) => `https://example.com/${i}`) }, () => t().refused.sources(MAX_SOURCES)],
    ["a name taken", { name: "frontend" }, () => t().refused.nameTaken("frontend")],
    ["a reserved server name", { carried_mcp_servers: [{ name: "dummyplane", command: "npx" }] }, () => t().refused.reservedServerName("dummyplane")],
    ["one server name twice", { carried_mcp_servers: [{ name: "a", command: "npx" }, { name: "a", command: "bunx" }] }, () => t().refused.serverTwice("a")],
  ])("refuses %s", async (_what, args, words) => {
    expectRefused(await create(args), words());
  });

  describe("its description", () => {
    it("is a string in both schemas, at most the limit, never required", () => {
      for (const spec of presetTools().filter((s) => s.name === "create_preset" || s.name === "update_preset")) {
        const property = (spec.inputSchema.properties as unknown as Record<string, { type: string; maxLength?: number; description: string }>).description;
        expect(property, spec.name).toMatchObject({ type: "string", maxLength: MAX_DESCRIPTION, description: t().tools.description });
        expect(spec.inputSchema.required).not.toContain("description");
      }
      expect(MAX_DESCRIPTION).toBe(200);
    });

    it("is read into the change, trimmed and collapsed to one line", async () => {
      await create({ description: "  Reviews\n the   page\tat sizes  " });
      expect(waiting()[0].change).toMatchObject({ name: "Backend", description: "Reviews the page at sizes" });
      expect(proposedPreset(waiting()[0]).description).toBe("Reviews the page at sizes");
    });

    it("is left out of the change when not given", async () => {
      await create({ model: "sonnet" });
      expect(waiting()[0].change).not.toHaveProperty("description");
    });

    it("takes exactly the limit and refuses one character over, in the words every long text is refused with", async () => {
      await create({ description: "d".repeat(MAX_DESCRIPTION) });
      expect(waiting()[0].change.description).toHaveLength(MAX_DESCRIPTION);
      resetProposals();
      vi.mocked(toldProposed).mockClear();
      expectRefused(await create({ description: "d".repeat(MAX_DESCRIPTION + 1) }), t().refused.tooLong("description", MAX_DESCRIPTION));
    });

    it("measures the limit after the collapse, so spaces and newlines do not count against it", async () => {
      await create({ description: `${"word ".repeat(30)}\n\n\n${" ".repeat(300)}end` });
      expect(waiting()[0].change.description!.length).toBeLessThanOrEqual(MAX_DESCRIPTION);
      expect(waiting()[0].change.description!.endsWith("word end")).toBe(true);
    });

    it("is refused when it is no text", async () => {
      expectRefused(await create({ description: 3 }), t().refused.notText("description"));
    });

    it('is an empty description for null and for "", which is none: the saved preset has no key', async () => {
      for (const description of [null, "", "   "]) {
        resetProposals();
        await create({ description });
        expect(waiting()[0].change.description).toBe("");
        expect("description" in proposedPreset(waiting()[0])).toBe(false);
      }
    });
  });

  it("refuses past the most the repo keeps waiting", async () => {
    for (let i = 0; i < MAX_PROPOSALS; i += 1) await create({ name: `Preset ${i}` });
    vi.mocked(toldProposed).mockClear();
    const result = await create({ name: "One more" });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(t().refused.tooMany(MAX_PROPOSALS));
    expect(waiting()).toHaveLength(MAX_PROPOSALS);
    expect(toldProposed).not.toHaveBeenCalled();
  });
});

describe("update_preset", () => {
  it("keeps only the fields given, a list given as the whole list", async () => {
    const result = await update({ preset: " FRONTEND ", model: "sonnet", skills: ["deploy"] });
    expect(textOf(result)).toBe(`${t().proposed.update("Frontend")} ${t().proposed.next("Frontend")}`);
    expect(waiting()[0]).toMatchObject({ kind: "update", presetId: FRONTEND.id, presetName: "Frontend" });
    expect(waiting()[0].change).toEqual({ model: "sonnet", skills: ["deploy"] });
    expect(agentPresetsStore.getState().list("p1")).toEqual([FRONTEND, LEAN]);
    expect(calls).not.toContain("set_setting");
    expect(toldProposed).toHaveBeenCalledExactlyOnceWith(waiting()[0], false);
  });

  it("leaves out what is given at its current value", async () => {
    await update({ model: "opus", effort: "high", skills: ["impeccable"], permission: "work" });
    expect(waiting()[0].change).toEqual({ permission: "work" });
  });

  it("clears model, effort and permission with null", async () => {
    await update({ model: null, effort: null, permission: null });
    expect(waiting()[0].change).toEqual({ model: null, effort: null, permission: null });
  });

  it('clears model, effort and permission with "", as the schema asks', async () => {
    await update({ model: "", effort: "", permission: "" });
    expect(waiting()[0].change).toEqual({ model: null, effort: null, permission: null });
  });

  it("keeps the env of a carried server sent again without one, so adding a server never wipes another's secrets", async () => {
    await update({ carried_mcp_servers: [{ name: "docs", command: "npx", args: ["-y", "docs-mcp"] }, { name: "playwright", command: "npx", args: ["@playwright/mcp", "--headless"] }] });
    expect(waiting()[0].change.carriedMcpServers).toEqual([
      FRONTEND.carriedMcpServers[0],
      { name: "playwright", command: "npx", args: ["@playwright/mcp", "--headless"], env: {} },
    ]);
    // An env given is taken as given.
    await update({ carried_mcp_servers: [{ name: "docs", command: "npx", args: ["-y", "docs-mcp"], env: { DOCS_URL: "https://public.example" } }] });
    expect(waiting()[0].change.carriedMcpServers).toEqual([{ name: "docs", command: "npx", args: ["-y", "docs-mcp"], env: { DOCS_URL: "https://public.example" } }]);
  });

  it("renames through name, and says the new one is what spawn_agent takes", async () => {
    const result = await update({ name: " Web " });
    expect(waiting()[0]).toMatchObject({ presetName: "Frontend", change: { name: "Web" } });
    expect(textOf(result)).toBe(`${t().proposed.update("Frontend")} ${t().proposed.next("Web")}`);
  });

  it("says it replaced the caller's earlier proposal for the preset", async () => {
    await update({ model: "sonnet" });
    expect(textOf(await update({ model: "haiku" }))).toContain(t().proposed.replaced);
    expect(waiting()).toHaveLength(1);
    expect(waiting()[0].change).toEqual({ model: "haiku" });
  });

  it.each<[string, Record<string, unknown>, () => string]>([
    ["nothing given", {}, () => t().refused.nothingChanges("Frontend")],
    ["only what it already is", { model: "opus", effort: "HIGH", name: "Frontend", mcp_servers: ["playwright"] }, () => t().refused.nothingChanges("Frontend")],
    ["an unknown preset", { preset: "Nope", model: "sonnet" }, () => t().refused.unknownPreset("Nope", ["Frontend", "Lean"])],
    ["no preset named", { preset: "" }, () => t().refused.blank("preset")],
    ["a blank new name", { name: " " }, () => t().refused.blank("name")],
    ["a new name another has", { name: "lean" }, () => t().refused.nameTaken("lean")],
  ])("refuses %s", async (_what, args, words) => {
    expectRefused(await update(args), words());
  });
});

describe("update_preset's description", () => {
  const DESCRIBED = preset("Described", { description: "Reviews the page", model: "opus" });
  beforeEach(() => repoHas([FRONTEND, LEAN, DESCRIBED], FRONTEND.id, LEAN.id));
  const change = (args: Record<string, unknown>) => update({ preset: "Described", ...args });

  it("is the one thing proposed when it alone is given, collapsed", async () => {
    const result = await change({ description: "  Reviews  pages\nat sizes " });
    expect(result.isError).toBeUndefined();
    expect(waiting()[0]).toMatchObject({ kind: "update", presetId: DESCRIBED.id, change: { description: "Reviews pages at sizes" } });
    expect(waiting()[0].change).toEqual({ description: "Reviews pages at sizes" });
    // Nothing is saved: it only proposes.
    expect(agentPresetsStore.getState().get("p1", DESCRIBED.id)).toEqual(DESCRIBED);
    expect(calls).not.toContain("set_setting");
  });

  it("sets a first description on a preset that has none", async () => {
    await update({ preset: "Lean", description: "Keeps it small" });
    expect(waiting()[0].change).toEqual({ description: "Keeps it small" });
  });

  it("is no change when it is the current one, whatever its spacing", async () => {
    expectRefused(await change({ description: "Reviews the page" }), t().refused.nothingChanges("Described"));
    expectRefused(await change({ description: "  Reviews \n the   page  " }), t().refused.nothingChanges("Described"));
  });

  it("is dropped from a change that has another field, when it is the current one", async () => {
    await change({ description: "Reviews the page", model: "sonnet" });
    expect(waiting()[0].change).toEqual({ model: "sonnet" });
  });

  it('is no change to give "", null or blanks to a preset that has none: none and none are the same', async () => {
    for (const description of ["", null, "  \n "]) {
      expectRefused(await update({ preset: "Lean", description }), t().refused.nothingChanges("Lean"));
    }
  });

  it('clears a description it has with "" and with null, proposing the empty one', async () => {
    for (const description of ["", null]) {
      resetProposals();
      await change({ description });
      expect(waiting()[0].change).toEqual({ description: "" });
      // Applied, the preset holds no description at all.
      expect("description" in proposedPreset(waiting()[0])).toBe(false);
    }
  });

  it("refuses one over the limit, and one that is no text", async () => {
    expectRefused(await change({ description: "d".repeat(MAX_DESCRIPTION + 1) }), t().refused.tooLong("description", MAX_DESCRIPTION));
    expectRefused(await change({ description: ["Reviews"] }), t().refused.notText("description"));
  });
});

describe("a terminal of no project", () => {
  it.each([
    ["list_presets", {}],
    ["create_preset", { name: "Backend", reason: "Why." }],
    ["update_preset", { preset: "Frontend", reason: "Why.", model: "sonnet" }],
  ])("is refused %s", async (name, args) => {
    await addAgent("lost", "Lost", "w-elsewhere");
    expectRefused(await call(name, args, "lost"), t().refused.noProject);
  });
});

describe("preset_guide", () => {
  const bare = (text: string) => {
    expect(text.startsWith("---")).toBe(false);
    expect(text).not.toContain("name: dummyplane-");
    expect(text).toMatch(/^# /);
  };

  it("answers the choose guide by default, without its front matter", async () => {
    const text = textOf(await call("preset_guide"));
    bare(text);
    expect(text).toContain("# Choosing a preset");
    for (const topic of [null, "", "choose"]) expect(textOf(await call("preset_guide", { topic }))).toBe(text);
  });

  it("answers the research guide", async () => {
    const text = textOf(await call("preset_guide", { topic: "research" }));
    bare(text);
    expect(text).toContain("# Researching a preset");
  });

  it("refuses a topic it does not know", async () => {
    const result = await call("preset_guide", { topic: "cooking" });
    expect(result.isError).toBe(true);
    expect(textOf(result)).toBe(t().refused.unknownTopic(["choose", "research"]));
  });
});
