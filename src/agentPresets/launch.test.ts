// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { watchFirstQuestion } from "@/agents/firstQuestion";
import { launchAgent, type LaunchOptions } from "@/agents/launchAgent";
import { addTerminal } from "@/agents/terminals";
import type { Workspace } from "@/ipc/db";
import { MANAGER_ROLE, STORED_FLEET_ROLE } from "@/ipc/pty";
import { managerPayload } from "@/mission/manager";
import { missionOf } from "@/mission/store";
import { nodesMessages } from "@/nodes/messages";
import { buildSpawnSpec, fleetSession, launchSettingsOf, newTerminalPayload, sameLaunch } from "@/nodes/terminal/launch";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { presetApplies, presetFingerprint, presetLaunchKey, samePresetKey } from "./fingerprint";
import { launchPresetOf, projectOfNode, projectOfWorkspace, withDefaultPreset } from "./launch";
import { agentPresetsStore } from "./store";
import type { AgentPreset } from "./types";

// What launchAgent and a Manager's creation reach by import: none of it is under test, all of it needs a canvas.
vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/nodes/terminal/registry", () => ({ stopTerminal: vi.fn(), markForAutostart: vi.fn(), quietFor: vi.fn(() => 0), freshText: vi.fn(() => "") }));
vi.mock("@/agents/spawnTree", () => ({ reflowSpawnTree: vi.fn(() => true) }));
vi.mock("@/agents/terminals", () => ({ addTerminal: vi.fn(), removeNodes: vi.fn(), removeFromStoredScene: vi.fn() }));
vi.mock("@/agents/sceneAccess", () => ({ sceneAccess: vi.fn(() => undefined) }));
vi.mock("@/agents/firstQuestion", () => ({ watchFirstQuestion: vi.fn() }));
vi.mock("@/agents/naming", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/agents/naming")>()), nameForNewAgent: vi.fn(async () => "Batman") }));

/** The settings the database holds, by key; the project of each node the database knows; every IPC call, in order. */
let db: Map<string, unknown>;
let projectsOfNodes: Record<string, string>;
let calls: { cmd: string; args: Record<string, unknown> }[];
let readFails: boolean;

const called = (cmd: string) => calls.filter((c) => c.cmd === cmd).map((c) => c.args);

const workspace = (id: string, projectId: string): Workspace => ({ id, projectId, name: id, position: 0, pantheon: null, kind: "canvas", folder: null });

const reset = () => agentPresetsStore.setState({ byProject: {}, status: {}, deleted: {}, version: 0 });

/** The project p1 open on its workspace w1; w2 is p2's. */
function seedWorkspaces() {
  workspacesStore.setState({ projectId: "p1", workspaces: [workspace("w1", "p1"), workspace("w2", "p2")], activeId: "w1", status: "ready" });
}

const claude = (name = "Batman"): TerminalPayload => newTerminalPayload({ title: "", cwd: "C:/code/api", agent: "claude", command: "", shell: "default" }, name);

beforeEach(() => {
  db = new Map();
  projectsOfNodes = {};
  calls = [];
  readFails = false;
  mockIPC((cmd, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    calls.push({ cmd, args: a });
    if (cmd === "get_setting") {
      if (readFails) throw { kind: "db", message: "database is locked" };
      return db.get(a.key as string) ?? null;
    }
    if (cmd === "set_setting") db.set(a.key as string, a.value);
    if (cmd === "projects_of_nodes") return projectsOfNodes;
    return null;
  });
  reset();
  seedWorkspaces();
  nodesStore.setState({ nodes: {} });
  vi.clearAllMocks();
  vi.mocked(addTerminal).mockResolvedValue("n1");
});
afterEach(() => clearMocks());

const presets = () => agentPresetsStore.getState();

describe("withDefaultPreset: a new terminal of a project", () => {
  it("gets the project's Default", async () => {
    const frontend = await presets().create("p1", { name: "Frontend" });
    await presets().setDefault("p1", frontend.id);
    expect((await withDefaultPreset(claude(), "p1")).presetId).toBe(frontend.id);
  });

  it("takes the one the user chose over the Default", async () => {
    const frontend = await presets().create("p1", { name: "Frontend" });
    const backend = await presets().create("p1", { name: "Backend" });
    await presets().setDefault("p1", frontend.id);
    expect((await withDefaultPreset(claude(), "p1", backend.id)).presetId).toBe(backend.id);
  });

  it("takes the one the user chose when the project has no Default", async () => {
    const backend = await presets().create("p1", { name: "Backend" });
    expect((await withDefaultPreset(claude(), "p1", backend.id)).presetId).toBe(backend.id);
  });

  it("falls back to the Default when the chosen preset is not the project's", async () => {
    const frontend = await presets().create("p1", { name: "Frontend" });
    await presets().setDefault("p1", frontend.id);
    expect((await withDefaultPreset(claude(), "p1", "ghost")).presetId).toBe(frontend.id);
    // Another project's preset is not this project's.
    const other = await presets().create("p2", { name: "Other" });
    expect((await withDefaultPreset(claude(), "p1", other.id)).presetId).toBe(frontend.id);
  });

  it("gets none without a Default, nor without a chosen preset it has: the payload is left as it is", async () => {
    await presets().create("p1", { name: "Frontend" });
    const payload = claude();
    const same = await withDefaultPreset(payload, "p1");
    expect(same).toBe(payload);
    expect("presetId" in same).toBe(false);
    expect("presetId" in (await withDefaultPreset(payload, "p1", "ghost"))).toBe(false);
  });

  it("reads the project it is asked for: p2's Default is not p1's", async () => {
    const frontend = await presets().create("p1", { name: "Frontend" });
    await presets().setDefault("p1", frontend.id);
    expect("presetId" in (await withDefaultPreset(claude(), "p2"))).toBe(false);
    expect(called("get_setting")).toContainEqual({ key: "agentPresets.p2" });
  });

  it("gives a Codex agent the Default of its own CLI, and none of Claude's", async () => {
    const frontend = await presets().create("p1", { name: "Frontend" });
    const reviewer = await presets().create("p1", { name: "Reviewer", agent: "codex" });
    await presets().setDefault("p1", frontend.id);
    const codex = newTerminalPayload({ title: "", cwd: "C:/code/api", agent: "codex", command: "", shell: "default" });
    // The project's one Default is Claude's: a Codex agent of the project has none, a chosen preset of its own aside.
    expect(await withDefaultPreset(codex, "p1")).toBe(codex);
    expect(await withDefaultPreset(codex, "p1", frontend.id)).toBe(codex);
    expect((await withDefaultPreset(codex, "p1", reviewer.id)).presetId).toBe(reviewer.id);
    await presets().setDefault("p1", reviewer.id);
    expect((await withDefaultPreset(codex, "p1")).presetId).toBe(reviewer.id);
    // And a Claude agent gets none of Codex's.
    const plain = claude();
    expect(await withDefaultPreset(plain, "p1")).toBe(plain);
  });

  it("gives none to a shell, an Ollama chat, a Custom command, nor a terminal of no project, and reads nothing for them", async () => {
    const frontend = await presets().create("p1", { name: "Frontend" });
    await presets().setDefault("p1", frontend.id);
    calls.length = 0;
    for (const agent of ["shell", "ollama", "custom", "aider"] as const) {
      const payload = newTerminalPayload({ title: "", cwd: "C:/code/api", agent, command: "", shell: "default" });
      expect(await withDefaultPreset(payload, "p1", frontend.id)).toBe(payload);
    }
    const noProject = claude();
    expect(await withDefaultPreset(noProject, null)).toBe(noProject);
    expect(calls).toEqual([]);
  });

  it("leaves a terminal that has a preset already as it is", async () => {
    const frontend = await presets().create("p1", { name: "Frontend" });
    const backend = await presets().create("p1", { name: "Backend" });
    await presets().setDefault("p1", frontend.id);
    const chosen = { ...claude(), presetId: backend.id };
    expect(await withDefaultPreset(chosen, "p1")).toBe(chosen);
  });
});

describe("a fleet's session and a Manager keep their own setup", () => {
  it("a fleet's session gets no preset, Default or chosen", async () => {
    const frontend = await presets().create("p1", { name: "Frontend" });
    await presets().setDefault("p1", frontend.id);
    const fleet = fleetSession("Chef", { cwd: "C:/code/api", shell: "default" });
    expect(fleet.role).toBe(STORED_FLEET_ROLE);
    const given = await withDefaultPreset(fleet, "p1");
    expect(given).toBe(fleet);
    expect("presetId" in given).toBe(false);
    expect("presetId" in (await withDefaultPreset(fleet, "p1", frontend.id))).toBe(false);
  });

  it("a Manager gets none either", async () => {
    const frontend = await presets().create("p1", { name: "Frontend" });
    await presets().setDefault("p1", frontend.id);
    const manager: TerminalPayload = { ...claude("Manager"), role: MANAGER_ROLE, fleet: "chef" };
    const given = await withDefaultPreset(manager, "p1");
    expect(given).toBe(manager);
    expect("presetId" in given).toBe(false);
    expect("presetId" in (await withDefaultPreset(manager, "p1", frontend.id))).toBe(false);
  });

  it("presetApplies is true only for an agent of a CLI that takes presets, with a preset and no role", () => {
    const withPreset = { ...claude(), presetId: "a1" };
    expect(presetApplies(withPreset)).toBe(true);
    expect(presetApplies(claude())).toBe(false);
    expect(presetApplies({ ...withPreset, role: STORED_FLEET_ROLE })).toBe(false);
    expect(presetApplies({ ...withPreset, role: MANAGER_ROLE, fleet: "chef" })).toBe(false);
    for (const agent of ["codex", "gemini", "grok"] as const) expect(presetApplies({ ...withPreset, agent }), agent).toBe(true);
    for (const agent of ["shell", "custom", "aider", "ollama", "opencode", "qwen", "cursor"] as const) expect(presetApplies({ ...withPreset, agent }), agent).toBe(false);
    expect(presetApplies({ ...withPreset, presetId: "" })).toBe(false);
  });
});

describe("projectOfWorkspace and projectOfNode", () => {
  it("names the project of a workspace, the open one for none, and none for a workspace it does not know", () => {
    expect(projectOfWorkspace("w1")).toBe("p1");
    expect(projectOfWorkspace("w2")).toBe("p2");
    expect(projectOfWorkspace(null)).toBe("p1");
    expect(projectOfWorkspace(undefined)).toBe("p1");
    expect(projectOfWorkspace("w9")).toBeNull();
  });

  it("names the project of a terminal through its workspace, else as the database knows it", async () => {
    nodesStore.setState({ nodes: { n1: { workspaceId: "w2", kind: "terminal", payload: claude() } } });
    expect(await projectOfNode("n1")).toBe("p2");
    expect(called("projects_of_nodes")).toEqual([]);
    projectsOfNodes = { gone: "p7" };
    expect(await projectOfNode("gone")).toBe("p7");
    expect(called("projects_of_nodes")).toEqual([{ nodeIds: ["gone"] }]);
    expect(await projectOfNode("nobody")).toBeNull();
  });
});

describe("launchPresetOf", () => {
  const seed = (...saved: Partial<AgentPreset>[]) =>
    db.set("agentPresets.p1", { presets: saved.map((p, i) => ({ id: `a${i + 1}`, name: `Preset ${i + 1}`, agent: "claude", ...p })), defaultId: null, subagentDefaultId: null });
  const inW1 = (payload: TerminalPayload, id = "n1") => nodesStore.setState({ nodes: { [id]: { workspaceId: "w1", kind: "terminal", payload } } });

  it("reads the terminal's preset from its workspace's project", async () => {
    seed({ model: "opus", skills: ["pdf"] });
    const payload = { ...claude(), presetId: "a1" };
    inW1(payload);
    const found = await launchPresetOf("n1", payload);
    expect(found).toMatchObject({ preset: { id: "a1", name: "Preset 1", model: "opus", skills: ["pdf"] } });
    expect(found.deleted).toBeUndefined();
    expect(called("get_setting")).toEqual([{ key: "agentPresets.p1" }]);
  });

  it("reads it from the project of the terminal's workspace, whichever project is open", async () => {
    db.set("agentPresets.p2", { presets: [{ id: "b1", name: "Other", agent: "claude" }], defaultId: null, subagentDefaultId: null });
    const payload = { ...claude(), presetId: "b1" };
    nodesStore.setState({ nodes: { n2: { workspaceId: "w2", kind: "terminal", payload } } });
    expect(await launchPresetOf("n2", payload)).toMatchObject({ preset: { id: "b1" } });
    expect(called("get_setting")).toEqual([{ key: "agentPresets.p2" }]);
  });

  it("says deleted for an id its project no longer has", async () => {
    seed({});
    const payload = { ...claude(), presetId: "gone" };
    inW1(payload);
    expect(await launchPresetOf("n1", payload)).toEqual({ deleted: true });
  });

  it("gives nothing for a terminal it does not apply to, and reads nothing for it", async () => {
    seed({});
    const payloads: TerminalPayload[] = [
      { ...fleetSession("Chef", { cwd: "C:/code/api", shell: "default" }), presetId: "a1" },
      { ...claude(), role: MANAGER_ROLE, fleet: "chef", presetId: "a1" },
      { ...claude(), agent: "aider", presetId: "a1" },
      { ...claude(), agent: "shell", presetId: "a1" },
      claude(),
    ];
    for (const payload of payloads) {
      inW1(payload);
      expect(await launchPresetOf("n1", payload)).toEqual({});
    }
    expect(calls).toEqual([]);
  });

  it("falls back to the database for the project of a terminal whose workspace is not on screen", async () => {
    seed({ model: "haiku" });
    const payload = { ...claude(), presetId: "a1" };
    nodesStore.setState({ nodes: { off: { workspaceId: "w9", kind: "terminal", payload } } });
    projectsOfNodes = { off: "p1" };
    expect(await launchPresetOf("off", payload)).toMatchObject({ preset: { id: "a1", model: "haiku" } });
    expect(called("projects_of_nodes")).toEqual([{ nodeIds: ["off"] }]);
    expect(called("get_setting")).toEqual([{ key: "agentPresets.p1" }]);
  });

  it("falls back to the database for a terminal not in the store at all", async () => {
    seed({});
    projectsOfNodes = { stored: "p1" };
    expect(await launchPresetOf("stored", { ...claude(), presetId: "a1" })).toMatchObject({ preset: { id: "a1" } });
    expect(called("projects_of_nodes")).toEqual([{ nodeIds: ["stored"] }]);
  });

  it("refuses when no project knows the terminal: its preset is unknown, not gone", async () => {
    await expect(launchPresetOf("nobody", { ...claude(), presetId: "a1" })).rejects.toThrow(nodesMessages.presetsNotRead);
    expect(called("get_setting")).toEqual([]);
  });

  it("refuses, rather than launch with everything, when the presets could not be read", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    readFails = true;
    const payload = { ...claude(), presetId: "a1" };
    inW1(payload);
    await expect(launchPresetOf("n1", payload)).rejects.toThrow(nodesMessages.presetsNotRead);
    warn.mockRestore();
  });
});

describe("editing a preset flags its running terminals for a restart", () => {
  const SAVED = { id: "a1", name: "Frontend", agent: "claude", model: "opus", skills: ["pdf"] };
  const payload = (): TerminalPayload => ({ ...claude(), presetId: "a1" });

  beforeEach(async () => {
    db.set("agentPresets.p1", { presets: [SAVED], defaultId: null, subagentDefaultId: null });
    await presets().load("p1");
  });

  it("keys the launch by the preset's id and a fingerprint of what it reads", () => {
    const launched = launchSettingsOf(payload());
    expect(launched.preset).toBe(`a1:${presetFingerprint(presets().get("p1", "a1")!)}`);
    expect(launched.preset).toMatch(/^a1:[0-9a-f]{8}$/);
  });

  it("offers a restart once the preset is edited", async () => {
    const launched = launchSettingsOf(payload());
    expect(sameLaunch(launched, launchSettingsOf(payload()))).toBe(true);
    await presets().update("p1", "a1", { skills: ["x"] });
    expect(sameLaunch(launched, launchSettingsOf(payload()))).toBe(false);
  });

  it("offers one for each field a launch reads", async () => {
    const edits: Partial<AgentPreset>[] = [
      { model: "haiku" },
      { effort: "max" },
      { permission: "work" },
      { skills: ["pdf", "x"] },
      { plugins: ["p@m"] },
      { mcpServers: ["docs"] },
      { subagents: ["reviewer"] },
      { carriedMcpServers: [{ name: "docs", command: "npx", args: [], env: {} }] },
      { instructions: "Be brief." },
    ];
    for (const edit of edits) {
      reset();
      db.set("agentPresets.p1", { presets: [SAVED], defaultId: null, subagentDefaultId: null });
      await presets().load("p1");
      const launched = launchSettingsOf(payload());
      await presets().update("p1", "a1", edit);
      expect(sameLaunch(launched, launchSettingsOf(payload())), JSON.stringify(edit)).toBe(false);
    }
  });

  it("offers none for a rename, nor for the same names in another order", async () => {
    const launched = launchSettingsOf(payload());
    await presets().update("p1", "a1", { name: "Frontend, again" });
    expect(sameLaunch(launched, launchSettingsOf(payload()))).toBe(true);
    await presets().update("p1", "a1", { skills: ["pdf"] });
    expect(sameLaunch(launched, launchSettingsOf(payload()))).toBe(true);
    await presets().update("p1", "a1", { skills: ["b", "a"] });
    const reordered = launchSettingsOf(payload());
    await presets().update("p1", "a1", { skills: ["a", "b"] });
    expect(sameLaunch(reordered, launchSettingsOf(payload()))).toBe(true);
  });

  it("keeps a restart offer apart from the terminal's own settings", () => {
    const launched = launchSettingsOf(payload());
    expect(sameLaunch(launched, launchSettingsOf({ ...payload(), model: "haiku" }))).toBe(false);
    expect(sameLaunch(launched, launchSettingsOf({ ...payload(), presetId: undefined }))).toBe(false);
  });

  it("takes a preset not read yet for the same, so that no restart is offered on a guess", () => {
    const launched = launchSettingsOf(payload());
    reset();
    const unread = launchSettingsOf(payload());
    expect(unread.preset).toBe("a1:?");
    expect(sameLaunch(launched, unread)).toBe(true);
    expect(sameLaunch(unread, launched)).toBe(true);
    // A launch of another preset is another launch.
    expect(sameLaunch(unread, launchSettingsOf({ ...payload(), presetId: "a2" }))).toBe(false);
  });

  it("offers a restart once the preset is deleted", async () => {
    const launched = launchSettingsOf(payload());
    await presets().delete("p1", "a1");
    const deleted = launchSettingsOf(payload());
    expect(deleted.preset).toBe("a1:deleted");
    expect(sameLaunch(launched, deleted)).toBe(false);
    expect(sameLaunch(deleted, launchSettingsOf(payload()))).toBe(true);
  });

  it("has no preset key without a preset the launch applies, whatever the store holds", () => {
    expect("preset" in launchSettingsOf(claude())).toBe(false);
    expect("preset" in launchSettingsOf({ ...payload(), role: MANAGER_ROLE, fleet: "chef" })).toBe(false);
    expect("preset" in launchSettingsOf({ ...payload(), role: STORED_FLEET_ROLE })).toBe(false);
    expect("preset" in launchSettingsOf({ ...payload(), agent: "codex" })).toBe(false);
    expect(presetLaunchKey(claude())).toBeUndefined();
  });
});

describe("samePresetKey and presetFingerprint", () => {
  const preset = (over: Partial<AgentPreset> = {}): AgentPreset => ({
    id: "a1",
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
    ...over,
  });

  it("compares keys: none is none, a key not read is the same preset", () => {
    expect(samePresetKey(undefined, undefined)).toBe(true);
    expect(samePresetKey("a1:1234abcd", "a1:1234abcd")).toBe(true);
    expect(samePresetKey("a1:1234abcd", "a1:ffffffff")).toBe(false);
    expect(samePresetKey("a1:1234abcd", undefined)).toBe(false);
    expect(samePresetKey("a1:?", "a1:1234abcd")).toBe(true);
    expect(samePresetKey("a1:1234abcd", "a2:?")).toBe(false);
    expect(samePresetKey("a1:?", undefined)).toBe(false);
  });

  it("does not read the name, and does not mind the order of its sets", () => {
    expect(presetFingerprint(preset({ name: "Other" }))).toBe(presetFingerprint(preset()));
    // What it is for is for people and spawners: no terminal is offered a restart for it.
    expect(presetFingerprint(preset({ description: "For release pages" }))).toBe(presetFingerprint(preset()));
    expect(presetFingerprint(preset({ skills: ["b", "a"], plugins: ["y", "x"] }))).toBe(presetFingerprint(preset({ skills: ["a", "b"], plugins: ["x", "y"] })));
    const server = (name: string, env: Record<string, string>) => ({ name, command: "npx", args: ["-y"], env });
    expect(presetFingerprint(preset({ carriedMcpServers: [server("b", { A: "1", B: "2" }), server("a", {})] }))).toBe(
      presetFingerprint(preset({ carriedMcpServers: [server("a", {}), server("b", { B: "2", A: "1" })] })),
    );
  });

  it("reads everything a launch reads", () => {
    const base = presetFingerprint(preset());
    for (const edit of [{ model: "opus" }, { effort: "low" as const }, { permission: "ask" as const }, { skills: ["a"] }, { instructions: "x" }, { mcpServers: ["m"] }, { subagents: ["s"] }, { plugins: ["p"] }]) {
      expect(presetFingerprint(preset(edit)), JSON.stringify(edit)).not.toBe(base);
    }
    expect(presetFingerprint(preset({ skills: ["a"] }))).not.toBe(presetFingerprint(preset({ plugins: ["a"] })));
  });
});

describe("who creates a terminal with a preset: launchAgent (the menu's launch, a group's, 'Add an agent')", () => {
  const options: LaunchOptions = { cwd: "C:/code/api", shell: "default", title: "", command: "" };
  const centre = { x: 100, y: 100 };
  /** The payload `addTerminal` was last given. */
  const created = (): TerminalPayload => vi.mocked(addTerminal).mock.lastCall![1];

  it("starts a Claude agent from the project's Default preset", async () => {
    const frontend = await presets().create("p1", { name: "Frontend" });
    await presets().setDefault("p1", frontend.id);
    expect(await launchAgent("claude", options, centre)).toBe("n1");
    expect(created()).toMatchObject({ agent: "claude", name: "Batman", presetId: frontend.id });
    expect(vi.mocked(addTerminal).mock.lastCall?.[0]).toBe("w1");
    // A chat of the engine (`@/engine/launchChat`): its kit applies the preset, and no CLI screen asks a first question.
    expect(created().engine).toMatchObject({ mode: "auto" });
    expect(watchFirstQuestion).not.toHaveBeenCalled();
  });

  it("starts it from the preset the user chose, over the Default", async () => {
    const frontend = await presets().create("p1", { name: "Frontend" });
    const backend = await presets().create("p1", { name: "Backend" });
    await presets().setDefault("p1", frontend.id);
    await launchAgent("claude", options, centre, backend.id);
    expect(created().presetId).toBe(backend.id);
  });

  it("starts it without a preset in a project with no Default", async () => {
    await presets().create("p1", { name: "Frontend" });
    await launchAgent("claude", options, centre);
    expect(created().agent).toBe("claude");
    expect("presetId" in created()).toBe(false);
  });

  it("reads the Default of the workspace's project: another repo's workspace gets its own", async () => {
    const frontend = await presets().create("p1", { name: "Frontend" });
    const other = await presets().create("p2", { name: "Other" });
    await presets().setDefault("p1", frontend.id);
    await presets().setDefault("p2", other.id);
    workspacesStore.setState({ activeId: "w2" });
    await launchAgent("claude", options, centre);
    expect(created().presetId).toBe(other.id);
  });

  it("gives a Codex agent and a shell none", async () => {
    const frontend = await presets().create("p1", { name: "Frontend" });
    await presets().setDefault("p1", frontend.id);
    for (const agent of ["codex", "shell"] as const) {
      await launchAgent(agent, options, centre, frontend.id);
      expect("presetId" in created(), agent).toBe(false);
    }
  });

  it("starts nothing without an active workspace", async () => {
    workspacesStore.setState({ activeId: null });
    expect(await launchAgent("claude", options, centre)).toBeNull();
    expect(addTerminal).not.toHaveBeenCalled();
  });
});

describe("a mission's Manager", () => {
  const session: TerminalPayload = { title: "Chef", name: "Chef", agent: "claude", cwd: "C:/code/proj", shell: "pwsh", command: "", sessionId: "s0", role: "orchestrator", accountId: "work", model: "opus", effort: "high" };

  it("takes no preset, though its project has a Default: its payload has none, its launch reads none", async () => {
    const frontend = await presets().create("p1", { name: "Frontend", model: "claude-haiku-5-5", permission: "ask" });
    await presets().setDefault("p1", frontend.id);
    await nodesStore.getState().create("chef", {
      workspaceId: "w1",
      kind: "fleet",
      payload: { name: "Chef", session: { ...session, presetId: frontend.id }, mission: { state: "lancement", maxAgents: 4, members: [], name: "Auth" } },
    });
    const payload = managerPayload("chef", missionOf(nodesStore.getState().nodes.chef)!, "claude", "Manager")!;
    expect(payload).toMatchObject({ role: MANAGER_ROLE, fleet: "chef", agent: "claude" });
    expect("presetId" in payload).toBe(false);
    // Whatever preset were passed to its launch: the Manager keeps its own setup.
    const spec = buildSpawnSpec(payload, "new", frontend);
    expect(spec.claude).not.toHaveProperty("preset");
    expect(spec.claude?.model).toBe("opus");
    expect(spec.claude).not.toHaveProperty("permission");
  });
});
