import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { subagentSettingsStore } from "@/app/subagentSettings";
import { presetLaunchOf } from "@/agentPresets/ipc";
import type { AgentPreset } from "@/agentPresets/types";
import { readTerminalPayload, type TerminalPayload } from "@/nodes/types";
import { MANAGER_ROLE, STORED_FLEET_ROLE } from "@/ipc/pty";
import { noteModels } from "@/agents/modelEfforts";
import { amendLaunch, buildSpawnSpec, canResume, defaultTitle, isDefaultTitle, launchSettingsOf, newConversation, newTerminalPayload, fleetSession, relaunchMode, sameLaunch, shellsFor, switchedAgent, takesSetting } from "./launch";

const base = { title: "", cwd: "C:\\code\\dummyplane", agent: "shell" as const, command: "", shell: "default" as const };

// Sub-agents open as terminals by default, which keeps Codex's own off (and Ultra with them): the tests that send Ultra turn that off.
beforeEach(() => subagentSettingsStore.setState({ terminals: false }));
afterEach(() => subagentSettingsStore.setState({ terminals: true }));

describe("defaultTitle", () => {
  it("names the terminal after the agent and the folder", () => {
    expect(defaultTitle("claude", "C:\\code\\dummyplane\\")).toBe("Claude · dummyplane");
    expect(defaultTitle("shell", "/home/me/api")).toBe("Terminal · api");
    expect(defaultTitle("aider", "")).toBe("Aider");
  });

  it("still knows the title a plain terminal was given before, and no title the person wrote", () => {
    expect(isDefaultTitle("Shell · api", "shell", "/home/me/api")).toBe(true);
    expect(isDefaultTitle("Terminal · api", "shell", "/home/me/api")).toBe(true);
    expect(isDefaultTitle("Shell · other", "shell", "/home/me/api")).toBe(false);
    expect(isDefaultTitle("Shell · api", "claude", "/home/me/api")).toBe(false);
  });
});

describe("newTerminalPayload", () => {
  it("fills a blank title, trims the custom command and keeps the given name", () => {
    const payload = newTerminalPayload({ ...base, agent: "custom", command: "  npm run dev " }, "Cyborg");
    expect(payload.title).toBe("Custom · dummyplane");
    expect(payload.command).toBe("npm run dev");
    expect(payload.name).toBe("Cyborg");
    expect(payload.sessionId).toBeUndefined();
  });

  it("gives every Claude terminal its own session id", () => {
    const a = newTerminalPayload({ ...base, agent: "claude", title: "Agent" });
    const b = newTerminalPayload({ ...base, agent: "claude", title: "Agent" });
    expect(a.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(a.sessionId).not.toBe(b.sessionId);
    expect(a.title).toBe("Agent");
  });

  it("keeps the Ollama model and mode", () => {
    const payload = newTerminalPayload({ ...base, agent: "ollama", ollama: { model: "llama3", mode: "chat" } });
    expect(payload.ollama).toEqual({ model: "llama3", mode: "chat" });
  });
});

describe("a Codex terminal", () => {
  const codex = newTerminalPayload({ ...base, agent: "codex", title: "Codex" }, "Raven");
  const THREAD = "01a1c9a1-5e88-7920-b099-408693fc32af";

  it("starts as an agent of dummyPlane with no conversation yet: Codex names it once saved", () => {
    expect(codex.sessionId).toBeUndefined();
    expect(buildSpawnSpec(codex, "new")).toMatchObject({ agent: "codex", codex: { role: "agent" } });
    expect(buildSpawnSpec(codex, "new").claude).toBeUndefined();
    expect(canResume(codex)).toBe(false);
    expect(relaunchMode(codex)).toBe("new");
  });

  it("launches a manager sub-agent as any sub-agent: its marker changes neither its launch nor its settings", () => {
    for (const agent of ["claude", "codex"] as const) {
      const robin: TerminalPayload = { ...codex, agent, sessionId: agent === "claude" ? THREAD : undefined, spawnedBy: "batman", task: "Run the release" };
      for (const mode of ["new", "resume"] as const) expect(buildSpawnSpec({ ...robin, coordinator: true }, mode)).toEqual(buildSpawnSpec(robin, mode));
      expect(launchSettingsOf({ ...robin, coordinator: true })).toEqual(launchSettingsOf(robin));
    }
  });

  it("passes a sub-agent's pick to every launch, Claude's or Codex's, and nothing without one", () => {
    const extras = { skills: [], plugins: ["pdf@openai-runtime"] };
    for (const mode of ["new", "resume"] as const) {
      expect(buildSpawnSpec({ ...codex, extras }, mode).codex?.extras).toEqual(extras);
      expect(buildSpawnSpec({ ...codex, agent: "claude", sessionId: THREAD, extras }, mode).claude?.extras).toEqual(extras);
    }
    expect(buildSpawnSpec(codex, "new").codex).not.toHaveProperty("extras");
    expect(buildSpawnSpec({ ...codex, agent: "claude" }, "new").claude).not.toHaveProperty("extras");
    // A stored pick that picks no kind is none.
    expect(buildSpawnSpec({ ...codex, extras: {} }, "new").codex).not.toHaveProperty("extras");
  });

  it("resumes the thread Codex saved, and a new conversation forgets it", () => {
    const saved = { ...codex, sessionId: THREAD };
    expect(canResume(saved)).toBe(true);
    expect(relaunchMode(saved)).toBe("resume");
    expect(buildSpawnSpec(saved, "resume").codex?.sessionId).toBe(THREAD);
    expect(buildSpawnSpec(saved, "new").codex?.sessionId).toBeUndefined();
    expect({ ...saved, ...newConversation("codex") }.sessionId).toBeUndefined();
    // The thread is Codex's: Claude is started on an id of its own.
    expect(switchedAgent(saved, "claude").sessionId).not.toBe(THREAD);
    // A spawner's pick names the old CLI's skills, servers and plugins: it goes with it.
    expect(switchedAgent({ ...saved, extras: { skills: ["deploy"] } }, "claude")).toHaveProperty("extras", undefined);
  });

  it("carries a fleet's role, its night and Linear, never a model of Claude's", () => {
    const fleet = { ...fleetSession("Fleet", { cwd: "C:/p", shell: "default" }, "codex"), permission: "work" as const, linear: true as const };
    expect(fleet.role).toBe(STORED_FLEET_ROLE);
    expect(buildSpawnSpec(fleet, "new").codex).toEqual({ role: STORED_FLEET_ROLE, permission: "work", linear: true });
    expect(buildSpawnSpec({ ...codex, model: "sonnet" }, "new").codex?.model).toBeUndefined();
    expect(buildSpawnSpec({ ...codex, model: "claude-opus-5-5" }, "new").codex?.model).toBeUndefined();
    expect(buildSpawnSpec({ ...codex, model: "gpt-5.6-luna" }, "new").codex?.model).toBe("gpt-5.6-luna");
  });

  it("keeps its thread and a Codex fleet keeps its session when read back", () => {
    expect(readTerminalPayload({ ...codex, sessionId: THREAD })?.sessionId).toBe(THREAD);
  });
});

describe("a one-shot command", () => {
  const input = { title: "t", cwd: "C:/a", agent: "custom", command: "npm i", shell: "cmd" } as const;

  it("keeps the mark on the payload, only when asked", () => {
    expect(newTerminalPayload({ ...input, oneShot: true }).oneShot).toBe(true);
    expect("oneShot" in newTerminalPayload(input)).toBe(false);
  });

  it("survives a restart", () => {
    expect(readTerminalPayload({ ...input, name: "", oneShot: true })?.oneShot).toBe(true);
    expect(readTerminalPayload({ ...input, name: "" })?.oneShot).toBeUndefined();
  });

  it("is dropped when the terminal becomes another agent", () => {
    const change = switchedAgent(newTerminalPayload({ ...input, oneShot: true }), "codex");
    expect("oneShot" in change).toBe(true);
    expect(change.oneShot).toBeUndefined();
  });
});

describe("switchedAgent", () => {
  it("leaves the model and effort chosen for the old agent behind: the new one's flags would carry names it does not know", () => {
    const codex = { ...newTerminalPayload({ ...base, agent: "codex", title: "Codex" }), model: "gpt-5.6-luna", effort: "high" as const, permission: "edits" as const };
    const change = switchedAgent(codex, "gemini");
    expect(change).toHaveProperty("model", undefined);
    expect(change).toHaveProperty("effort", undefined);
    // What a mission lets it do unasked is no CLI's own: it stays.
    expect(change).not.toHaveProperty("permission");
    const next = buildSpawnSpec({ ...codex, ...change, agent: "gemini" }, "new");
    expect(next.launch).toMatchObject({ permission: "edits" });
    expect(next.launch).not.toHaveProperty("model");
  });

  it("ends what an agent started by hand in the shell was followed for: the user chose the agent", () => {
    const fromShell = { ...newTerminalPayload({ ...base, agent: "claude", title: "Agent" }), fromShell: true as const };
    const change = switchedAgent(fromShell, "shell");
    expect("fromShell" in change).toBe(true);
    expect(change.fromShell).toBeUndefined();
    expect(change.agent).toBe("shell");
  });
});

describe("buildSpawnSpec", () => {
  it("passes Claude options with the requested mode", () => {
    const payload = newTerminalPayload({ ...base, agent: "claude", title: "Agent" });
    expect(buildSpawnSpec(payload, "resume")).toEqual({
      cwd: base.cwd,
      shell: "default",
      agent: "claude",
      command: "",
      launch: { mode: "resume", sessionId: payload.sessionId, title: "Agent", role: "agent" },
      claude: { mode: "resume", sessionId: payload.sessionId, title: "Agent", role: "agent" },
    });
  });

  it("starts Claude with Remote Control, under the agent's name, when it is on", () => {
    const payload = { ...newTerminalPayload({ ...base, agent: "claude", title: "Agent" }, "Batman"), remoteControl: true };
    expect(buildSpawnSpec(payload, "new").claude?.remoteControl).toBe("Batman");
    expect(buildSpawnSpec({ ...payload, name: "" }, "new").claude?.remoteControl).toBe("Agent");
  });

  it("starts Claude on the model the router chose", () => {
    const payload = { ...newTerminalPayload({ ...base, agent: "claude", title: "Agent" }), model: "claude-haiku-5-5" };
    expect(buildSpawnSpec(payload, "new").claude?.model).toBe("claude-haiku-5-5");
    expect(buildSpawnSpec({ ...payload, model: undefined }, "new").claude).not.toHaveProperty("model");
  });

  it("starts Claude at the effort the edit panel chose, and gives no level when none is chosen", () => {
    const payload = { ...newTerminalPayload({ ...base, agent: "claude", title: "Agent" }), effort: "max" as const };
    expect(buildSpawnSpec(payload, "resume").claude?.effort).toBe("max");
    expect(buildSpawnSpec({ ...payload, effort: undefined }, "new").claude).not.toHaveProperty("effort");
    // Claude's levels mean nothing to Codex.
    expect(buildSpawnSpec({ ...payload, agent: "codex" }, "new").codex).not.toHaveProperty("effort");
  });

  it("names the output style the edit panel chose in both shapes of a Claude agent's launch, and in no other", () => {
    const payload = { ...newTerminalPayload({ ...base, agent: "claude", title: "Agent" }), outputStyle: "Pirate Talk" };
    const spec = buildSpawnSpec(payload, "new");
    // Rust reads the launch block when both come: the style is in both, or it would be dropped without a word.
    expect(spec.claude?.outputStyle).toBe("Pirate Talk");
    expect(spec.launch?.outputStyle).toBe("Pirate Talk");
    expect(launchSettingsOf(payload).outputStyle).toBe("Pirate Talk");
    // A plugin's ruleset travels as the style it is stored as: Rust reads the plugin from it.
    expect(buildSpawnSpec({ ...payload, outputStyle: "skill:caveman@caveman" }, "new").launch?.outputStyle).toBe("skill:caveman@caveman");
    // None chosen: no key at all, so a start noted before output styles reads as the same launch.
    const plain = { ...payload, outputStyle: undefined };
    expect(buildSpawnSpec(plain, "new").claude).not.toHaveProperty("outputStyle");
    expect(buildSpawnSpec(plain, "new").launch).not.toHaveProperty("outputStyle");
    expect(launchSettingsOf(plain)).not.toHaveProperty("outputStyle");
    expect(sameLaunch(launchSettingsOf(plain), launchSettingsOf(plain))).toBe(true);
    // Another style is another launch: its running terminal restarts on it.
    expect(sameLaunch(launchSettingsOf(plain), launchSettingsOf(payload))).toBe(false);
    expect(sameLaunch(launchSettingsOf(payload), launchSettingsOf({ ...payload, outputStyle: "Concise" }))).toBe(false);
    // A Fleet's session and a Manager answer as their roles say: nothing is sent, and nothing restarts for a style left out.
    for (const role of [STORED_FLEET_ROLE, MANAGER_ROLE] as const) {
      const led: TerminalPayload = { ...payload, role, fleet: "chef" };
      expect(buildSpawnSpec(led, "new").claude, role).not.toHaveProperty("outputStyle");
      expect(buildSpawnSpec(led, "new").launch, role).not.toHaveProperty("outputStyle");
      expect(launchSettingsOf(led), role).not.toHaveProperty("outputStyle");
    }
    // Another CLI has no such setting, and an agent switched to one leaves the style behind.
    expect(buildSpawnSpec({ ...payload, agent: "codex", sessionId: undefined }, "new").launch).not.toHaveProperty("outputStyle");
    expect(launchSettingsOf({ ...payload, agent: "codex" })).not.toHaveProperty("outputStyle");
    expect(switchedAgent(payload, "codex")).toHaveProperty("outputStyle", undefined);
  });

  it("passes Ollama options", () => {
    const payload = newTerminalPayload({ ...base, agent: "ollama", ollama: { model: "llama3", mode: "code" } });
    expect(buildSpawnSpec(payload, "new").ollama).toEqual({ model: "llama3", mode: "code" });
  });

  it("sends nothing agent-specific for a shell", () => {
    const spec = buildSpawnSpec(newTerminalPayload(base), "new");
    expect(spec.claude).toBeUndefined();
    expect(spec.ollama).toBeUndefined();
  });
});

describe("the launch block of every CLI", () => {
  const SESSION = "9f3c1c1e-0c43-4a53-8f04-0d5d5d1ac001";
  const THREAD = "01a1c9a1-5e88-7920-b099-408693fc32af";
  const of = (agent: TerminalPayload["agent"], extra: Partial<TerminalPayload> = {}): TerminalPayload => ({ ...newTerminalPayload({ ...base, agent, title: "Agent" }), ...extra });

  it("starts Gemini and Grok Build on an id dummyPlane gives them, as Claude, and Codex without one", () => {
    for (const agent of ["claude", "gemini", "grok"] as const) {
      const payload = newTerminalPayload({ ...base, agent, title: "Agent" });
      expect(payload.sessionId, agent).toMatch(/^[0-9a-f-]{36}$/);
      expect(buildSpawnSpec(payload, "new").launch?.sessionId, agent).toBe(payload.sessionId);
      expect(buildSpawnSpec(payload, "resume").launch?.sessionId, agent).toBe(payload.sessionId);
      expect(canResume(payload), agent).toBe(true);
      expect(relaunchMode(payload), agent).toBe("resume");
    }
    const codex = newTerminalPayload({ ...base, agent: "codex", title: "Agent" });
    expect(codex.sessionId).toBeUndefined();
    expect(buildSpawnSpec(codex, "new").launch).not.toHaveProperty("sessionId");
    // A CLI that cannot resume has no conversation to take up, whatever the node holds.
    expect(canResume({ ...of("aider"), sessionId: SESSION })).toBe(false);
    expect(canResume({ ...of("shell"), sessionId: SESSION })).toBe(false);
  });

  it("takes up no conversation of a chat run by the engine: its thread is the engine's, whatever else the node holds", () => {
    const chat = of("claude", { sessionId: SESSION, engine: { threadId: "t1", model: "m1" } });
    expect(canResume(chat)).toBe(false);
    expect(relaunchMode(chat)).toBe("new");
    expect(canResume({ ...chat, engine: undefined })).toBe(true);
  });

  it("says a launch was an agent's (spawn_agent, a team, a Fleet or a Manager), never a person's", () => {
    expect(buildSpawnSpec(of("gemini"), "new").launch).not.toHaveProperty("byAgent");
    expect(buildSpawnSpec(of("gemini", { spawnedBy: "batman" }), "new").launch).toHaveProperty("byAgent", true);
    expect(buildSpawnSpec(of("codex", { role: STORED_FLEET_ROLE }), "new").launch).toHaveProperty("byAgent", true);
  });

  it("gives a Gemini or Grok terminal that has none (a node from before) an id at its launch, in its block", () => {
    for (const agent of ["gemini", "grok"] as const) {
      const none = { ...of(agent), sessionId: undefined };
      expect(buildSpawnSpec(none, "new").launch?.sessionId, agent).toMatch(/^[0-9a-f-]{36}$/);
    }
  });

  it("is there for every CLI with an agent in it, and for no Shell, Custom command or Ollama", () => {
    for (const agent of ["claude", "codex", "gemini", "qwen", "cursor", "opencode", "aider"] as const) {
      expect(buildSpawnSpec(of(agent), "new").launch, agent).toMatchObject({ mode: "new", role: "agent", title: "Agent" });
    }
    for (const agent of ["shell", "custom"] as const) expect(buildSpawnSpec(of(agent), "new"), agent).not.toHaveProperty("launch");
    const ollama = newTerminalPayload({ ...base, agent: "ollama", ollama: { model: "llama3", mode: "chat" } });
    expect(buildSpawnSpec(ollama, "new")).not.toHaveProperty("launch");
  });

  it("holds what the older Claude block holds, the profile's folder as configHome", () => {
    const payload = { ...of("claude", { sessionId: SESSION }), model: "claude-opus-5-5", effort: "high" as const, permission: "edits" as const, linear: true as const, remoteControl: true };
    const { launch, claude } = buildSpawnSpec(payload, "resume");
    const older = { ...claude };
    delete older.configDir;
    expect(launch).toEqual(older);
    expect(launch).toMatchObject({ mode: "resume", sessionId: SESSION, model: "claude-opus-5-5", effort: "high", permission: "edits", linear: true, remoteControl: "Agent" });
  });

  it("gives a Claude terminal without a conversation one id, the same in both shapes", () => {
    const spec = buildSpawnSpec(of("claude", { sessionId: undefined }), "new");
    expect(spec.launch?.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(spec.claude?.sessionId).toBe(spec.launch?.sessionId);
  });

  it("gives Codex the thread it saved to resume, and none for a new conversation", () => {
    const saved = of("codex", { sessionId: THREAD });
    expect(buildSpawnSpec(saved, "resume").launch?.sessionId).toBe(THREAD);
    expect(buildSpawnSpec(saved, "new").launch).not.toHaveProperty("sessionId");
    expect(buildSpawnSpec(of("codex"), "resume").launch).not.toHaveProperty("sessionId");
  });

  it("tells the Decider's launch apart, new or resumed, so that it always asks, and no other agent's", () => {
    for (const mode of ["new", "resume"] as const) {
      const spec = buildSpawnSpec(of("claude", { sessionId: SESSION, permission: "ask", decider: true }), mode);
      expect(spec.launch, mode).toMatchObject({ permission: "ask", decider: true });
      expect(spec.claude, mode).toMatchObject({ permission: "ask", decider: true });
    }
    const other = buildSpawnSpec(of("claude", { sessionId: SESSION, permission: "ask" }), "new");
    expect(other.launch).not.toHaveProperty("decider");
    expect(other.claude).not.toHaveProperty("decider");
  });

  it("resumes the conversation of every CLI that resumes with the settings changed since it started, as an automatic restart asks", () => {
    for (const agent of ["claude", "codex", "gemini", "grok"] as const) {
      const sessionId = agent === "codex" ? THREAD : SESSION;
      const model = agent === "claude" ? "claude-opus-5-5" : "gpt-5.6-luna";
      const payload = of(agent, { sessionId, model, permission: "edits", effort: "high" });
      const spec = buildSpawnSpec(payload, "resume");
      expect(spec.launch, agent).toMatchObject({ mode: "resume", sessionId, model, permission: "edits" });
      // The level where the CLI's cell takes it (Gemini's is its settings' only).
      if (agent === "gemini") expect(spec.launch, agent).not.toHaveProperty("effort");
      else expect(spec.launch, agent).toMatchObject({ effort: "high" });
      // The older blocks, which Claude and Codex still carry beside the launch one.
      if (agent === "claude") expect(spec.claude, agent).toMatchObject({ mode: "resume", sessionId, model, permission: "edits", effort: "high" });
      if (agent === "codex") expect(spec.codex, agent).toMatchObject({ sessionId, model, permission: "edits" });
      expect(canResume(payload), agent).toBe(true);
      expect(relaunchMode(payload), agent).toBe("resume");
    }
  });

  it("carries a mission's permission and a model that is its own for the CLIs that are not Claude", () => {
    for (const agent of ["codex", "gemini", "qwen", "cursor", "opencode", "aider"] as const) {
      const launch = buildSpawnSpec(of(agent, { permission: "work", model: "gpt-5.6-luna" }), "new").launch;
      expect(launch, agent).toMatchObject({ permission: "work", model: "gpt-5.6-luna" });
      // Claude's model names mean nothing to them.
      expect(buildSpawnSpec(of(agent, { model: "claude-opus-5-5" }), "new").launch, agent).not.toHaveProperty("model");
    }
  });

  it("sends the effort chosen to every CLI whose effort cell is built, and to no other", () => {
    // Codex reads it as `-c model_reasoning_effort=`; Gemini's is its settings' only, and the rest have none built yet.
    for (const agent of ["claude", "codex", "grok"] as const) expect(buildSpawnSpec(of(agent, { effort: "high" }), "new").launch, agent).toMatchObject({ effort: "high" });
    for (const agent of ["gemini", "qwen", "cursor", "opencode", "aider"] as const) expect(buildSpawnSpec(of(agent, { effort: "max" }), "new").launch, agent).not.toHaveProperty("effort");
    expect(buildSpawnSpec(of("codex"), "new").launch).not.toHaveProperty("effort");
  });

  it("never sends Codex the ultra effort where its own sub-agents are off: a Fleet's and a Manager's, and any session's while sub-agents open as terminals", () => {
    for (const role of ["orchestrator", "manager"] as const) {
      expect(buildSpawnSpec(of("codex", { cwd: "C:\\fleet", role, effort: "ultra" }), "new").launch, role).not.toHaveProperty("effort");
      expect(buildSpawnSpec(of("codex", { cwd: "C:\\fleet", role, effort: "high" }), "new").launch, role).toMatchObject({ effort: "high" });
    }
    const agent = of("codex", { cwd: "C:\\fleet", effort: "ultra" });
    expect(buildSpawnSpec(agent, "new").launch).toMatchObject({ effort: "ultra" });
    subagentSettingsStore.setState({ terminals: true });
    expect(buildSpawnSpec(agent, "new").launch).not.toHaveProperty("effort");
    expect(buildSpawnSpec({ ...agent, effort: "xhigh" }, "new").launch).toMatchObject({ effort: "xhigh" });
  });

  it("sends Codex only the effort its Effort row would show: none when its models could not be read, or its model takes no such level", () => {
    const at = (cwd: string, extra: Partial<TerminalPayload>) => of("codex", { cwd, effort: "max", ...extra });
    const models = (efforts: string[]) => [{ id: "gpt-6", label: "GPT-6", efforts, defaultEffort: null }];
    // Never read this run: the choice made while the row showed.
    expect(buildSpawnSpec(at("C:\\unread", {}), "new").launch).toMatchObject({ effort: "max" });
    // The list could not be read, or came back empty: the row is gone, and the level stored stays stored, unsent.
    noteModels("codex", "C:\\refused", { state: "error", message: "no codex" });
    noteModels("codex", "C:\\empty", { state: "none" });
    for (const cwd of ["C:\\refused", "C:\\empty"]) expect(buildSpawnSpec(at(cwd, {}), "new").launch, cwd).not.toHaveProperty("effort");
    expect(launchSettingsOf(at("C:\\refused", {})).effort).toBe("");
    // Read: the levels of the model chosen, "ultra" among them where the model takes it.
    noteModels("codex", "C:\\read", { state: "ready", models: [...models(["low", "medium", "max", "ultra"])] });
    expect(buildSpawnSpec(at("C:\\read", { model: "gpt-6" }), "new").launch).toMatchObject({ effort: "max" });
    expect(buildSpawnSpec(at("C:\\read", { model: "gpt-6", effort: "ultra" }), "new").launch).toMatchObject({ effort: "ultra" });
    expect(buildSpawnSpec(at("C:\\read", { model: "gpt-6", effort: "xhigh" }), "new").launch).not.toHaveProperty("effort");
    // Claude's levels are fixed: its row never depends on a list.
    expect(buildSpawnSpec(of("claude", { cwd: "C:\\refused", effort: "max" }), "new").launch).toMatchObject({ effort: "max" });
  });

  it("carries a Fleet's role for any CLI, so the one that cannot carry it can say so", () => {
    for (const agent of ["codex", "gemini", "aider"] as const) {
      const fleet = { ...fleetSession("Fleet", { cwd: "C:/p", shell: "default" }, agent), linear: true as const };
      expect(buildSpawnSpec(fleet, "new").launch, agent).toMatchObject({ role: STORED_FLEET_ROLE, linear: true });
    }
  });

  it("passes a sub-agent's pick to the two CLIs that apply one, and to no other", () => {
    const extras = { skills: ["deploy"] };
    for (const agent of ["claude", "codex"] as const) expect(buildSpawnSpec(of(agent, { extras }), "new").launch?.extras, agent).toEqual(extras);
    for (const agent of ["gemini", "qwen", "cursor", "opencode", "aider"] as const) expect(buildSpawnSpec(of(agent, { extras }), "new").launch, agent).not.toHaveProperty("extras");
  });

  it("keeps what is Claude's own to Claude: its preset, extensions and account", () => {
    const payload = of("claude", { extensions: { mcpOff: ["github"] }, accountId: "nobody" });
    expect(buildSpawnSpec(payload, "new").launch?.extensions).toEqual({ mcpOff: ["github"] });
    for (const agent of ["codex", "gemini"] as const) {
      const launch = buildSpawnSpec(of(agent, { extensions: { mcpOff: ["github"] }, remoteControl: true }), "new").launch;
      expect(launch, agent).not.toHaveProperty("extensions");
      expect(launch, agent).not.toHaveProperty("remoteControl");
      expect(launch, agent).not.toHaveProperty("configHome");
    }
  });

  it("is amended with what a launch gains after it is built, in both shapes", () => {
    const claude = buildSpawnSpec(of("claude", { sessionId: SESSION }), "new");
    amendLaunch(claude, { presetsHint: true });
    amendLaunch(claude, { fleetType: "## Type" });
    amendLaunch(claude, { addDirs: ["C:/scratch"] });
    for (const block of [claude.launch, claude.claude]) expect(block).toMatchObject({ presetsHint: true, fleetType: "## Type", addDirs: ["C:/scratch"] });
    // No folder granted: nothing is set.
    const bare = buildSpawnSpec(of("claude", { sessionId: SESSION }), "new");
    amendLaunch(bare, { addDirs: [] });
    expect(bare.launch).not.toHaveProperty("addDirs");
    expect(bare.claude).not.toHaveProperty("addDirs");
    // Codex takes a fleet type and the folders (`--add-dir`), not the presets' hint; a CLI without a Fleet takes none.
    const codex = buildSpawnSpec(of("codex"), "new");
    amendLaunch(codex, { presetsHint: true, fleetType: "## Type", addDirs: ["C:/scratch"] });
    expect(codex.launch).toMatchObject({ fleetType: "## Type", addDirs: ["C:/scratch"] });
    expect(codex.launch).not.toHaveProperty("presetsHint");
    // Rust reads both from the launch block: the older block of Codex's holds neither folder nor hint.
    expect(codex.codex).not.toHaveProperty("addDirs");
    expect(codex.codex).toMatchObject({ fleetType: "## Type" });
    const qwen = buildSpawnSpec(of("qwen"), "new");
    amendLaunch(qwen, { presetsHint: true, fleetType: "## Type", addDirs: ["C:/scratch"] });
    expect(qwen.launch).toEqual({ mode: "new", title: "Agent", role: "agent" });
    // Gemini takes the folders, in its own flag.
    const gemini = buildSpawnSpec(of("gemini"), "new");
    amendLaunch(gemini, { presetsHint: true, fleetType: "## Type", addDirs: ["C:/scratch"] });
    // It is started on an id dummyPlane gives it (the payload held none: one is made).
    expect(gemini.launch).toEqual({ mode: "new", title: "Agent", role: "agent", sessionId: expect.stringMatching(/^[0-9a-f-]{36}$/), addDirs: ["C:/scratch"] });
  });
});

describe("buildSpawnSpec of a terminal with an agent preset", () => {
  const preset: AgentPreset = {
    id: "p-1",
    name: "Frontend",
    agent: "claude",
    model: "claude-opus-5-5",
    effort: "high",
    permission: "edits",
    skills: ["pdf"],
    plugins: ["docs@market"],
    mcpServers: ["github"],
    subagents: ["reviewer"],
    carriedMcpServers: [{ name: "browser", command: "npx", args: ["-y", "browser-mcp"], env: { HOME: "{tmp}" } }],
    instructions: "Be brief.",
  };
  const claude = { ...newTerminalPayload({ ...base, agent: "claude", title: "Agent" }, "Batman"), presetId: preset.id };

  it("gives the launch the preset's sets, servers and instructions, its id with them, and its model, effort and permission", () => {
    const spec = buildSpawnSpec(claude, "new", preset);
    expect(spec.claude?.preset).toEqual(presetLaunchOf(preset));
    expect(spec.claude?.preset).toEqual({
      id: "p-1",
      skills: ["pdf"],
      plugins: ["docs@market"],
      mcpServers: ["github"],
      subagents: ["reviewer"],
      carriedMcpServers: preset.carriedMcpServers,
      instructions: "Be brief.",
    });
    expect(spec.claude).toMatchObject({ model: "claude-opus-5-5", effort: "high", permission: "edits" });
    // Its name and agent are no launch's.
    expect(spec.claude?.preset).not.toHaveProperty("name");
    expect(spec.claude?.preset).not.toHaveProperty("model");
  });

  it("starts the same on every mode", () => {
    for (const mode of ["new", "resume", "continue"] as const) expect(buildSpawnSpec(claude, mode, preset).claude).toMatchObject({ mode, model: "claude-opus-5-5", preset: { id: "p-1" } });
  });

  it("lets the terminal's own model, effort and permission win over the preset's", () => {
    const own = { ...claude, model: "claude-haiku-5-5", effort: "low" as const, permission: "work" as const };
    expect(buildSpawnSpec(own, "new", preset).claude).toMatchObject({ model: "claude-haiku-5-5", effort: "low", permission: "work", preset: { id: "p-1" } });
  });

  it("takes the preset's for what the terminal has none of, one by one", () => {
    expect(buildSpawnSpec({ ...claude, model: "claude-haiku-5-5" }, "new", preset).claude).toMatchObject({ model: "claude-haiku-5-5", effort: "high", permission: "edits" });
    expect(buildSpawnSpec({ ...claude, effort: "max" }, "new", preset).claude).toMatchObject({ model: "claude-opus-5-5", effort: "max", permission: "edits" });
    expect(buildSpawnSpec({ ...claude, permission: "ask" }, "new", preset).claude).toMatchObject({ model: "claude-opus-5-5", effort: "high", permission: "ask" });
  });

  it("leaves no --model, effort nor permission for a preset with none: the terminal launches as it would without one", () => {
    const bare = { ...preset, model: null, effort: null, permission: null };
    const spec = buildSpawnSpec(claude, "new", bare);
    expect(spec.claude).not.toHaveProperty("model");
    expect(spec.claude).not.toHaveProperty("effort");
    expect(spec.claude).not.toHaveProperty("permission");
    expect(spec.claude?.preset).toEqual(presetLaunchOf(bare));
    // The terminal's own model is still its own.
    expect(buildSpawnSpec({ ...claude, model: "claude-haiku-5-5" }, "new", bare).claude?.model).toBe("claude-haiku-5-5");
  });

  it("takes nothing of a preset the terminal does not name, nor when none is given", () => {
    expect(buildSpawnSpec(claude, "new").claude).toEqual({ mode: "new", sessionId: claude.sessionId, title: "Agent", role: "agent" });
    expect(buildSpawnSpec({ ...claude, presetId: undefined }, "new", preset).claude).toEqual({ mode: "new", sessionId: claude.sessionId, title: "Agent", role: "agent" });
    expect(buildSpawnSpec({ ...claude, presetId: "p-2" }, "new", preset).claude).not.toHaveProperty("preset");
    expect(buildSpawnSpec({ ...claude, presetId: "p-2" }, "new", preset).claude).not.toHaveProperty("model");
  });

  it("is a launch as before for a terminal with no preset: nothing of the preset's fields in its spec", () => {
    const plain = newTerminalPayload({ ...base, agent: "claude", title: "Agent" });
    expect(buildSpawnSpec(plain, "new").claude).toEqual({ mode: "new", sessionId: plain.sessionId, title: "Agent", role: "agent" });
    expect(launchSettingsOf(plain)).not.toHaveProperty("preset");
  });

  it("gives a fleet's session and a Manager no preset, whatever its presetId says, nor the preset's model", () => {
    const fleet = { ...fleetSession("Chef", { cwd: "C:/code", shell: "pwsh" }), presetId: preset.id };
    const manager: TerminalPayload = { ...claude, role: MANAGER_ROLE, fleet: "chef" };
    for (const payload of [fleet, manager]) {
      const spec = buildSpawnSpec(payload, "new", preset);
      expect(spec.claude, payload.role).not.toHaveProperty("preset");
      expect(spec.claude, payload.role).not.toHaveProperty("model");
      expect(spec.claude, payload.role).not.toHaveProperty("effort");
      expect(spec.claude, payload.role).not.toHaveProperty("permission");
      expect(spec.claude?.role).toBe(payload.role);
      expect(launchSettingsOf(payload)).not.toHaveProperty("preset");
    }
    // Its own model is still its own.
    expect(buildSpawnSpec({ ...manager, model: "claude-haiku-5-5", permission: "work" }, "new", preset).claude).toMatchObject({ model: "claude-haiku-5-5", permission: "work" });
  });

  it("gives a Codex terminal nothing of a Claude preset", () => {
    const codex: TerminalPayload = { ...claude, agent: "codex", sessionId: undefined };
    const spec = buildSpawnSpec(codex, "new", preset);
    expect(spec.claude).toBeUndefined();
    expect(spec.codex).toEqual({ role: "agent" });
  });

  it("keeps its other Claude options beside the preset's", () => {
    const spec = buildSpawnSpec({ ...claude, remoteControl: true, linear: true }, "resume", preset);
    expect(spec.claude).toMatchObject({ mode: "resume", remoteControl: "Batman", linear: true, preset: { id: "p-1" } });
  });

  it("changes nothing of a Claude terminal's launch for the presets of the other CLIs", () => {
    const own = buildSpawnSpec(claude, "new", preset);
    expect(buildSpawnSpec(claude, "new", { ...preset, agent: "codex" }).claude).not.toHaveProperty("preset");
    expect(own.claude).toMatchObject({ preset: { id: "p-1" }, model: "claude-opus-5-5" });
  });
});

describe("buildSpawnSpec of a terminal with a preset of its own CLI that is not Claude", () => {
  const preset = (agent: AgentPreset["agent"], patch: Partial<AgentPreset> = {}): AgentPreset => ({
    id: "p-9",
    name: "Reviewer",
    agent,
    model: "gpt-6-sol",
    effort: "high",
    permission: "edits",
    skills: ["pdf"],
    plugins: ["docs@market"],
    mcpServers: ["github"],
    subagents: ["reviewer"],
    carriedMcpServers: [],
    instructions: "Be brief.",
    ...patch,
  });
  const terminalOf = (agent: AgentPreset["agent"], extra: Partial<TerminalPayload> = {}): TerminalPayload => ({
    ...newTerminalPayload({ ...base, agent, title: "Agent" }, "Batman"),
    presetId: "p-9",
    ...extra,
  });

  it("gives Codex the preset's model, effort and permission, its lists as a pick, and its instructions to the profile", () => {
    const { launch } = buildSpawnSpec(terminalOf("codex"), "new", preset("codex"));
    expect(launch).toMatchObject({ model: "gpt-6-sol", effort: "high", permission: "edits", extras: { skills: ["pdf"], plugins: ["docs@market"], mcpServers: ["github"] } });
    expect(launch?.preset).toEqual(presetLaunchOf(preset("codex")));
    // Nothing of Claude's own: no subagents are Codex's, and its legacy block holds none of it.
    expect(buildSpawnSpec(terminalOf("codex"), "new", preset("codex")).codex).not.toHaveProperty("preset");
  });

  it("lets the terminal's own model, effort, permission and picked kinds win, one by one", () => {
    const own = terminalOf("codex", { model: "gpt-6-luna", effort: "low", permission: "work", extras: { skills: ["deploy"] } });
    const { launch } = buildSpawnSpec(own, "new", preset("codex"));
    expect(launch).toMatchObject({ model: "gpt-6-luna", effort: "low", permission: "work", extras: { skills: ["deploy"], plugins: ["docs@market"], mcpServers: ["github"] } });
    expect(buildSpawnSpec(terminalOf("codex", { effort: "xhigh" }), "new", preset("codex")).launch).toMatchObject({ model: "gpt-6-sol", effort: "xhigh" });
  });

  it("keeps Ultra off a preset's Codex while its own sub-agents are off, as the terminal's own", () => {
    subagentSettingsStore.setState({ terminals: true });
    expect(buildSpawnSpec(terminalOf("codex"), "new", preset("codex", { effort: "ultra" })).launch).not.toHaveProperty("effort");
    subagentSettingsStore.setState({ terminals: false });
    expect(buildSpawnSpec(terminalOf("codex"), "new", preset("codex", { effort: "ultra" })).launch).toMatchObject({ effort: "ultra" });
  });

  it("gives Gemini its model, permission and instructions, and no effort nor lists: it takes none", () => {
    const { launch } = buildSpawnSpec(terminalOf("gemini"), "new", preset("gemini", { model: "gemini-3-flash" }));
    expect(launch).toMatchObject({ model: "gemini-3-flash", permission: "edits" });
    expect(launch).not.toHaveProperty("effort");
    expect(launch).not.toHaveProperty("extras");
    expect(launch?.preset?.instructions).toBe("Be brief.");
  });

  it("gives Grok Build its model, effort and permission, and no instructions yet", () => {
    const { launch } = buildSpawnSpec(terminalOf("grok"), "new", preset("grok", { model: "grok-4" }));
    expect(launch).toMatchObject({ model: "grok-4", effort: "high", permission: "edits" });
    expect(launch).not.toHaveProperty("preset");
    expect(launch).not.toHaveProperty("extras");
  });

  it("ignores a preset of another CLI, a Fleet's and a Manager's, whatever the terminal names", () => {
    expect(buildSpawnSpec(terminalOf("codex"), "new", preset("gemini")).launch).not.toHaveProperty("model");
    for (const role of [STORED_FLEET_ROLE, MANAGER_ROLE] as const) {
      const spec = buildSpawnSpec(terminalOf("codex", { role }), "new", preset("codex"));
      expect(spec.launch, role).not.toHaveProperty("model");
      expect(spec.launch, role).not.toHaveProperty("preset");
      expect(spec.launch, role).not.toHaveProperty("extras");
    }
  });

  it("leaves a terminal's preset behind when the person switches its CLI: it is the old CLI's", () => {
    expect(switchedAgent(terminalOf("claude"), "codex")).toHaveProperty("presetId", undefined);
    // The same CLI again keeps it.
    expect(switchedAgent(terminalOf("codex"), "codex")).not.toHaveProperty("presetId");
  });
});

describe("a new conversation (final review H1)", () => {
  it("gets its own id and drops the steps of the previous one", () => {
    const patch = newConversation("claude");
    expect(patch.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect("steps" in patch && patch.steps === undefined).toBe(true);
    // Its last report was of the previous conversation: the card and the status no longer say Done.
    expect("lastReport" in patch && patch.lastReport === undefined).toBe(true);
  });

  it("drops the steps when the terminal switches agent, a conversation id given to Claude if it has none", () => {
    const base = { title: "", name: "Batman", agent: "codex" as const, cwd: "C:/code", shell: "default" as const, command: "", steps: [{ title: "Plan", state: "fait" as const }] };
    expect(switchedAgent(base, "shell")).toEqual({ agent: "shell", steps: undefined });
    expect(switchedAgent(base, "shell")).toHaveProperty("lastReport", undefined);
    const claude = switchedAgent(base, "claude");
    expect(claude).toMatchObject({ agent: "claude", steps: undefined });
    expect(claude.sessionId).toMatch(/^[0-9a-f-]{36}$/);
    // The old CLI's conversation is not the new one's: Claude is given an id of its own, never the thread Codex saved.
    expect(switchedAgent({ ...base, sessionId: "s1" }, "claude").sessionId).toMatch(/^[0-9a-f-]{36}$/);
    // A CLI that names its own conversation has none to begin with; the same agent keeps the one it has.
    expect(switchedAgent({ ...base, agent: "claude" as const, sessionId: "s1" }, "codex")).toHaveProperty("sessionId", undefined);
    expect(switchedAgent({ ...base, agent: "claude" as const, sessionId: "s1" }, "claude")).not.toHaveProperty("sessionId");
    // Gemini and Grok Build are started on an id too.
    expect(switchedAgent(base, "gemini").sessionId).toMatch(/^[0-9a-f-]{36}$/);
    expect(switchedAgent(base, "grok").sessionId).toMatch(/^[0-9a-f-]{36}$/);
  });
});

describe("fleetSession", () => {
  it("is Claude in the project folder, launched with the fleet's role", () => {
    const session = fleetSession("Chef", { cwd: "C:/code", shell: "pwsh" });
    expect(session).toMatchObject({ title: "Chef", name: "Chef", agent: "claude", cwd: "C:/code", shell: "pwsh", role: "orchestrator" });
    expect(buildSpawnSpec(session, "new").claude).toEqual({ mode: "new", sessionId: session.sessionId, title: "Chef", role: "orchestrator" });
    expect(buildSpawnSpec({ ...session, role: undefined }, "new").claude?.role).toBe("agent");
  });
});

describe("WSL", () => {
  const shells = ["powershell", "cmd", "gitbash", "wsl"] as const;

  it("opens a Shell or runs a Custom command, never an agent", () => {
    expect(shellsFor("shell", shells)).toEqual(["powershell", "cmd", "gitbash", "wsl"]);
    expect(shellsFor("custom", shells)).toEqual(["powershell", "cmd", "gitbash", "wsl"]);
    for (const agent of ["claude", "codex", "aider", "ollama"] as const) expect(shellsFor(agent, shells), agent).toEqual(["powershell", "cmd", "gitbash"]);
  });

  it("is kept when a Shell terminal is read back", () => {
    const shell = { title: "Shell · api", name: "", cwd: "D:/api", agent: "shell", command: "", shell: "wsl" } as const;
    expect(readTerminalPayload(shell)?.shell).toBe("wsl");
  });
});

describe("the launch settings a launch reads (the edit panel's restart offer)", () => {
  const of = (agent: TerminalPayload["agent"], extra: Partial<TerminalPayload> = {}): TerminalPayload => ({ ...newTerminalPayload({ ...base, agent, title: "Agent" }), ...extra });
  const chosen = { model: "gpt-5.5", effort: "high" as const, permission: "edits" as const, accountId: "work" };

  it("counts each CLI's own settings, the ones its cells say it takes", () => {
    expect(launchSettingsOf(of("claude", chosen))).toMatchObject({ model: "gpt-5.5", effort: "high", permission: "edits", accountId: "work" });
    // The account is Claude's profile; the others have no such folder.
    expect(launchSettingsOf(of("codex", chosen))).toMatchObject({ model: "gpt-5.5", effort: "high", permission: "edits", accountId: "" });
    // Gemini's effort is its settings' only; Grok Build has all three.
    expect(launchSettingsOf(of("gemini", chosen))).toMatchObject({ model: "gpt-5.5", effort: "", permission: "edits", accountId: "" });
    expect(launchSettingsOf(of("grok", chosen))).toMatchObject({ model: "gpt-5.5", effort: "high", permission: "edits", accountId: "" });
    for (const agent of ["shell", "custom", "ollama", "aider", "opencode"] as const) expect(launchSettingsOf(of(agent, chosen)), agent).toMatchObject({ model: "", effort: "", permission: "", accountId: "" });
  });

  it("differs when a setting its CLI takes changes, so a running terminal offers the restart, and not otherwise", () => {
    const a = of("codex", { model: "gpt-5.5" });
    expect(launchSettingsOf(a)).not.toEqual(launchSettingsOf({ ...a, model: "gpt-6" }));
    expect(launchSettingsOf(a)).not.toEqual(launchSettingsOf({ ...a, effort: "low" }));
    expect(launchSettingsOf(a)).not.toEqual(launchSettingsOf({ ...a, permission: "work" }));
    const g = of("gemini", { model: "flash" });
    expect(launchSettingsOf(g)).not.toEqual(launchSettingsOf({ ...g, permission: "edits" }));
    // Gemini reads no effort: a stored one is not a launch change.
    expect(launchSettingsOf(g)).toEqual(launchSettingsOf({ ...g, effort: "low" }));
  });

  it("names the settings a CLI takes from the table, none for Ollama (its model is its own picker's) or a bare terminal", () => {
    expect(["model", "effort", "permission"].filter((setting) => takesSetting("codex", setting as "model"))).toEqual(["model", "effort", "permission"]);
    expect(["model", "effort", "permission"].filter((setting) => takesSetting("gemini", setting as "model"))).toEqual(["model", "permission"]);
    expect(["model", "effort", "permission"].filter((setting) => takesSetting("grok", setting as "model"))).toEqual(["model", "effort", "permission"]);
    for (const agent of ["ollama", "shell", "custom"] as const) expect(takesSetting(agent, "model"), agent).toBe(false);
  });
});

describe("a chat in terminal view's launch", () => {
  const inTerminal = (mode: "asks" | "edits" | "auto" | "plan"): TerminalPayload => ({
    title: "Claude · api",
    name: "Batman",
    agent: "claude",
    cwd: "C:/api",
    shell: "default",
    command: "",
    sessionId: "s1",
    permission: mode === "edits" || mode === "auto" ? "edits" : "ask",
    underChat: true,
    chatAside: { threadId: "t1", model: "m", mode, sessionId: "s1" },
  });

  it("resumes its session under a chat, in the chat's own mode, never full access", () => {
    for (const [mode, flag] of [["asks", "ask"], ["edits", "edits"], ["auto", "auto"], ["plan", "plan"]] as const) {
      const spec = buildSpawnSpec(inTerminal(mode), "resume");
      expect(spec.launch).toMatchObject({ mode: "resume", sessionId: "s1", underChat: true, permission: flag });
      expect(spec.claude).toMatchObject({ mode: "resume", sessionId: "s1", permission: flag });
      expect(JSON.stringify(spec)).not.toContain('"work"');
    }
  });

  it("notes the mode it started in, so a mode it did not start in offers a restart", () => {
    expect(launchSettingsOf(inTerminal("auto")).permission).toBe("auto");
    expect(launchSettingsOf(inTerminal("plan")).permission).toBe("plan");
  });
});
