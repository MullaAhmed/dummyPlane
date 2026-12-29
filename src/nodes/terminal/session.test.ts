// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { accountsStore, openAccounts } from "@/accounts/store";
import { agentPresetsStore } from "@/agentPresets/store";
import { MANAGER_ROLE } from "@/ipc/pty";
import { nodesMessages } from "@/nodes/messages";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore, sessionOf, updateSession } from "@/store/nodes";
import { isAlive, isRestarting, statusOf, terminalStatusStore } from "@/store/terminalStatus";
import { workspacesStore } from "@/store/workspaces";
import { folderChange } from "./folder";
import { relaunchMode } from "./launch";
import { acceptsInput, attachSession, reattachSession, relaunchSession, restoreSession, startSession, type TermSink } from "./session";
import { agentStartedInShell } from "./shellAgent";
import { beginBoot, endBoot } from "./boot";

const payload: TerminalPayload = { title: "A", name: "", cwd: "C:/code", agent: "shell", command: "", shell: "default" };

/** Records writes; runs write callbacks only when `drain` is called, like xterm's async parser. */
function fakeTerm() {
  const written: string[] = [];
  const callbacks: (() => void)[] = [];
  const term: TermSink & { written: string[]; drain: () => void } = {
    cols: 100,
    rows: 30,
    written,
    write(data, callback) {
      written.push(typeof data === "string" ? data : new TextDecoder().decode(data));
      if (callback) callbacks.push(callback);
    },
    drain: () => callbacks.splice(0).forEach((cb) => cb()),
  };
  return term;
}

let calls: { cmd: string; args: Record<string, unknown> }[];
beforeEach(() => {
  calls = [];
  terminalStatusStore.setState({ statuses: {}, restarts: {} });
});
afterEach(() => clearMocks());

it("marks a terminal restarting from relaunchSession's call until its new process is spawned, its old one's exit included (review 12 Nov)", async () => {
  const seen = { kill: [] as boolean[], gap: [] as boolean[], spawn: [] as boolean[] };
  terminalStatusStore.getState().set("r", { state: "running" });
  mockIPC((cmd) => {
    // Its exit, as boot's pty-exit handler records it.
    if (cmd === "pty_kill") {
      seen.kill.push(isRestarting("r"));
      terminalStatusStore.getState().set("r", { state: "exited", code: null });
    }
    if (cmd === "pty_spawn") seen.spawn.push(isRestarting("r"));
    return 1;
  });
  const restarted = relaunchSession("r", fakeTerm(), payload, "new", () => void seen.gap.push(isRestarting("r")));
  // The caller's next line already sees it: a menu's restart and a mission's relaunch alike.
  expect(isRestarting("r")).toBe(true);
  await restarted;
  expect(seen).toEqual({ kill: [true], gap: [true], spawn: [true] });
  expect(isRestarting("r")).toBe(false);
});

it("starts a second restart once the first is done, never alongside it, each with its own settings (review 12 Nov)", async () => {
  const seen: string[] = [];
  let first = () => {};
  terminalStatusStore.getState().set("s", { state: "running" });
  mockIPC((cmd, args) => {
    const { spec } = args as { spec?: { cwd: string } };
    if (cmd === "pty_kill") {
      seen.push("kill");
      terminalStatusStore.getState().set("s", { state: "exited", code: null });
    }
    if (cmd !== "pty_spawn") return 1;
    seen.push(`spawn ${spec?.cwd}`);
    // The first one's spawn takes its time: the second one asked meanwhile waits for it.
    return seen.filter((s) => s.startsWith("spawn")).length === 1 ? new Promise((resolve) => (first = () => resolve(1))) : 1;
  });
  const a = relaunchSession("s", fakeTerm(), payload, "new");
  const b = relaunchSession("s", fakeTerm(), { ...payload, cwd: "C:/moved" }, "new");
  await vi.waitFor(() => expect(seen).toEqual(["kill", "spawn C:/code"]));
  first();
  await Promise.all([a, b]);
  // The second killed the first one's new process, then started its own, in the folder it was asked for.
  expect(seen).toEqual(["kill", "spawn C:/code", "kill", "spawn C:/moved"]);
  expect(statusOf("s").state).toBe("running");
  expect(isRestarting("s")).toBe(false);
});

it("does not hold a restart up behind one that failed", async () => {
  let spawns = 0;
  mockIPC((cmd) => {
    if (cmd !== "pty_spawn") return 1;
    spawns += 1;
    if (spawns === 1) throw new Error("no shell");
    return 1;
  });
  const a = relaunchSession("x", fakeTerm(), payload, "new");
  const b = relaunchSession("x", fakeTerm(), payload, "new");
  await Promise.all([a, b]);
  expect(spawns).toBe(2);
  expect(statusOf("x").state).toBe("running");
  expect(isRestarting("x")).toBe(false);
});

it("forgets the restart of a terminal removed meanwhile: restored with Ctrl+Z, it starts again without waiting for the lost one", async () => {
  mockIPC(() => 1);
  // Its xterm gone, the lost restart never gets its fresh screen.
  void relaunchSession("lost", fakeTerm(), payload, "new", () => new Promise(() => {}));
  expect(isRestarting("lost")).toBe(true);
  terminalStatusStore.getState().remove("lost");
  expect(isRestarting("lost")).toBe(false);
  await relaunchSession("lost", fakeTerm(), payload, "new");
  expect(statusOf("lost").state).toBe("running");
  expect(isRestarting("lost")).toBe(false);
});

it("starts nothing for a terminal closed mid-restart, nor for one closed while its restart waited its turn: the closing stands (review 13 Nov)", async () => {
  let spawns = 0;
  mockIPC((cmd, args) => {
    // A kill answered by its exit, as boot's pty-exit handler records it.
    if (cmd === "pty_kill") terminalStatusStore.getState().set((args as { nodeId: string }).nodeId, { state: "exited", code: null });
    if (cmd === "pty_spawn") spawns += 1;
    return 1;
  });
  const alive: boolean[] = [];
  // Closed (confirmed) between its old process's exit and its new one's start.
  await relaunchSession("c", fakeTerm(), payload, "new", () => {
    alive.push(isAlive("c"));
    terminalStatusStore.getState().remove("c");
  });
  // A second restart asked while the first is in its gap, then the terminal closed, then the gap over.
  let gapOver = () => {};
  const first = relaunchSession("d", fakeTerm(), payload, "new", () => new Promise<void>((resolve) => (gapOver = resolve)));
  const second = relaunchSession("d", fakeTerm(), payload, "new");
  terminalStatusStore.getState().remove("d");
  gapOver();
  await Promise.all([first, second]);
  expect(alive).toEqual([true]);
  expect(spawns).toBe(0);
  expect(terminalStatusStore.getState().statuses).toEqual({});
  expect([isAlive("c"), isAlive("d")]).toEqual([false, false]);
  // Closed within the restart itself (the same tick): a restart of its next life, restored by Ctrl+Z, waits for nothing.
  void relaunchSession("e", fakeTerm(), payload, "new", () => {
    terminalStatusStore.getState().remove("e");
    return new Promise<void>(() => {});
  });
  await relaunchSession("e", fakeTerm(), payload, "new");
  expect(spawns).toBe(1);
  expect(statusOf("e").state).toBe("running");
});

it("ends the restart of a terminal whose new process could not spawn, and counts two restarts at once", async () => {
  mockIPC((cmd) => {
    if (cmd === "pty_spawn") throw new Error("no shell");
    return 1;
  });
  await relaunchSession("f", fakeTerm(), payload, "new");
  expect(statusOf("f").state).toBe("error");
  expect(isRestarting("f")).toBe(false);
  const { restart } = terminalStatusStore.getState();
  restart("two", 1);
  restart("two", 1);
  restart("two", -1);
  expect(isRestarting("two")).toBe(true);
  restart("two", -1);
  expect(isRestarting("two")).toBe(false);
  expect(terminalStatusStore.getState().restarts).toEqual({});
});

it("marks the terminal running before spawning, so ConPTY's cursor query can be answered", async () => {
  let statusDuringSpawn = "";
  mockIPC((cmd, args) => {
    calls.push({ cmd, args: args as Record<string, unknown> });
    if (cmd === "pty_spawn") statusDuringSpawn = statusOf("t").state;
    return 1234;
  });
  await startSession("t", fakeTerm(), payload, "new");
  expect(statusDuringSpawn).toBe("running");
  expect(calls[0].args).toMatchObject({ nodeId: "t", cols: 100, rows: 30, spec: { agent: "shell" } });
});

it("stops the process of a terminal closed while it was being spawned: none runs on unseen for a node gone from the canvas", async () => {
  const seen: string[] = [];
  let spawned = () => {};
  mockIPC((cmd) => {
    seen.push(cmd);
    // Its spawn takes its time (hooks, launch files, ConPTY): the close's kill comes meanwhile, and finds no process yet.
    if (cmd === "pty_spawn") return new Promise((resolve) => (spawned = () => resolve(7)));
    return null;
  });
  const started = startSession("gone", fakeTerm(), payload, "new");
  await vi.waitFor(() => expect(seen).toEqual(["pty_spawn"]));
  // Closed (`disposeTerminal`): its status goes, its kill reaches no process.
  terminalStatusStore.getState().remove("gone");
  spawned();
  await started;
  expect(seen).toEqual(["pty_spawn", "pty_kill"]);
});

it("gives a process the grid its terminal was resized to while it was being spawned", async () => {
  const term = fakeTerm();
  const resizes: unknown[] = [];
  mockIPC((cmd, args) => {
    // Laid out meanwhile (shown, expanded, its foot appeared): that resize found no process to resize.
    if (cmd === "pty_spawn") Object.assign(term, { cols: 132, rows: 41 });
    if (cmd === "pty_resize") resizes.push(args);
    return 7;
  });
  await startSession("grid", term, payload, "new");
  expect(resizes).toEqual([{ nodeId: "grid", cols: 132, rows: 41 }]);
  expect(statusOf("grid").state).toBe("running");
});

it("gives a Claude terminal without a conversation id one, and keeps it in its node", async () => {
  const claude: TerminalPayload = { ...payload, agent: "claude" };
  mockIPC((cmd, args) => {
    calls.push({ cmd, args: args as Record<string, unknown> });
    return 1;
  });
  await nodesStore.getState().create("c", { workspaceId: "w", kind: "terminal", payload: claude });
  await startSession("c", fakeTerm(), claude, "resume");
  const spec = calls.find((c) => c.cmd === "pty_spawn")!.args.spec as { claude: { sessionId: string; mode: string } };
  expect(spec.claude.sessionId).toMatch(/^[0-9a-f-]{36}$/);
  expect(spec.claude.mode).toBe("resume");
  expect(nodesStore.getState().nodes.c.payload).toMatchObject({ sessionId: spec.claude.sessionId });
});

/** What a Claude terminal of workspace w1 (project p1) launches with, its repo holding `presets`. */
async function claudeSpecWith(presets: { id: string; name: string; agent?: string }[]) {
  workspacesStore.setState({ projectId: "p1", workspaces: [{ id: "w1", projectId: "p1", name: "A", position: 0, pantheon: null, kind: "canvas", folder: null }] });
  agentPresetsStore.setState({ byProject: { p1: { presets: presets as never, defaultId: null, subagentDefaultId: null } }, status: { p1: "ready" } });
  const claude: TerminalPayload = { ...payload, agent: "claude", sessionId: "s1" };
  mockIPC((cmd, args) => {
    calls.push({ cmd, args: args as Record<string, unknown> });
    return 1;
  });
  await nodesStore.getState().create("c", { workspaceId: "w1", kind: "terminal", payload: claude });
  await startSession("c", fakeTerm(), claude, "new");
  return calls.find((c) => c.cmd === "pty_spawn")!.args.spec as { claude: { presetsHint?: boolean } };
}

it("tells the launch of a Claude terminal that its repo has presets, so its prompt names the shortcut", async () => {
  expect((await claudeSpecWith([{ id: "p", name: "Frontend", agent: "claude" }])).claude.presetsHint).toBe(true);
});

it("tells it nothing of a repo whose presets are another CLI's: spawn_agent hands Claude's alone to a sub-agent", async () => {
  expect((await claudeSpecWith([{ id: "p", name: "Reviewer", agent: "codex" }])).claude.presetsHint).toBeUndefined();
});

it("tells it nothing in a repo with no presets: its prompt is as it was", async () => {
  expect((await claudeSpecWith([])).claude.presetsHint).toBeUndefined();
});

it("reads nothing of a repo whose presets are not loaded: no hint, no read of the settings", async () => {
  workspacesStore.setState({ projectId: "p1", workspaces: [{ id: "w1", projectId: "p1", name: "A", position: 0, pantheon: null, kind: "canvas", folder: null }] });
  agentPresetsStore.setState({ byProject: {}, status: {} });
  const claude: TerminalPayload = { ...payload, agent: "claude", sessionId: "s1" };
  mockIPC((cmd, args) => {
    calls.push({ cmd, args: args as Record<string, unknown> });
    return 1;
  });
  await nodesStore.getState().create("c", { workspaceId: "w1", kind: "terminal", payload: claude });
  await startSession("c", fakeTerm(), claude, "new");
  expect((calls.find((c) => c.cmd === "pty_spawn")!.args.spec as { claude: { presetsHint?: boolean } }).claude.presetsHint).toBeUndefined();
  expect(calls.some((c) => c.cmd === "get_setting")).toBe(false);
});

it("shows a failed launch in the terminal and as an error status", async () => {
  mockIPC(() => {
    throw { kind: "notFound", message: "folder not found: C:/gone" };
  });
  const term = fakeTerm();
  await startSession("t", term, payload, "new");
  expect(statusOf("t")).toEqual({ state: "error", message: "folder not found: C:/gone", kind: "notFound" });
  expect(term.written.join("")).toContain("folder not found");
});

it("keeps the kind of a refused fleet, which its node shows instead of a red line", async () => {
  const message = "dummyPlane tools unavailable: the local dummyPlane server did not start.";
  mockIPC(() => {
    throw { kind: "toolsUnavailable", message };
  });
  const term = fakeTerm();
  await startSession("t", term, payload, "new");
  expect(statusOf("t")).toEqual({ state: "error", message, kind: "toolsUnavailable" });
  expect(term.written.join("")).not.toContain("dummyPlane tools");
});

it("tells a sub-agent refused for want of its spawner's pick from a fleet without its tools, by the pick its launch carried", async () => {
  // The backend refuses both as toolsUnavailable; only a sub-agent's launch carries a pick.
  const message = "the skills, MCP servers and plugins its spawner picked could not be set: codex not found in the PATH.";
  mockIPC(() => {
    throw { kind: "toolsUnavailable", message };
  });
  const picked: TerminalPayload = { ...payload, agent: "codex", extras: { skills: [] } };
  await startSession("t", fakeTerm(), picked, "new");
  expect(statusOf("t")).toEqual({ state: "error", message, kind: "pickRefused" });
});

it("ignores input until the replay sent on re-attach has been written", async () => {
  mockIPC((cmd, args) => {
    if (cmd !== "pty_attach") return;
    const channel = (args as { onData: { onmessage: (m: ArrayBuffer) => void } }).onData;
    channel.onmessage(new TextEncoder().encode("old output\x1b[6n").buffer as ArrayBuffer);
    return true;
  });
  const term = fakeTerm();
  const state = { replaying: false };
  await attachSession("t", term, state);
  expect(statusOf("t").state).toBe("running");
  expect(acceptsInput("t", state)).toBe(false);
  term.drain();
  expect(acceptsInput("t", state)).toBe(true);
});

it("falls back to a stopped terminal when there is nothing to re-attach to", async () => {
  mockIPC(() => false);
  const state = { replaying: false };
  expect(await attachSession("t", fakeTerm(), state)).toBe(false);
  expect(statusOf("t").state).toBe("stopped");
  expect(state.replaying).toBe(false);
});

it("restores a stopped terminal with its saved output and no input", async () => {
  mockIPC(() => new TextEncoder().encode("saved screen").buffer);
  const term = fakeTerm();
  await restoreSession("t", term);
  expect(term.written).toEqual(["saved screen"]);
  expect(acceptsInput("t", { replaying: false })).toBe(false);
});

it("keeps the exit of a process that ended before its terminal was first shown, its code with it: no stop to resume", async () => {
  mockIPC(() => new TextEncoder().encode("last screen").buffer);
  // Its pty-exit came while its workspace was not on screen (boot's handler).
  terminalStatusStore.getState().set("x", { state: "exited", code: 3 });
  const term = fakeTerm();
  await restoreSession("x", term);
  expect(term.written).toEqual(["last screen"]);
  expect(statusOf("x")).toEqual({ state: "exited", code: 3 });
});

it("relaunch waits for the old process to exit before spawning", async () => {
  terminalStatusStore.getState().set("t", { state: "running" });
  mockIPC((cmd) => {
    calls.push({ cmd, args: {} });
    if (cmd === "pty_kill") setTimeout(() => terminalStatusStore.getState().set("t", { state: "exited", code: 1 }), 5);
    return null;
  });
  await relaunchSession("t", fakeTerm(), payload, "resume");
  expect(calls.map((c) => c.cmd)).toEqual(["pty_kill", "pty_spawn"]);
  expect(statusOf("t").state).toBe("running");
});

it("takes input while its process runs and no old screen is replayed; a booting one's keys wait elsewhere (./boot.ts)", () => {
  terminalStatusStore.getState().set("t", { state: "running" });
  expect(acceptsInput("t", { replaying: true })).toBe(false);
  expect(acceptsInput("t", { replaying: false })).toBe(true);
  terminalStatusStore.getState().set("t", { state: "exited", code: 1 });
  expect(acceptsInput("t", { replaying: false })).toBe(false);
});

it("starts a booting terminal as booting, and one that does not boot as running only", async () => {
  mockIPC(() => null);
  const token = beginBoot("t");
  await startSession("t", fakeTerm(), payload, "new");
  expect(statusOf("t")).toEqual({ state: "running", booting: true });
  await endBoot("t", token, "gone");
  expect(statusOf("t")).toEqual({ state: "running" });
  await startSession("t", fakeTerm(), payload, "new");
  expect(statusOf("t")).toEqual({ state: "running" });
});

it("marks the screen after the old process exited, before the new one starts (final review H2)", async () => {
  terminalStatusStore.getState().set("t", { state: "running" });
  const order: string[] = [];
  mockIPC((cmd) => {
    order.push(cmd);
    if (cmd === "pty_kill") setTimeout(() => terminalStatusStore.getState().set("t", { state: "exited", code: 1 }), 5);
    return null;
  });
  await relaunchSession("t", fakeTerm(), payload, "new", () => {
    order.push(`marked while ${statusOf("t").state}`);
  });
  expect(order).toEqual(["pty_kill", "marked while exited", "pty_spawn"]);
});

it("shows the saved screen when a re-attach finds nothing, and holds input until it is written", async () => {
  mockIPC((cmd) => (cmd === "pty_attach" ? false : new TextEncoder().encode("saved screen").buffer));
  const term = fakeTerm();
  const state = { replaying: false };
  await reattachSession("t", term, state);
  expect(term.written).toEqual(["saved screen"]);
  expect(statusOf("t").state).toBe("stopped");
  expect(state.replaying).toBe(true);
  term.drain();
  expect(state.replaying).toBe(false);
});

it("starts no terminal of a profile it could not read: never on another account (review)", async () => {
  mockIPC((cmd, args) => {
    calls.push({ cmd, args: args as Record<string, unknown> });
    if (cmd === "accounts_list") throw { kind: "db", message: "database is locked" };
    return 1234;
  });
  accountsStore.setState({ profiles: [], active: null, loaded: false });
  openAccounts();
  await new Promise((resolve) => setTimeout(resolve, 0));
  const bound: TerminalPayload = { ...payload, agent: "claude", sessionId: "s1", accountId: "work" };
  await startSession("bound", fakeTerm(), bound, "resume");
  expect(calls.filter((c) => c.cmd === "pty_spawn")).toEqual([]);
  expect(statusOf("bound").state).toBe("error");
});

it("restarts a running Claude terminal moved to another folder in that folder, on a conversation of its own", async () => {
  const claude: TerminalPayload = { ...payload, agent: "claude", cwd: "C:/code/api", sessionId: "0b9c4b5e-6f1a-4c39-9d2e-8f6c2d1a7e10" };
  mockIPC((cmd, args) => {
    calls.push({ cmd, args: args as Record<string, unknown> });
    if (cmd === "pty_kill") setTimeout(() => terminalStatusStore.getState().set("m", { state: "exited", code: 1 }), 5);
    return 1;
  });
  await nodesStore.getState().create("m", { workspaceId: "w", kind: "terminal", payload: claude });
  calls.length = 0;
  terminalStatusStore.getState().set("m", { state: "running" });
  // What the edit panel does on "Change folder", then on "Restart now" (`resumeTerminal` reads the stored session).
  updateSession("m", folderChange(claude, "C:\code\web")!);
  const stored = sessionOf(nodesStore.getState().nodes.m)!;
  await relaunchSession("m", fakeTerm(), stored, relaunchMode(stored));
  const spec = calls.find((c) => c.cmd === "pty_spawn")!.args.spec as { cwd: string; claude: { sessionId: string; mode: string } };
  expect(spec.cwd).toBe("C:\code\web");
  expect(spec.claude.sessionId).not.toBe(claude.sessionId);
  expect(spec.claude.mode).toBe("resume");
});

it("restarts a terminal that became Claude's in its shell as Claude, on the conversation it ran, and no shell stands in front of it any more", async () => {
  const ran = "0b9c4b5e-6f1a-4c39-9d2e-8f6c2d1a7e10";
  mockIPC((cmd, args) => {
    calls.push({ cmd, args: args as Record<string, unknown> });
    if (cmd === "pty_kill") setTimeout(() => terminalStatusStore.getState().set("h", { state: "exited", code: 1 }), 5);
    return 1;
  });
  await nodesStore.getState().create("h", { workspaceId: "w", kind: "terminal", payload: { ...payload, cwd: "C:/code/api", title: "Shell · api", name: "Batman" } });
  terminalStatusStore.getState().set("h", { state: "running" });
  // The user typed `claude` in it: dummyPlane saw the process (`agent-process`), nothing restarted.
  expect(agentStartedInShell("h", { nodeId: "h", agent: "claude", pid: 42, sessionId: ran })).toBe(true);
  expect(calls.filter((c) => c.cmd.startsWith("pty_"))).toEqual([]);
  expect(sessionOf(nodesStore.getState().nodes.h)?.fromShell).toBe(true);
  // "Relaunch" starts Claude with dummyPlane's own launch, resuming the conversation.
  const stored = sessionOf(nodesStore.getState().nodes.h)!;
  await relaunchSession("h", fakeTerm(), stored, relaunchMode(stored));
  const spec = calls.find((c) => c.cmd === "pty_spawn")!.args.spec as { agent: string; cwd: string; claude: { sessionId: string; mode: string } };
  expect(spec).toMatchObject({ agent: "claude", cwd: "C:/code/api", claude: { sessionId: ran, mode: "resume" } });
  expect(sessionOf(nodesStore.getState().nodes.h)).toMatchObject({ agent: "claude", name: "Batman", sessionId: ran });
  expect(sessionOf(nodesStore.getState().nodes.h)?.fromShell).toBeUndefined();
});

it("turns a shell that reattaches with an agent running in it into that agent's terminal", async () => {
  mockIPC((cmd) => {
    if (cmd === "pty_attach") return true;
    if (cmd === "agent_process_snapshot") return [{ nodeId: "a", agent: "codex", pid: 7 }];
    return undefined;
  });
  await nodesStore.getState().create("a", { workspaceId: "w", kind: "terminal", payload: { ...payload } });
  await attachSession("a", fakeTerm(), { replaying: false });
  await vi.waitFor(() => expect(sessionOf(nodesStore.getState().nodes.a)).toMatchObject({ agent: "codex", fromShell: true }));
});

describe("a Claude terminal with an agent preset", () => {
  const SAVED = { id: "a1", name: "Frontend", agent: "claude", model: "claude-opus-5-6", effort: "high", skills: ["pdf"], mcpServers: ["github"], instructions: "Be brief." };
  const claudeWithPreset = (presetId = "a1"): TerminalPayload => ({ ...payload, agent: "claude", sessionId: "0b9c4b5e-6f1a-4c39-9d2e-8f6c2d1a7e10", presetId });
  let answers: { saved: unknown; missing: unknown; readFails: boolean; missingFails: boolean };

  beforeEach(() => {
    answers = { saved: { presets: [SAVED], defaultId: null, subagentDefaultId: null }, missing: [], readFails: false, missingFails: false };
    agentPresetsStore.setState({ byProject: {}, status: {}, deleted: {}, version: 0 });
    accountsStore.setState({ profiles: [], active: null, loaded: true, unread: false });
    mockIPC((cmd, args) => {
      calls.push({ cmd, args: args as Record<string, unknown> });
      // Its workspace is not on screen: its project is the database's.
      if (cmd === "projects_of_nodes") return { pc: "p1" };
      if (cmd === "set_setting") return null;
      if (cmd === "get_setting") {
        if (answers.readFails) throw { kind: "db", message: "database is locked" };
        return (args as { key: string }).key === "agentPresets.p1" ? answers.saved : null;
      }
      if (cmd === "agent_preset_missing") {
        if (answers.missingFails) throw { kind: "io", message: "no folder" };
        return answers.missing;
      }
      return 1;
    });
  });

  const spawned = () => calls.find((c) => c.cmd === "pty_spawn")!.args.spec as { cwd: string; claude: Record<string, unknown> };
  const start = async (terminal: TerminalPayload, mode: "new" | "resume" = "new") => {
    await nodesStore.getState().create("pc", { workspaceId: "wx", kind: "terminal", payload: terminal });
    await startSession("pc", fakeTerm(), terminal, mode);
  };

  it("sends its project's preset to the spawn, its model under the terminal's own, and keeps the launch's key with the node", async () => {
    await start(claudeWithPreset());
    expect(spawned().claude).toMatchObject({
      model: "claude-opus-5-6",
      effort: "high",
      preset: { id: "a1", skills: ["pdf"], plugins: [], mcpServers: ["github"], subagents: [], carriedMcpServers: [], instructions: "Be brief." },
    });
    // The key of the preset as read, not the `<id>:?` noted before its project was read: an edit must offer a restart.
    expect(sessionOf(nodesStore.getState().nodes.pc)?.launched?.preset).toMatch(/^a1:[0-9a-f]{8}$/);
    expect(statusOf("pc").state).toBe("running");
  });

  it("keeps what the launch goes without with the node: the answer of agent_preset_missing, asked for its folder and its preset", async () => {
    answers.missing = [{ kind: "skill", name: "pdf", reason: "notInstalled" }, { kind: "mcpServer", name: "github", reason: "notApproved" }, { nope: true }];
    await start(claudeWithPreset());
    await vi.waitFor(() =>
      expect(sessionOf(nodesStore.getState().nodes.pc)?.presetMissing).toEqual([
        { kind: "skill", name: "pdf", reason: "notInstalled" },
        { kind: "mcpServer", name: "github", reason: "notApproved" },
      ]),
    );
    const asked = calls.find((c) => c.cmd === "agent_preset_missing")!.args;
    expect(asked).toMatchObject({ cwd: "C:/code", configDir: null, preset: spawned().claude.preset });
  });

  it("forgets what an earlier launch went without once this one goes without nothing", async () => {
    await start({ ...claudeWithPreset(), presetMissing: [{ kind: "plugin", name: "docs@market", reason: "notInstalled" }] });
    await vi.waitFor(() => expect(sessionOf(nodesStore.getState().nodes.pc)?.presetMissing).toBeUndefined());
  });

  it("launches without its preset, and says it was deleted, for one its project no longer has", async () => {
    await start(claudeWithPreset("gone"));
    expect(spawned().claude).not.toHaveProperty("preset");
    expect(spawned().claude).not.toHaveProperty("model");
    expect(sessionOf(nodesStore.getState().nodes.pc)?.presetMissing).toEqual([{ kind: "preset", name: "gone", reason: "presetDeleted" }]);
    // Nothing asked of the backend: there is no preset to reckon.
    expect(calls.some((c) => c.cmd === "agent_preset_missing")).toBe(false);
    expect(statusOf("pc").state).toBe("running");
  });

  it("does not start when its presets could not be read: never with everything instead of its preset", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    answers.readFails = true;
    await start(claudeWithPreset());
    expect(calls.some((c) => c.cmd === "pty_spawn")).toBe(false);
    expect(statusOf("pc")).toEqual({ state: "error", message: nodesMessages.presetsNotRead });
    warn.mockRestore();
  });

  it("launches on when what it goes without cannot be read", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    answers.missingFails = true;
    await start(claudeWithPreset());
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
    expect(spawned().claude).toHaveProperty("preset");
    expect(statusOf("pc").state).toBe("running");
    warn.mockRestore();
  });

  it("gives a Manager or a fleet's session no preset, whatever its presetId says, and reads no presets for it", async () => {
    for (const role of [MANAGER_ROLE, "orchestrator"] as const) {
      calls.length = 0;
      await start({ ...claudeWithPreset(), role, fleet: role === MANAGER_ROLE ? "chef" : undefined });
      expect(spawned().claude, role).not.toHaveProperty("preset");
      expect(spawned().claude, role).not.toHaveProperty("model");
      expect(calls.some((c) => c.cmd === "get_setting" || c.cmd === "agent_preset_missing"), role).toBe(false);
      expect(sessionOf(nodesStore.getState().nodes.pc)?.presetMissing, role).toBeUndefined();
    }
  });

  it("starts a terminal without a preset as before: no preset key in its launch settings, nothing asked of the presets", async () => {
    await start({ ...claudeWithPreset(), presetId: undefined });
    expect(spawned().claude).not.toHaveProperty("preset");
    expect(sessionOf(nodesStore.getState().nodes.pc)?.launched).not.toHaveProperty("preset");
    expect(calls.some((c) => c.cmd === "get_setting" || c.cmd === "agent_preset_missing")).toBe(false);
  });

  it("reads the preset as it stands at each launch: an edit between two restarts reaches the second", async () => {
    await start(claudeWithPreset());
    expect(spawned().claude).toMatchObject({ model: "claude-opus-5-6" });
    const before = sessionOf(nodesStore.getState().nodes.pc)?.launched?.preset;
    await agentPresetsStore.getState().update("p1", "a1", { model: "claude-haiku-5-5" });
    calls.length = 0;
    await startSession("pc", fakeTerm(), claudeWithPreset(), "resume");
    expect(spawned().claude).toMatchObject({ mode: "resume", model: "claude-haiku-5-5" });
    expect(sessionOf(nodesStore.getState().nodes.pc)?.launched?.preset).not.toBe(before);
  });
});
