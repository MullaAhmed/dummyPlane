// @vitest-environment happy-dom
/** "Continue as chat": an old Claude terminal goes on as a chat, in place, or stays as it was. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import type { TerminalPayload } from "@/nodes/types";

const connection = { call: vi.fn(), stream: vi.fn() };
const THREAD = "import:claudeAgent:s-bruce";

vi.mock("./sessions", () => ({
  NotImported: class NotImported extends Error {
    constructor() {
      super("The engine did not find this conversation's saved file");
    }
  },
  connected: vi.fn(() => Promise.resolve(connection)),
  setThreadRuntime: vi.fn((c: typeof connection, threadId: string, runtimeMode: string) => c.call("orchestration.dispatchCommand", { type: "thread.runtime-mode.set", threadId, runtimeMode })),
  importSession: vi.fn(() => Promise.resolve({ threadId: THREAD, archived: false, projectId: "p1", others: ["import:claudeAgent:side"] })),
  gateThread: vi.fn(() => Promise.resolve("dp-kit")),
  holdBack: vi.fn(() => Promise.resolve()),
  forget: vi.fn(() => Promise.resolve()),
  unarchive: vi.fn(() => Promise.resolve()),
  isImportOf: (threadId: string, sessionId: string) => threadId.startsWith("import:") && threadId.endsWith(`:${sessionId}`),
}));
vi.mock("./conversations", () => ({
  threadsOf: vi.fn(() => Promise.resolve({ rows: {}, folderOf: () => undefined })),
  chatOfSession: vi.fn(() => Promise.resolve(undefined)),
  terminalOfSession: vi.fn(() => undefined),
  closedTerminalOf: vi.fn(() => null),
  beganWith: vi.fn(() => Promise.resolve("what was first said")),
}));
vi.mock("./openThread", () => ({ closedCardOf: vi.fn(() => null) }));
vi.mock("@excalidraw/excalidraw", () => ({ newElementWith: (e: { version: number }, fields: object) => ({ ...e, ...fields, version: e.version + 1 }) }));
vi.mock("@/ipc/claudeSessions", () => ({
  claudeSessionLive: vi.fn(() => Promise.resolve(false)),
  claudeTerminalSession: vi.fn(() => Promise.resolve(null)),
  claudeSessionInfo: vi.fn(() => Promise.resolve(null)),
  claudeSessionTurns: vi.fn(() => Promise.resolve({ turns: 2, from: "2026-12-22T14:02:00.000Z", to: "2026-12-22T14:30:00.000Z", text: "> fix it\ndone" })),
}));
vi.mock("@/nodes/terminal/registry", () => ({ releaseTerminal: vi.fn(), resumeTerminal: vi.fn(), stopTerminal: vi.fn() }));
vi.mock("./chatSession", () => ({ openChat: vi.fn() }));
vi.mock("./together/choices", async (actual) => ({ ...(await actual<typeof import("./together/choices")>()), chatChoices: vi.fn(() => Promise.resolve({ extras: { skills: ["review"] } })) }));
vi.mock("@/agents/spawn", () => ({
  effectivePermission: vi.fn(async (_id: string, payload: TerminalPayload) => payload.permission ?? (payload.presetId === "asks-first" ? "ask" : undefined)),
  underMission: vi.fn(() => false),
}));
vi.mock("@/agentPresets/launch", () => ({ launchPresetOf: vi.fn(() => Promise.resolve({ preset: { model: "claude-haiku-5-5" } })) }));
vi.mock("@/accounts/store", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/accounts/store")>()), loadAccounts: vi.fn(() => Promise.resolve()) }));

import { accountsStore } from "@/accounts/store";
import { underMission } from "@/agents/spawn";
import { isLaunching } from "@/agents/spawnFamily";
import { claudeSessionInfo, claudeSessionLive, claudeSessionTurns, claudeTerminalSession } from "@/ipc/claudeSessions";
import { isCarrying } from "@/nodes/terminal/carrying";
import { releaseTerminal, resumeTerminal, stopTerminal } from "@/nodes/terminal/registry";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore, terminalOf } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { openChat } from "./chatSession";
import { continueAsChat, convertible, whyNotConvertible } from "./continueAsChat";
import { chatOfSession, terminalOfSession, threadsOf } from "./conversations";
import { engineMessages } from "./messages";
import { connected, forget, gateThread, holdBack, importSession, unarchive } from "./sessions";
import { markSwitching, switchingOf } from "./viewSwitch";

const why = engineMessages.carry.why;
const bruce = (extra: Partial<TerminalPayload> = {}): TerminalPayload => ({ title: "Bruce", name: "Bruce", agent: "claude", cwd: "C:/code/example-project", shell: "pwsh", command: "", sessionId: "s-bruce", ...extra });
const payload = () => terminalOf(nodesStore.getState().nodes.bruce)!;

async function addBruce(extra: Partial<TerminalPayload> = {}, running = true) {
  await nodesStore.getState().create("bruce", { workspaceId: "w1", kind: "terminal", payload: bruce(extra) });
  if (running) terminalStatusStore.getState().set("bruce", { state: "running" });
}

beforeEach(() => {
  mockIPC(() => undefined);
  vi.clearAllMocks();
  accountsStore.setState({ active: null });
  nodesStore.getState().forgetWorkspace("w1");
  nodesStore.setState({ nodes: {} });
  terminalStatusStore.getState().remove("bruce");
  agentActivityStore.setState({ activities: {} });
  // Its process ends as it is stopped.
  vi.mocked(stopTerminal).mockImplementation((id) => terminalStatusStore.getState().set(id, { state: "exited", code: 0 }));
});

describe("Continue as chat", () => {
  it("stops the terminal, imports its session, gates the thread, then turns the same node into its chat", async () => {
    await addBruce({ permission: "edits", model: "claude-opus-5-6", effort: "high", remoteControl: false });
    vi.mocked(importSession).mockImplementationOnce(async () => {
      // Nothing may start it again meanwhile, nor hand it a line.
      expect(isCarrying("bruce")).toBe(true);
      expect(isLaunching("bruce")).toBe(true);
      return { threadId: THREAD, archived: false, projectId: "p1", others: ["import:claudeAgent:side"] };
    });
    expect(await continueAsChat("bruce")).toEqual({ ok: true });
    expect(stopTerminal).toHaveBeenCalledWith("bruce");
    expect(importSession).toHaveBeenCalledWith(connection, "s-bruce", "C:/code/example-project", expect.any(Function));
    expect(gateThread).toHaveBeenCalledWith(connection, THREAD, {
      kitNode: "bruce",
      // Its terminal ran under a permission: no push, as there.
      shape: { noPush: true },
      cwd: "C:/code/example-project",
      mode: "edits",
      model: "claude-opus-5-6",
      effort: "high",
      choices: { extras: { skills: ["review"] } },
      title: "Bruce",
    });
    expect(releaseTerminal).toHaveBeenCalledWith("bruce");
    expect(payload()).toMatchObject({ name: "Bruce", engine: { threadId: THREAD, model: "claude-opus-5-6", mode: "edits", effort: "high", instance: "dp-kit", launched: true } });
    for (const key of ["sessionId", "permission", "model", "effort", "remoteControl"]) expect(payload()[key as keyof TerminalPayload]).toBeUndefined();
    expect(openChat).toHaveBeenCalledWith("bruce", payload());
    // What the import brought besides is held back; the chat's own thread never.
    expect(holdBack).toHaveBeenCalledWith(connection, ["import:claudeAgent:side"]);
    expect(resumeTerminal).not.toHaveBeenCalled();
    expect(unarchive).not.toHaveBeenCalled();
    expect(forget).not.toHaveBeenCalled();
    expect(isCarrying("bruce")).toBe(false);
    expect(isLaunching("bruce")).toBe(false);
  });

  it("takes its preset's permission and model when it holds none of its own, and auto with none at all", async () => {
    await addBruce({ presetId: "asks-first" });
    await continueAsChat("bruce");
    expect(gateThread).toHaveBeenCalledWith(connection, THREAD, expect.objectContaining({ mode: "asks", model: "claude-haiku-5-5" }));
    nodesStore.getState().forgetWorkspace("w1");
    nodesStore.setState({ nodes: {} });
    await addBruce({ permission: "work" });
    await continueAsChat("bruce");
    expect(vi.mocked(gateThread).mock.lastCall![2]).toMatchObject({ mode: "auto" });
  });

  it("carries a terminal that does not run without starting or stopping anything, and a Manager of the person's switch gets an agent's kit, which may spawn", async () => {
    await addBruce({ coordinator: true }, false);
    expect(await continueAsChat("bruce")).toEqual({ ok: true });
    expect(stopTerminal).not.toHaveBeenCalled();
    expect(vi.mocked(gateThread).mock.lastCall![2]).toMatchObject({ shape: {} });
  });

  it("takes a thread held back earlier out of the archive once it is gated", async () => {
    await addBruce();
    vi.mocked(importSession).mockResolvedValueOnce({ threadId: THREAD, archived: true, projectId: "p1", others: [] });
    await continueAsChat("bruce");
    expect(unarchive).toHaveBeenCalledWith(connection, THREAD);
    expect(vi.mocked(unarchive).mock.invocationCallOrder[0]).toBeGreaterThan(vi.mocked(gateThread).mock.invocationCallOrder[0]);
  });

  it("gives the terminal back as it was, resumed, when the gate fails, and holds back the thread with the rest", async () => {
    await addBruce({ permission: "ask" });
    vi.mocked(gateThread).mockRejectedValueOnce(new Error("No kit"));
    expect(await continueAsChat("bruce")).toEqual({ ok: false, why: "No kit" });
    expect(payload()).toMatchObject({ sessionId: "s-bruce", permission: "ask" });
    expect(payload().engine).toBeUndefined();
    expect(releaseTerminal).not.toHaveBeenCalled();
    expect(resumeTerminal).toHaveBeenCalledWith("bruce");
    expect(holdBack).toHaveBeenCalledWith(connection, ["import:claudeAgent:side", THREAD]);
    expect(isCarrying("bruce")).toBe(false);
  });

  it("deletes the thread it set up when a claude takes the session meanwhile: archived on its kit, it would open as any chat", async () => {
    await addBruce();
    vi.mocked(claudeSessionLive).mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    expect(await continueAsChat("bruce")).toEqual({ ok: false, why: why.live });
    expect(forget).toHaveBeenCalledWith(connection, [THREAD]);
    expect(holdBack).toHaveBeenCalledWith(connection, ["import:claudeAgent:side"]);
    expect(payload().engine).toBeUndefined();
    expect(resumeTerminal).toHaveBeenCalledWith("bruce");
  });

  it("says so when the import missed the session, and holds back what it brought", async () => {
    await addBruce();
    vi.mocked(importSession).mockResolvedValueOnce({ threadId: undefined, archived: false, projectId: "p1", others: ["import:claudeAgent:side"] });
    expect(await continueAsChat("bruce")).toEqual({ ok: false, why: engineMessages.carry.notImported });
    expect(holdBack).toHaveBeenCalledWith(connection, ["import:claudeAgent:side"]);
    expect(resumeTerminal).toHaveBeenCalledWith("bruce");
  });

  it("never takes a session a running Claude holds elsewhere: refused before any import", async () => {
    await addBruce({}, false);
    vi.mocked(claudeSessionLive).mockResolvedValue(true);
    try {
      expect(await continueAsChat("bruce")).toEqual({ ok: false, why: why.live });
    } finally {
      vi.mocked(claudeSessionLive).mockResolvedValue(false);
    }
    expect(importSession).not.toHaveBeenCalled();
    expect(resumeTerminal).not.toHaveBeenCalled();
  });

  it("is refused when its thread is a chat of another node already, and leaves that chat alone", async () => {
    await addBruce();
    await nodesStore.getState().create("alfred", { workspaceId: "w1", kind: "terminal", payload: { ...bruce({ sessionId: undefined }), engine: { threadId: THREAD, model: "m" } } });
    vi.mocked(importSession).mockResolvedValueOnce({ threadId: THREAD, archived: false, projectId: "p1", others: [] });
    expect(await continueAsChat("bruce")).toEqual({ ok: false, why: why.chatAlready });
    expect(holdBack).not.toHaveBeenCalled();
    expect(gateThread).not.toHaveBeenCalled();
  });

  it("puts a sleeping terminal back to sleep when it fails, and wakes nothing", async () => {
    await addBruce({ stoppedIdle: true }, false);
    vi.mocked(connected).mockRejectedValueOnce(new Error(engineMessages.carry.noEngine));
    expect(await continueAsChat("bruce")).toEqual({ ok: false, why: engineMessages.carry.noEngine });
    expect(payload().stoppedIdle).toBe(true);
    expect(resumeTerminal).not.toHaveBeenCalled();
  });
});

describe("a mission's agent going on as a chat", () => {
  it("keeps the mission's permission, so that its kit still refuses git push; the mission's end takes it back", async () => {
    await addBruce({ permission: "work" });
    vi.mocked(underMission).mockReturnValue(true);
    try {
      expect(await continueAsChat("bruce")).toEqual({ ok: true });
    } finally {
      vi.mocked(underMission).mockReturnValue(false);
    }
    expect(vi.mocked(gateThread).mock.calls[0][2]).toMatchObject({ shape: { noPush: true }, mode: "auto" });
    expect(payload()).toMatchObject({ permission: "work", engine: { threadId: THREAD, mode: "auto" } });
  });

  it("carries a Decider over in mode asks, on a Decider's kit as a new Decider chat has it", async () => {
    await addBruce({ decider: true, permission: "ask" } as Partial<TerminalPayload>);
    expect(await continueAsChat("bruce")).toEqual({ ok: true });
    expect(vi.mocked(gateThread).mock.calls[0][2]).toMatchObject({ shape: { role: "decider" }, mode: "asks" });
    expect(vi.mocked(gateThread).mock.calls[0][2].shape).not.toHaveProperty("noPush");
    expect(payload()).toMatchObject({ decider: true, engine: { threadId: THREAD, mode: "asks" } });
    expect(payload().permission).toBeUndefined();
  });

  it("keeps a Manager's role, which gives it a Manager's kit", async () => {
    await addBruce({ role: "manager", fleet: "f1" } as Partial<TerminalPayload>);
    expect(await continueAsChat("bruce")).toEqual({ ok: true });
    expect(payload()).toMatchObject({ role: "manager", fleet: "f1", engine: { threadId: THREAD } });
  });
});

describe("what cannot go on as a chat, and why", () => {
  const refusals: [string, Partial<TerminalPayload>, string][] = [
    ["another CLI", { agent: "codex" }, why.notClaude],
    ["a one-shot run", { oneShot: true }, why.notClaude],
    ["a terminal with no conversation yet", { sessionId: undefined }, why.noSession],
    ["Claude on Ollama", { ollama: { model: "qwen" } as TerminalPayload["ollama"] }, why.ollama],
    ["another account", { accountId: "work" }, why.otherAccount],
    ["a Fleet's own session", { role: "orchestrator" } as Partial<TerminalPayload>, why.mission],
    ["Remote Control on", { remoteControl: true }, why.remote],
    ["a chat", { engine: { threadId: "t", model: "m" } }, why.already],
  ];
  it.each(refusals)("refuses %s", async (_what, extra, reason) => {
    await addBruce(extra);
    expect(whyNotConvertible("bruce")).toBe(reason);
    expect(await continueAsChat("bruce")).toEqual({ ok: false, why: reason });
    expect(stopTerminal).not.toHaveBeenCalled();
    expect(importSession).not.toHaveBeenCalled();
  });

  it("refuses an agent at work, one waiting, one starting, and one gone; a member of a mission's team and its Manager go on", async () => {
    await addBruce();
    expect(convertible("bruce")).toBe(true);
    vi.mocked(underMission).mockReturnValueOnce(true);
    expect(whyNotConvertible("bruce")).toBeNull();
    nodesStore.getState().update("bruce", { role: "manager", fleet: "f1" });
    expect(whyNotConvertible("bruce")).toBeNull();
    nodesStore.getState().update("bruce", { role: undefined, fleet: undefined });
    agentActivityStore.setState({ activities: { bruce: { activity: "working" } as never } });
    expect(whyNotConvertible("bruce")).toBe(why.working);
    agentActivityStore.setState({ activities: { bruce: { activity: "waiting" } as never } });
    expect(whyNotConvertible("bruce")).toBe(why.waiting);
    agentActivityStore.setState({ activities: {} });
    terminalStatusStore.getState().set("bruce", { state: "starting" });
    expect(whyNotConvertible("bruce")).toBe(why.starting);
    // Its process runs, its prompt is not up: its chat is still drawn over it.
    terminalStatusStore.getState().set("bruce", { state: "running" });
    markSwitching("bruce", "terminal", true);
    expect(whyNotConvertible("bruce")).toBe(why.starting);
    markSwitching("bruce", undefined);
    expect(whyNotConvertible("bruce")).toBeNull();
    expect(whyNotConvertible("nobody")).toBe(why.gone);
  });

  it("refuses while the person is on another account than the default one", async () => {
    await addBruce();
    accountsStore.setState({ active: "work" });
    expect(whyNotConvertible("bruce")).toBe(why.otherAccount);
  });
});

describe("Chat view, for a chat in terminal view", () => {
  const aside = { threadId: "thread-bruce", model: "claude-opus-5-6", mode: "plan" as const, instance: "dp-kit", launched: true as const, sessionId: "s-bruce", asideAt: "2026-12-22T14:01:00.000Z" };
  const inTerminal = (extra: Partial<TerminalPayload> = {}) => ({ permission: "ask" as const, underChat: true as const, chatAside: aside, ...extra });

  it("stops its CLI, gives the thread its saved mode back, and turns the node into its chat again, with one row for its visit, no import", async () => {
    await addBruce(inTerminal({ remoteControl: true }));
    expect(whyNotConvertible("bruce")).toBeNull();
    expect(await continueAsChat("bruce")).toEqual({ ok: true });
    expect(stopTerminal).toHaveBeenCalledWith("bruce");
    expect(importSession).not.toHaveBeenCalled();
    expect(gateThread).not.toHaveBeenCalled();
    expect(claudeSessionTurns).toHaveBeenCalledWith("s-bruce", "2026-12-22T14:01:00.000Z");
    // Its saved mode, plan, asks: never what was picked in its terminal.
    expect(connection.call).toHaveBeenCalledWith("orchestration.dispatchCommand", expect.objectContaining({ type: "thread.runtime-mode.set", threadId: "thread-bruce", runtimeMode: "approval-required" }));
    expect(releaseTerminal).toHaveBeenCalledWith("bruce");
    expect(payload().engine).toEqual({
      threadId: "thread-bruce",
      model: "claude-opus-5-6",
      mode: "plan",
      instance: "dp-kit",
      launched: true,
      sessionId: "s-bruce",
      visits: [{ from: "2026-12-22T14:02:00.000Z", to: "2026-12-22T14:30:00.000Z", turns: 2, text: "> fix it\ndone" }],
    });
    for (const key of ["chatAside", "sessionId", "underChat", "permission", "remoteControl"]) expect(payload()[key as keyof TerminalPayload]).toBeUndefined();
    expect(openChat).toHaveBeenCalledWith("bruce", payload());
    expect(isCarrying("bruce")).toBe(false);
  });

  it("reads what was said in the terminal while it gives the thread its mode back, not after, and says it switches meanwhile", async () => {
    await addBruce(inTerminal());
    let read: () => void = () => undefined;
    vi.mocked(claudeSessionTurns).mockImplementationOnce(() => {
      expect(switchingOf("bruce")).toEqual({ to: "chat" });
      return new Promise((resolve) => (read = () => resolve({ turns: 1, from: "2026-12-22T14:02:00.000Z", to: "2026-12-22T14:03:00.000Z", text: "> hi" })));
    });
    const back = continueAsChat("bruce");
    await vi.waitFor(() => expect(claudeSessionTurns).toHaveBeenCalled());
    // The transcript is still being read: the thread's mode is set all the same.
    await vi.waitFor(() => expect(connection.call).toHaveBeenCalledWith("orchestration.dispatchCommand", expect.objectContaining({ type: "thread.runtime-mode.set" })));
    read();
    expect(await back).toEqual({ ok: true });
    expect(payload().engine?.visits).toEqual([{ from: "2026-12-22T14:02:00.000Z", to: "2026-12-22T14:03:00.000Z", turns: 1, text: "> hi" }]);
    expect(switchingOf("bruce")).toBeUndefined();
  });

  it("is refused while its CLI works or holds typed text, as an old terminal is, and lets Remote Control end", async () => {
    await addBruce(inTerminal({ remoteControl: true }));
    agentActivityStore.setState({ activities: { bruce: { activity: "working" } as never } });
    expect(whyNotConvertible("bruce")).toBe(why.working);
    expect(await continueAsChat("bruce")).toEqual({ ok: false, why: why.working });
    expect(stopTerminal).not.toHaveBeenCalled();
  });

  it("never two processes: a session still held after the stop leaves the terminal view as it was, resumed", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await addBruce(inTerminal());
      vi.mocked(claudeSessionLive).mockResolvedValue(true);
      const back = continueAsChat("bruce");
      await vi.advanceTimersByTimeAsync(6_000);
      expect(await back).toEqual({ ok: false, why: why.live });
    } finally {
      vi.useRealTimers();
      vi.mocked(claudeSessionLive).mockResolvedValue(false);
    }
    expect(resumeTerminal).toHaveBeenCalledWith("bruce");
    expect(payload().chatAside).toEqual(aside);
    expect(payload().engine).toBeUndefined();
    expect(openChat).not.toHaveBeenCalled();
  });

  it("an engine that cannot be reached leaves the terminal view untouched", async () => {
    vi.mocked(connected).mockRejectedValueOnce(new Error("The engine could not be reached"));
    await addBruce(inTerminal());
    expect(await continueAsChat("bruce")).toEqual({ ok: false, why: "The engine could not be reached" });
    expect(stopTerminal).not.toHaveBeenCalled();
    expect(payload().chatAside).toEqual(aside);
  });

  it("a visit with no transcript still gets its row, from when it went to when it came back", async () => {
    vi.mocked(claudeSessionTurns).mockResolvedValueOnce(null);
    await addBruce(inTerminal());
    await continueAsChat("bruce");
    expect(payload().engine?.visits).toEqual([{ from: "2026-12-22T14:01:00.000Z", to: expect.any(String), turns: 0, text: "" }]);
  });
});

describe("Chat view, after its terminal turned to another conversation", () => {
  const aside = { threadId: "thread-bruce", model: "claude-opus-5-6", mode: "asks" as const, instance: "dp-kit", launched: true as const, sessionId: "s-bruce", asideAt: "2026-12-22T14:00:00.000Z" };
  const inTerminal = (extra: Partial<TerminalPayload> = {}) => ({ permission: "ask" as const, underChat: true as const, chatAside: aside, ...extra });
  const session = (id: string) => ({ id, cwd: "C:/code/example-project", first: "another talk", modifiedMs: 1, engine: false });
  const commands = () => connection.call.mock.calls.map(([, sent]) => `${(sent as { type?: string }).type} ${(sent as { threadId?: string }).threadId}`);

  beforeEach(() => {
    vi.mocked(claudeSessionTurns).mockImplementation(async () => ({ turns: 2, from: "2026-12-22T14:02:00.000Z", to: "2026-12-22T14:30:00.000Z", text: "> fix it\ndone" }) as never);
    vi.mocked(claudeSessionInfo).mockImplementation(async (id) => session(id) as never);
    vi.mocked(importSession).mockImplementation(async (_c, id) => ({ threadId: `import:claudeAgent:${id}`, archived: false, projectId: "p1", others: [] }));
  });

  it("is on the one its CLI's record names (/resume), gated, never above its mode; the earlier one archived and led to", async () => {
    await addBruce(inTerminal());
    vi.mocked(claudeTerminalSession).mockResolvedValueOnce("s-other");
    expect(await continueAsChat("bruce")).toEqual({ ok: true });
    expect(importSession).toHaveBeenCalledWith(connection, "s-other", "C:/code/example-project", expect.any(Function));
    expect(gateThread).toHaveBeenCalledWith(connection, "import:claudeAgent:s-other", expect.objectContaining({ kitNode: "bruce", mode: "asks" }));
    expect(payload().engine).toMatchObject({ threadId: "import:claudeAgent:s-other", sessionId: "s-other", earlier: { threadId: "thread-bruce" }, instance: "dp-kit", launched: true });
    expect(payload().chatAside).toBeUndefined();
    expect(commands()).toContain("thread.archive thread-bruce");
  });

  it("once its terminal is stopped, goes by what its status line last reported, kept on the card", async () => {
    await addBruce(inTerminal({ sessionId: "s-followed" }), false);
    expect(await continueAsChat("bruce")).toEqual({ ok: true });
    expect(claudeTerminalSession).not.toHaveBeenCalled();
    expect(payload().engine).toMatchObject({ sessionId: "s-followed", earlier: { threadId: "thread-bruce" } });
  });

  it("is a new empty one after /clear, the earlier one kept", async () => {
    await addBruce(inTerminal());
    vi.mocked(claudeTerminalSession).mockResolvedValueOnce("s-cleared");
    vi.mocked(claudeSessionInfo).mockResolvedValueOnce(null);
    expect(await continueAsChat("bruce")).toEqual({ ok: true });
    expect(importSession).not.toHaveBeenCalled();
    const engine = payload().engine!;
    expect(engine.threadId).not.toBe("thread-bruce");
    expect(engine).toMatchObject({ mode: "asks", earlier: { threadId: "thread-bruce" } });
    expect(engine.launched).toBeUndefined();
    expect(commands()).toContain("thread.archive thread-bruce");
  });

  it("is that new empty one when /clear has written its transcript already, holding the command alone", async () => {
    await addBruce(inTerminal());
    vi.mocked(claudeTerminalSession).mockResolvedValueOnce("s-cleared");
    vi.mocked(claudeSessionInfo).mockResolvedValueOnce({ id: "s-cleared", cwd: "C:/code/example-project", modifiedMs: 1, engine: false } as never);
    vi.mocked(claudeSessionTurns).mockImplementation(async (id) => (id === "s-bruce" ? { turns: 2, from: null, to: null, text: "> fix it" } : { turns: 0, from: null, to: null, text: "" }) as never);
    expect(await continueAsChat("bruce")).toEqual({ ok: true });
    expect(importSession).not.toHaveBeenCalled();
    expect(payload().engine).toMatchObject({ earlier: { threadId: "thread-bruce" } });
    expect(payload().engine!.launched).toBeUndefined();
  });

  it("lets a title made of the old conversation's words give way, and keeps one the person gave", async () => {
    await addBruce(inTerminal({ title: "Fix the sign in", autoTitle: "Fix the sign in" }));
    vi.mocked(claudeTerminalSession).mockResolvedValueOnce("s-other");
    await continueAsChat("bruce");
    expect(payload()).toMatchObject({ title: "Another talk", autoTitle: "Another talk" });
    nodesStore.getState().forgetWorkspace("w1");
    nodesStore.setState({ nodes: {} });
    await addBruce(inTerminal({ title: "My own words" }));
    vi.mocked(claudeTerminalSession).mockResolvedValueOnce("s-other");
    await continueAsChat("bruce");
    expect(payload().title).toBe("My own words");
  });

  it("keeps each conversation's terminal rows: put by when it turns away, its own again when it comes back", async () => {
    await addBruce(inTerminal());
    vi.mocked(claudeTerminalSession).mockResolvedValueOnce("s-other");
    await continueAsChat("bruce");
    // What was said in the terminal before the turn is the earlier conversation's.
    expect(payload().engine!.left).toMatchObject({ "thread-bruce": [{ turns: 2 }] });
    expect(payload().engine!.visits).toBeUndefined();
    const there = payload().engine!;
    nodesStore.getState().forgetWorkspace("w1");
    nodesStore.setState({ nodes: {} });
    await addBruce(inTerminal({ chatAside: { ...there, asideAt: aside.asideAt }, sessionId: "s-bruce" }), false);
    vi.mocked(threadsOf).mockResolvedValueOnce({ rows: { "thread-bruce": { archived: true, record: {} } }, folderOf: () => "C:/code/example-project" });
    vi.mocked(chatOfSession).mockResolvedValueOnce("thread-bruce");
    vi.mocked(claudeSessionTurns).mockImplementation(async (id) => (id === "s-bruce" ? { turns: 2, from: null, to: null, text: "> fix it" } : { turns: 0, from: null, to: null, text: "" }) as never);
    await continueAsChat("bruce");
    expect(payload().engine).toMatchObject({ threadId: "thread-bruce", visits: [{ turns: 2 }] });
    expect(payload().engine!.left).toBeUndefined();
  });

  it("twice in a row leads each time to the one before", async () => {
    await addBruce(inTerminal({ chatAside: { ...aside, threadId: "import:claudeAgent:s-other", sessionId: "s-other", earlier: { threadId: "thread-bruce", at: 1 } }, sessionId: "s-third" }), false);
    await continueAsChat("bruce");
    expect(payload().engine).toMatchObject({ threadId: "import:claudeAgent:s-third", earlier: { threadId: "import:claudeAgent:s-other" } });
  });

  it("takes the thread the engine has of it, with what the terminal added as its visit", async () => {
    await addBruce(inTerminal({ sessionId: "s-old" }), false);
    vi.mocked(threadsOf).mockResolvedValueOnce({ rows: { "import:claudeAgent:s-old": { archived: true, record: { modelSelection: { instanceId: "dp-x" }, updatedAt: "2026-12-20T10:00:00.000Z" } } }, folderOf: () => "C:/code/example-project" });
    expect(await continueAsChat("bruce")).toEqual({ ok: true });
    expect(importSession).not.toHaveBeenCalled();
    expect(unarchive).toHaveBeenCalledWith(connection, "import:claudeAgent:s-old");
    expect(payload().engine).toMatchObject({ threadId: "import:claudeAgent:s-old", visits: [{ turns: 2 }] });
  });

  it("is refused, the terminal untouched and the holder named, when a card holds it", async () => {
    await addBruce(inTerminal());
    vi.mocked(claudeTerminalSession).mockResolvedValueOnce("s-other");
    vi.mocked(terminalOfSession).mockReturnValueOnce("robin");
    expect(await continueAsChat("bruce")).toMatchObject({ ok: false, card: "robin" });
    expect(stopTerminal).not.toHaveBeenCalled();
    expect(payload()).toMatchObject({ sessionId: "s-other", chatAside: aside });
  });

  it("gives the terminal back, resumed, when a running claude holds it", async () => {
    await addBruce(inTerminal());
    vi.mocked(claudeTerminalSession).mockResolvedValueOnce("s-other");
    vi.mocked(claudeSessionLive).mockResolvedValue(true);
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      const back = continueAsChat("bruce");
      await vi.advanceTimersByTimeAsync(6_000);
      expect(await back).toEqual({ ok: false, why: why.live });
    } finally {
      vi.useRealTimers();
      vi.mocked(claudeSessionLive).mockResolvedValue(false);
    }
    expect(resumeTerminal).toHaveBeenCalledWith("bruce");
    expect(payload().chatAside).toEqual(aside);
  });
});
