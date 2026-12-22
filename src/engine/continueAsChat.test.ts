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
  importSession: vi.fn(() => Promise.resolve({ threadId: THREAD, archived: false, projectId: "p1", others: ["import:claudeAgent:side"] })),
  gateThread: vi.fn(() => Promise.resolve("dp-kit")),
  holdBack: vi.fn(() => Promise.resolve()),
  forget: vi.fn(() => Promise.resolve()),
  unarchive: vi.fn(() => Promise.resolve()),
}));
vi.mock("@excalidraw/excalidraw", () => ({ newElementWith: (e: { version: number }, fields: object) => ({ ...e, ...fields, version: e.version + 1 }) }));
vi.mock("@/ipc/claudeSessions", () => ({ claudeSessionLive: vi.fn(() => Promise.resolve(false)) }));
vi.mock("@/nodes/terminal/registry", () => ({ releaseTerminal: vi.fn(), resumeTerminal: vi.fn(), stopTerminal: vi.fn() }));
vi.mock("./chatSession", () => ({ openChat: vi.fn() }));
vi.mock("./together/choices", () => ({ chatChoices: vi.fn(() => Promise.resolve({ extras: { skills: ["review"] } })) }));
vi.mock("@/agents/spawn", () => ({
  effectivePermission: vi.fn(async (_id: string, payload: TerminalPayload) => payload.permission ?? (payload.presetId === "asks-first" ? "ask" : undefined)),
  underMission: vi.fn(() => false),
}));
vi.mock("@/agentPresets/launch", () => ({ launchPresetOf: vi.fn(() => Promise.resolve({ preset: { model: "claude-haiku-5-5" } })) }));
vi.mock("@/accounts/store", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/accounts/store")>()), loadAccounts: vi.fn(() => Promise.resolve()) }));

import { accountsStore } from "@/accounts/store";
import { underMission } from "@/agents/spawn";
import { isLaunching } from "@/agents/spawnFamily";
import { claudeSessionLive } from "@/ipc/claudeSessions";
import { isCarrying } from "@/nodes/terminal/carrying";
import { releaseTerminal, resumeTerminal, stopTerminal } from "@/nodes/terminal/registry";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore, terminalOf } from "@/store/nodes";
import { terminalStatusStore } from "@/store/terminalStatus";
import { openChat } from "./chatSession";
import { continueAsChat, convertible, whyNotConvertible } from "./continueAsChat";
import { engineMessages } from "./messages";
import { connected, forget, gateThread, holdBack, importSession, unarchive } from "./sessions";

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
    await addBruce({ permission: "edits", model: "claude-opus-5-5", effort: "high", remoteControl: false });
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
      manager: false,
      cwd: "C:/code/example-project",
      mode: "edits",
      model: "claude-opus-5-5",
      effort: "high",
      choices: { extras: { skills: ["review"] } },
      title: "Bruce",
    });
    expect(releaseTerminal).toHaveBeenCalledWith("bruce");
    expect(payload()).toMatchObject({ name: "Bruce", engine: { threadId: THREAD, model: "claude-opus-5-5", mode: "edits", effort: "high", instance: "dp-kit", launched: true } });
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

  it("carries a terminal that does not run without starting or stopping anything, and a Manager's kit is a Manager's", async () => {
    await addBruce({ coordinator: true }, false);
    expect(await continueAsChat("bruce")).toEqual({ ok: true });
    expect(stopTerminal).not.toHaveBeenCalled();
    expect(vi.mocked(gateThread).mock.lastCall![2]).toMatchObject({ manager: true });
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

describe("what cannot go on as a chat, and why", () => {
  const refusals: [string, Partial<TerminalPayload>, string][] = [
    ["another CLI", { agent: "codex" }, why.notClaude],
    ["a one-shot run", { oneShot: true }, why.notClaude],
    ["a terminal with no conversation yet", { sessionId: undefined }, why.noSession],
    ["Claude on Ollama", { ollama: { model: "qwen" } as TerminalPayload["ollama"] }, why.ollama],
    ["another account", { accountId: "work" }, why.otherAccount],
    ["the Decider", { decider: true } as Partial<TerminalPayload>, why.decider],
    ["a mission's Manager", { role: "manager" } as Partial<TerminalPayload>, why.mission],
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

  it("refuses a member of a mission's team, an agent at work, one waiting, one starting, and one gone", async () => {
    await addBruce();
    expect(convertible("bruce")).toBe(true);
    vi.mocked(underMission).mockReturnValueOnce(true);
    expect(whyNotConvertible("bruce")).toBe(why.mission);
    agentActivityStore.setState({ activities: { bruce: { activity: "working" } as never } });
    expect(whyNotConvertible("bruce")).toBe(why.working);
    agentActivityStore.setState({ activities: { bruce: { activity: "waiting" } as never } });
    expect(whyNotConvertible("bruce")).toBe(why.waiting);
    agentActivityStore.setState({ activities: {} });
    terminalStatusStore.getState().set("bruce", { state: "starting" });
    expect(whyNotConvertible("bruce")).toBe(why.starting);
    expect(whyNotConvertible("nobody")).toBe(why.gone);
  });

  it("refuses while the person is on another account than the default one", async () => {
    await addBruce();
    accountsStore.setState({ active: "work" });
    expect(whyNotConvertible("bruce")).toBe(why.otherAccount);
  });
});
