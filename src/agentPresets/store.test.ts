// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { createAgentPresetsStore, PresetError, type PresetErrorCode } from "./store";
import type { AgentPreset } from "./types";

/** The settings the database holds, by key, and every IPC call made, in order. */
let db: Map<string, unknown>;
let calls: { cmd: string; args: Record<string, unknown> }[];
/** Set to make `get_setting` fail, like a locked database. */
let readFails: boolean;

const called = (cmd: string) => calls.filter((c) => c.cmd === cmd).map((c) => c.args);

beforeEach(() => {
  db = new Map();
  calls = [];
  readFails = false;
  mockIPC((cmd, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    calls.push({ cmd, args: a });
    if (cmd === "get_setting") {
      if (readFails) throw { kind: "db", message: "database is locked" };
      return db.get(a.key as string) ?? null;
    }
    if (cmd === "set_setting") {
      db.set(a.key as string, a.value);
      return null;
    }
    // keep_setting: nothing of the old text to say.
    return null;
  });
});
afterEach(() => clearMocks());

/** The code (and subject) a change was refused with; undefined when it was not refused. */
async function refusal(change: Promise<unknown>): Promise<{ code: PresetErrorCode; subject?: string } | undefined> {
  try {
    await change;
  } catch (error) {
    if (error instanceof PresetError) return { code: error.code, subject: error.subject };
    throw error;
  }
  return undefined;
}

const saved = () => called("set_setting");
const lastSaved = () => saved()[saved().length - 1];
const names = (presets: readonly AgentPreset[]) => presets.map((p) => p.name);

describe("storage is per project", () => {
  it("saves a project's presets under its own key, with its Default and Sub-agent default beside them", async () => {
    const store = createAgentPresetsStore();
    const frontend = await store.getState().create("p1", { name: "Frontend" });
    expect(saved()).toEqual([{ key: "agentPresets.p1", value: { presets: [frontend], defaultId: null, subagentDefaultId: null } }]);
    // An empty preset: nothing on, the router decides.
    expect(frontend).toMatchObject({ name: "Frontend", agent: "claude", model: null, effort: null, permission: null, skills: [], plugins: [], mcpServers: [], subagents: [], carriedMcpServers: [], instructions: "" });
    expect(frontend.id).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("keeps another project's presets apart: p2 reads its own key, and has none of p1's", async () => {
    const store = createAgentPresetsStore();
    await store.getState().create("p1", { name: "Frontend" });
    calls.length = 0;
    await store.getState().load("p2");
    expect(called("get_setting")).toEqual([{ key: "agentPresets.p2" }]);
    expect(store.getState().list("p2")).toEqual([]);
    expect(names(store.getState().list("p1"))).toEqual(["Frontend"]);
    // Nothing of p1 was saved under p2, and nothing was saved at all by reading.
    expect(saved()).toEqual([]);
    await store.getState().create("p2", { name: "Backend" });
    expect(saved().map((s) => s.key)).toEqual(["agentPresets.p2"]);
    expect(names(store.getState().list("p1"))).toEqual(["Frontend"]);
    expect(names(store.getState().list("p2"))).toEqual(["Backend"]);
  });

  it("keeps every change made in one go: none is computed from a state another replaced", async () => {
    const store = createAgentPresetsStore();
    const [a, b] = await Promise.all([store.getState().create("p1", { name: "A" }), store.getState().create("p1", { name: "B" })]);
    await Promise.all([store.getState().setDefault("p1", a.id), store.getState().setSubagentDefault("p1", b.id), store.getState().duplicate("p1", a.id)]);
    expect(names(store.getState().list("p1"))).toEqual(["A", "A (2)", "B"]);
    expect(store.getState().byProject.p1).toMatchObject({ defaultId: a.id, subagentDefaultId: b.id });
    // What is saved last is the whole of it.
    expect(lastSaved()).toEqual({ key: "agentPresets.p1", value: store.getState().byProject.p1 });
    expect(names((db.get("agentPresets.p1") as { presets: AgentPreset[] }).presets)).toEqual(["A", "A (2)", "B"]);
  });

  it("gives a fresh store what the first one saved", async () => {
    await createAgentPresetsStore().getState().create("p1", { name: "Frontend", model: "opus", skills: ["pdf"] });
    const again = createAgentPresetsStore();
    await again.getState().load("p1");
    expect(again.getState().list("p1")).toMatchObject([{ name: "Frontend", model: "opus", skills: ["pdf"] }]);
  });
});

describe("load", () => {
  const valid = { id: "a1", name: "Frontend", agent: "claude", model: "sonnet", effort: "high", permission: "edits", skills: ["pdf"], plugins: [], mcpServers: [], subagents: [], carriedMcpServers: [], instructions: "Be brief." };

  it("reads a saved value through readProjectPresets, its pointers kept", async () => {
    // Read checked: blanks in a list dropped, a pointer to a preset it has kept, one to a preset it does not have, not.
    db.set("agentPresets.p1", { presets: [{ ...valid, skills: [" pdf ", "", "pdf"] }], defaultId: "a1", subagentDefaultId: "ghost" });
    const store = createAgentPresetsStore();
    const read = await store.getState().load("p1");
    expect(read).toEqual({ presets: [{ ...valid, skills: ["pdf"] }], defaultId: "a1", subagentDefaultId: null });
    expect(store.getState().status.p1).toBe("ready");
    expect(store.getState().get("p1", "a1")?.name).toBe("Frontend");
    expect(called("keep_setting")).toEqual([]);
  });

  it("keeps a value one bad preset was left out of aside, before anything is saved", async () => {
    db.set("agentPresets.p1", { presets: [valid, { id: "bad" }], defaultId: null, subagentDefaultId: null });
    const store = createAgentPresetsStore();
    await store.getState().load("p1");
    expect(store.getState().list("p1").map((p) => p.id)).toEqual(["a1"]);
    await store.getState().create("p1", { name: "Backend" });
    expect(calls.map((c) => c.cmd).filter((cmd) => cmd !== "get_setting")).toEqual(["keep_setting", "set_setting"]);
    expect(called("keep_setting")).toEqual([{ key: "agentPresets.p1" }]);
  });

  it("keeps a value that is no presets at all aside too, and starts empty", async () => {
    db.set("agentPresets.p1", "not presets");
    const store = createAgentPresetsStore();
    expect(await store.getState().load("p1")).toEqual({ presets: [], defaultId: null, subagentDefaultId: null });
    expect(called("keep_setting")).toEqual([{ key: "agentPresets.p1" }]);
  });

  it("keeps nothing aside for a value that read whole, nor for none", async () => {
    const store = createAgentPresetsStore();
    await store.getState().load("p1");
    db.set("agentPresets.p2", { presets: [valid], defaultId: null, subagentDefaultId: null });
    await store.getState().load("p2");
    expect(called("keep_setting")).toEqual([]);
  });

  it("reads a project once, whether its loads come together or one after the other", async () => {
    const store = createAgentPresetsStore();
    const [a, b] = await Promise.all([store.getState().load("p1"), store.getState().load("p1")]);
    expect(a).toBe(b);
    await store.getState().load("p1");
    expect(called("get_setting")).toEqual([{ key: "agentPresets.p1" }]);
  });

  it("tries a read that failed again at the next call, and changes nothing before one has read", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    readFails = true;
    const store = createAgentPresetsStore();
    expect(await store.getState().load("p1")).toEqual({ presets: [], defaultId: null, subagentDefaultId: null });
    expect(store.getState().status.p1).toBe("error");
    // A change made over presets that were not read would overwrite what is saved.
    expect(await refusal(store.getState().create("p1", { name: "Frontend" }))).toEqual({ code: "notRead", subject: undefined });
    expect(saved()).toEqual([]);
    readFails = false;
    db.set("agentPresets.p1", { presets: [valid], defaultId: null, subagentDefaultId: null });
    await store.getState().load("p1");
    expect(store.getState().status.p1).toBe("ready");
    expect(names(store.getState().list("p1"))).toEqual(["Frontend"]);
    expect(called("get_setting")).toHaveLength(3);
    warn.mockRestore();
  });
});

describe("what a change refuses", () => {
  it("refuses a blank name", async () => {
    const store = createAgentPresetsStore();
    expect(await refusal(store.getState().create("p1", { name: "" }))).toEqual({ code: "blankName", subject: undefined });
    expect(await refusal(store.getState().create("p1", { name: "   " }))).toEqual({ code: "blankName", subject: undefined });
    const frontend = await store.getState().create("p1", { name: "Frontend" });
    expect(await refusal(store.getState().update("p1", frontend.id, { name: " " }))).toEqual({ code: "blankName", subject: undefined });
  });

  it("refuses a name another preset has, whatever its case and the spaces around it", async () => {
    const store = createAgentPresetsStore();
    await store.getState().create("p1", { name: "Frontend" });
    expect(await refusal(store.getState().create("p1", { name: "Frontend" }))).toEqual({ code: "nameTaken", subject: "Frontend" });
    expect(await refusal(store.getState().create("p1", { name: "  FRONTEND " }))).toEqual({ code: "nameTaken", subject: "FRONTEND" });
    expect(await refusal(store.getState().create("p1", { name: "frontEnd" }))).toMatchObject({ code: "nameTaken" });
    expect(names(store.getState().list("p1"))).toEqual(["Frontend"]);
    // Taken in its own project only: another repo may name one the same.
    await store.getState().create("p2", { name: "Frontend" });
    expect(names(store.getState().list("p2"))).toEqual(["Frontend"]);
  });

  it("refuses renaming a preset onto another's name, but lets it change its own case", async () => {
    const store = createAgentPresetsStore();
    const frontend = await store.getState().create("p1", { name: "Frontend" });
    const backend = await store.getState().create("p1", { name: "Backend" });
    expect(await refusal(store.getState().update("p1", backend.id, { name: " frontend " }))).toEqual({ code: "nameTaken", subject: "frontend" });
    expect(store.getState().get("p1", backend.id)?.name).toBe("Backend");
    expect((await store.getState().update("p1", frontend.id, { name: "FRONTEND" })).name).toBe("FRONTEND");
    expect(store.getState().get("p1", frontend.id)?.name).toBe("FRONTEND");
  });

  it("refuses a carried server named like dummyPlane's own, or Claude in Chrome", async () => {
    const store = createAgentPresetsStore();
    const server = (name: string) => ({ name, command: "npx", args: [], env: {} });
    expect(await refusal(store.getState().create("p1", { name: "A", carriedMcpServers: [server("DummyPlane")] }))).toEqual({ code: "reservedServerName", subject: "DummyPlane" });
    expect(await refusal(store.getState().create("p1", { name: "A", carriedMcpServers: [server(" claude-in-chrome ")] }))).toEqual({ code: "reservedServerName", subject: "claude-in-chrome" });
  });

  it("refuses a carried server with no command or no name", async () => {
    const store = createAgentPresetsStore();
    expect(await refusal(store.getState().create("p1", { name: "A", carriedMcpServers: [{ name: "docs", command: "  ", args: [], env: {} }] }))).toEqual({ code: "blankServer", subject: "docs" });
    expect(await refusal(store.getState().create("p1", { name: "A", carriedMcpServers: [{ name: "", command: "npx", args: [], env: {} }] }))).toEqual({ code: "blankServer", subject: undefined });
  });

  it("refuses two carried servers of one name, whatever the case", async () => {
    const store = createAgentPresetsStore();
    const server = (name: string) => ({ name, command: "npx", args: [], env: {} });
    expect(await refusal(store.getState().create("p1", { name: "A", carriedMcpServers: [server("docs"), server("Docs")] }))).toEqual({ code: "serverTwice", subject: "Docs" });
  });

  it("refuses the same of a preset already made, when it is changed", async () => {
    const store = createAgentPresetsStore();
    const frontend = await store.getState().create("p1", { name: "Frontend", carriedMcpServers: [{ name: "docs", command: "npx", args: ["-y", "docs"], env: { KEY: "{tmp}/k" } }] });
    expect(await refusal(store.getState().update("p1", frontend.id, { carriedMcpServers: [{ name: "dummyplane", command: "x", args: [], env: {} }] }))).toMatchObject({ code: "reservedServerName" });
    // The preset is as it was.
    expect(store.getState().get("p1", frontend.id)?.carriedMcpServers).toEqual([{ name: "docs", command: "npx", args: ["-y", "docs"], env: { KEY: "{tmp}/k" } }]);
  });

  it("saves nothing, and changes nothing in the store, for a change it refused", async () => {
    const store = createAgentPresetsStore();
    await store.getState().create("p1", { name: "Frontend" });
    const before = { saves: saved().length, version: store.getState().version, byProject: store.getState().byProject };
    await refusal(store.getState().create("p1", { name: "frontend" }));
    await refusal(store.getState().create("p1", { name: "" }));
    await refusal(store.getState().create("p1", { name: "B", carriedMcpServers: [{ name: "dummyplane", command: "x", args: [], env: {} }] }));
    expect(saved()).toHaveLength(before.saves);
    expect(store.getState().version).toBe(before.version);
    expect(store.getState().byProject).toBe(before.byProject);
  });

  it("trims the name it keeps, and a carried server's", async () => {
    const store = createAgentPresetsStore();
    const made = await store.getState().create("p1", { name: "  Frontend  ", carriedMcpServers: [{ name: " docs ", command: " npx ", args: [], env: {} }] });
    expect(made.name).toBe("Frontend");
    expect(made.carriedMcpServers).toEqual([{ name: "docs", command: "npx", args: [], env: {} }]);
  });
});

describe("duplicate", () => {
  it("gives a copy under a free name, right after its source, with an id of its own", async () => {
    const store = createAgentPresetsStore();
    const frontend = await store.getState().create("p1", { name: "Frontend", model: "opus", skills: ["pdf"], instructions: "Be brief." });
    await store.getState().create("p1", { name: "Backend" });
    const second = await store.getState().duplicate("p1", frontend.id);
    expect(second.name).toBe("Frontend (2)");
    expect(second.id).not.toBe(frontend.id);
    expect(second).toMatchObject({ model: "opus", skills: ["pdf"], instructions: "Be brief." });
    expect(names(store.getState().list("p1"))).toEqual(["Frontend", "Frontend (2)", "Backend"]);
    const third = await store.getState().duplicate("p1", frontend.id);
    expect(third.name).toBe("Frontend (3)");
    // Right after the source each time: the later copy comes before the earlier one.
    expect(names(store.getState().list("p1"))).toEqual(["Frontend", "Frontend (3)", "Frontend (2)", "Backend"]);
    expect(new Set(store.getState().list("p1").map((p) => p.id)).size).toBe(4);
    // And it is saved so.
    expect(names((lastSaved()?.value as { presets: AgentPreset[] }).presets)).toEqual(["Frontend", "Frontend (3)", "Frontend (2)", "Backend"]);
  });

  it("is neither the Default nor the Sub-agent default, of a source that is both", async () => {
    const store = createAgentPresetsStore();
    const frontend = await store.getState().create("p1", { name: "Frontend" });
    await store.getState().setDefault("p1", frontend.id);
    await store.getState().setSubagentDefault("p1", frontend.id);
    const copy = await store.getState().duplicate("p1", frontend.id);
    const { defaultId, subagentDefaultId } = store.getState().byProject.p1;
    expect([defaultId, subagentDefaultId]).toEqual([frontend.id, frontend.id]);
    expect([defaultId, subagentDefaultId]).not.toContain(copy.id);
  });

  it("takes a name another preset already has as a copy's: the next number", async () => {
    const store = createAgentPresetsStore();
    const frontend = await store.getState().create("p1", { name: "Frontend" });
    await store.getState().create("p1", { name: "frontend (2)" });
    expect((await store.getState().duplicate("p1", frontend.id)).name).toBe("Frontend (3)");
  });

  it("refuses a preset the project does not have", async () => {
    const store = createAgentPresetsStore();
    expect(await refusal(store.getState().duplicate("p1", "ghost"))).toEqual({ code: "notFound", subject: "ghost" });
  });
});

describe("Default, Sub-agent default and delete", () => {
  it("stores the id of the Default and of the Sub-agent default, and none when given null", async () => {
    const store = createAgentPresetsStore();
    const frontend = await store.getState().create("p1", { name: "Frontend" });
    const backend = await store.getState().create("p1", { name: "Backend" });
    await store.getState().setDefault("p1", frontend.id);
    await store.getState().setSubagentDefault("p1", backend.id);
    expect(store.getState().byProject.p1).toMatchObject({ defaultId: frontend.id, subagentDefaultId: backend.id });
    expect(lastSaved()?.value).toMatchObject({ defaultId: frontend.id, subagentDefaultId: backend.id });
    await store.getState().setDefault("p1", null);
    expect(store.getState().byProject.p1).toMatchObject({ defaultId: null, subagentDefaultId: backend.id });
  });

  it("saves nothing when the Default is already the one asked for", async () => {
    const store = createAgentPresetsStore();
    const frontend = await store.getState().create("p1", { name: "Frontend" });
    await store.getState().setDefault("p1", frontend.id);
    const saves = saved().length;
    const version = store.getState().version;
    await store.getState().setDefault("p1", frontend.id);
    expect(saved()).toHaveLength(saves);
    expect(store.getState().version).toBe(version);
  });

  it("refuses a Default or a Sub-agent default the project does not have", async () => {
    const store = createAgentPresetsStore();
    await store.getState().create("p1", { name: "Frontend" });
    expect(await refusal(store.getState().setDefault("p1", "ghost"))).toEqual({ code: "notFound", subject: "ghost" });
    expect(await refusal(store.getState().setSubagentDefault("p1", "ghost"))).toEqual({ code: "notFound", subject: "ghost" });
    expect(store.getState().byProject.p1.defaultId).toBeNull();
  });

  it("clears the Default, and the Sub-agent default, of a preset deleted, and remembers it was deleted", async () => {
    const store = createAgentPresetsStore();
    const frontend = await store.getState().create("p1", { name: "Frontend" });
    const backend = await store.getState().create("p1", { name: "Backend" });
    await store.getState().setDefault("p1", frontend.id);
    await store.getState().setSubagentDefault("p1", frontend.id);
    const before = store.getState().version;
    await store.getState().delete("p1", frontend.id);
    expect(store.getState().byProject.p1).toEqual({ presets: [backend], defaultId: null, subagentDefaultId: null });
    expect(store.getState().deleted).toEqual({ [frontend.id]: true });
    expect(store.getState().version).toBeGreaterThan(before);
    expect(lastSaved()?.value).toEqual({ presets: [backend], defaultId: null, subagentDefaultId: null });
  });

  it("keeps the marks of the presets it did not delete", async () => {
    const store = createAgentPresetsStore();
    const frontend = await store.getState().create("p1", { name: "Frontend" });
    const backend = await store.getState().create("p1", { name: "Backend" });
    await store.getState().setDefault("p1", backend.id);
    await store.getState().setSubagentDefault("p1", backend.id);
    await store.getState().delete("p1", frontend.id);
    expect(store.getState().byProject.p1).toMatchObject({ defaultId: backend.id, subagentDefaultId: backend.id });
  });

  it("refuses to delete a preset the project does not have, and marks nothing deleted", async () => {
    const store = createAgentPresetsStore();
    await store.getState().create("p1", { name: "Frontend" });
    expect(await refusal(store.getState().delete("p1", "ghost"))).toEqual({ code: "notFound", subject: "ghost" });
    expect(store.getState().deleted).toEqual({});
  });

  it("finds a preset by name whatever its case and the spaces around it, in its project only", async () => {
    const store = createAgentPresetsStore();
    const frontend = await store.getState().create("p1", { name: "Frontend" });
    await store.getState().create("p2", { name: "Backend" });
    expect(store.getState().byName("p1", " frontend ")?.id).toBe(frontend.id);
    expect(store.getState().byName("p1", "FRONTEND")?.id).toBe(frontend.id);
    expect(store.getState().byName("p1", "Backend")).toBeUndefined();
    expect(store.getState().byName("p3", "Frontend")).toBeUndefined();
  });
});
