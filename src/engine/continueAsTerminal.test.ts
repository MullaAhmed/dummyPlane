// @vitest-environment happy-dom
/** A chat's terminal view: the same node goes on in its CLI, at rest only, never two processes on one session, or stays a chat. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import type { TerminalPayload } from "@/nodes/types";

const order: string[] = [];
let detachable: { id: string; status: string }[] = [];
const connection = {
  call: vi.fn(async (tag: string, payload: Record<string, unknown>) => {
    if (tag === "orchestration.getThreadProjection") return { providerSessions: detachable };
    order.push(tag === "orchestration.dispatchCommand" ? `${payload.type}${payload.runtimeMode ? ` ${payload.runtimeMode}` : ""}` : tag);
    return undefined;
  }),
  stream: vi.fn(),
};

vi.mock("./sessions", () => ({
  connected: vi.fn(() => Promise.resolve(connection)),
  setThreadRuntime: vi.fn((c: typeof connection, threadId: string, runtimeMode: string) => c.call("orchestration.dispatchCommand", { type: "thread.runtime-mode.set", threadId, runtimeMode })),
}));
vi.mock("@excalidraw/excalidraw", () => ({ newElementWith: (e: { version: number }, fields: object) => ({ ...e, ...fields, version: e.version + 1 }) }));
vi.mock("@/ipc/claudeSessions", () => ({ claudeSessionLive: vi.fn(() => Promise.resolve(false)) }));
vi.mock("@/nodes/terminal/registry", () => ({ relaunchTerminal: vi.fn(() => Promise.resolve()), releaseTerminal: vi.fn(), stopTerminal: vi.fn() }));
vi.mock("./chatSession", () => ({ leaveChat: vi.fn(), openChat: vi.fn() }));
vi.mock("./threadSession", () => ({ readThreadSession: vi.fn(() => Promise.resolve({ sessionId: "s-bruce", rewound: false, background: 0 })) }));
vi.mock("@/agents/spawn", () => ({ underMission: vi.fn(() => false) }));
vi.mock("@/accounts/store", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/accounts/store")>()), loadAccounts: vi.fn(() => Promise.resolve()) }));

import { accountsStore } from "@/accounts/store";
import { underMission } from "@/agents/spawn";
import { isLaunching } from "@/agents/spawnFamily";
import { claudeSessionLive } from "@/ipc/claudeSessions";
import { MANAGER_ROLE } from "@/ipc/pty";
import { isCarrying } from "@/nodes/terminal/carrying";
import { relaunchTerminal, releaseTerminal, stopTerminal } from "@/nodes/terminal/registry";
import { nodesStore, terminalOf } from "@/store/nodes";
import { isRunning, terminalStatusStore } from "@/store/terminalStatus";
import { chatStore } from "./chatStore";
import { leaveChat, openChat } from "./chatSession";
import { chatBlocker, continueAsTerminal, whyNotTerminal } from "./continueAsTerminal";
import { engineMessages } from "./messages";
import { emptyChat, type ChatState } from "./reducer";
import { connected } from "./sessions";
import { readThreadSession } from "./threadSession";
import { switchingOf } from "./viewSwitch";
import { beginBoot, endBoot } from "@/nodes/terminal/boot";

const t = engineMessages.terminal;
const why = t.why;
const THREAD = "thread-bruce";
const chat = (engine: Partial<NonNullable<TerminalPayload["engine"]>> = {}, extra: Partial<TerminalPayload> = {}): TerminalPayload => ({
  title: "Bruce",
  name: "Bruce",
  agent: "claude",
  cwd: "C:/code/example-project",
  shell: "pwsh",
  command: "",
  engine: { threadId: THREAD, model: "claude-opus-5-6", mode: "auto", instance: "dp-kit", launched: true, ...engine },
  ...extra,
});
const payload = () => terminalOf(nodesStore.getState().nodes.bruce)!;
const atRest: ChatState = { ...emptyChat, launched: true, runs: { r1: { id: "r1", ordinal: 1, status: "completed", begun: true } }, records: { ...emptyChat.records, thread: { runtimeMode: "auto" } } };

async function addBruce(engine: Partial<NonNullable<TerminalPayload["engine"]>> = {}, extra: Partial<TerminalPayload> = {}, state: ChatState = atRest) {
  await nodesStore.getState().create("bruce", { workspaceId: "w1", kind: "terminal", payload: chat(engine, extra) });
  chatStore.setState({ chats: { bruce: state }, drafts: {}, outbox: {} });
}

beforeEach(() => {
  mockIPC(() => undefined);
  vi.clearAllMocks();
  order.length = 0;
  detachable = [{ id: "ps-1", status: "running" }];
  accountsStore.setState({ active: null });
  nodesStore.getState().forgetWorkspace("w1");
  nodesStore.setState({ nodes: {} });
  terminalStatusStore.getState().remove("bruce");
  chatStore.setState({ chats: {}, links: {}, drafts: {}, outbox: {}, files: {} });
  vi.mocked(connected).mockImplementation(() => Promise.resolve(connection as never));
  vi.mocked(claudeSessionLive).mockImplementation(() => Promise.resolve(false));
  vi.mocked(readThreadSession).mockImplementation(() => Promise.resolve({ sessionId: "s-bruce", rewound: false, background: 0 }));
  vi.mocked(relaunchTerminal).mockImplementation(() => Promise.resolve());
  vi.mocked(leaveChat).mockImplementation(() => order.push("leaveChat"));
});

describe("Terminal view", () => {
  it("stops the chat's agent, waits for its process to end, makes the thread ask, then turns the same node into a terminal on the session", async () => {
    await addBruce();
    let checks = 0;
    vi.mocked(claudeSessionLive).mockImplementation(async () => {
      order.push(`live? ${++checks}`);
      // Nothing may hand it a line meanwhile, nor start its terminal.
      expect(isCarrying("bruce")).toBe(true);
      expect(isLaunching("bruce")).toBe(true);
      // Its own agent still ends for the first two reads.
      return checks <= 2;
    });
    vi.mocked(relaunchTerminal).mockImplementationOnce(async (_id, at, mode) => {
      order.push(`relaunch ${mode}`);
      expect(at.engine).toBeUndefined();
    });
    expect(await continueAsTerminal("bruce")).toEqual({ ok: true });
    expect(order).toEqual(["thread.stop", "provider-session.detach", "live? 1", "live? 2", "live? 3", "thread.runtime-mode.set approval-required", "live? 4", "leaveChat", "relaunch resume"]);
    expect(payload()).toMatchObject({
      name: "Bruce",
      sessionId: "s-bruce",
      underChat: true,
      // Auto lets it edit unasked, for the app; never full access.
      permission: "edits",
      chatAside: { threadId: THREAD, model: "claude-opus-5-6", mode: "auto", instance: "dp-kit", launched: true, sessionId: "s-bruce" },
    });
    expect(payload().engine).toBeUndefined();
    expect(payload().remoteControl).toBeUndefined();
    expect(isCarrying("bruce")).toBe(false);
    expect(isLaunching("bruce")).toBe(false);
  });

  it("does not wait for the exit of a process the chat never had: its terminal starts at once", async () => {
    await addBruce();
    // As a linked chat reads (`agentState.ts`).
    terminalStatusStore.getState().set("bruce", { state: "running" });
    vi.mocked(relaunchTerminal).mockImplementationOnce(async () => {
      expect(isRunning("bruce")).toBe(false);
    });
    expect(await continueAsTerminal("bruce")).toEqual({ ok: true });
    expect(relaunchTerminal).toHaveBeenCalledOnce();
  });

  it("goes on as soon as its agent's record clears, not at the next quarter second, and says it switches meanwhile", async () => {
    await addBruce();
    let freed = 0;
    let checks = 0;
    vi.mocked(claudeSessionLive).mockImplementation(async () => {
      expect(switchingOf("bruce")).toEqual({ to: "terminal" });
      // Its own agent ends right after the first read.
      if (++checks === 1) return true;
      freed ||= Date.now();
      return false;
    });
    let started = 0;
    vi.mocked(relaunchTerminal).mockImplementationOnce(async () => {
      started = Date.now();
    });
    const since = Date.now();
    expect(await continueAsTerminal("bruce")).toEqual({ ok: true });
    // Measured 2026-12-23: the first read after the record cleared came 250 ms after the one before it.
    expect(started - since).toBeLessThan(150);
    expect(started).toBeGreaterThanOrEqual(freed);
    expect(switchingOf("bruce")).toBeUndefined();
  });

  it("keeps its chat drawn over its terminal until the CLI's prompt is up, then lets it go", async () => {
    await addBruce();
    let token = 0;
    // As the registry's start does: its boot begins before the process is spawned (`booted`).
    vi.mocked(relaunchTerminal).mockImplementationOnce(async () => {
      token = beginBoot("bruce");
    });
    expect(await continueAsTerminal("bruce")).toEqual({ ok: true });
    expect(switchingOf("bruce")).toEqual({ to: "terminal", starting: true });
    await endBoot("bruce", token, "ready");
    await vi.waitFor(() => expect(switchingOf("bruce")).toBeUndefined());
  });

  it("lets its chat go at once when its terminal did not start", async () => {
    await addBruce();
    vi.mocked(relaunchTerminal).mockRejectedValueOnce(new Error("spawn failed"));
    await continueAsTerminal("bruce");
    expect(switchingOf("bruce")).toBeUndefined();
  });

  it("says it no longer switches once it stays a chat", async () => {
    await addBruce();
    vi.mocked(readThreadSession).mockResolvedValueOnce({ sessionId: "s-bruce", rewound: true, background: 0 });
    expect(await continueAsTerminal("bruce")).toEqual({ ok: false, why: why.rewound });
    expect(switchingOf("bruce")).toBeUndefined();
  });

  it("starts with Remote Control when asked, and keeps each mode, never above edits for the app", async () => {
    for (const [mode, permission] of [["asks", "ask"], ["edits", "edits"], ["plan", "ask"], ["auto", "edits"]] as const) {
      nodesStore.getState().forgetWorkspace("w1");
      nodesStore.setState({ nodes: {} });
      await addBruce({ mode });
      expect(await continueAsTerminal("bruce", { remote: true })).toEqual({ ok: true });
      expect(payload()).toMatchObject({ permission, remoteControl: true, chatAside: { mode } });
    }
  });

  it("is refused while the chat is not at rest, and says why, touching nothing", async () => {
    const cases: [ChatState, string][] = [
      [{ ...atRest, runs: { r2: { id: "r2", ordinal: 2, status: "running", begun: true } } }, why.running],
      [{ ...atRest, unbegun: [{ id: "m1" } as never] }, why.queued],
      [{ ...atRest, runs: { r2: { id: "r2", ordinal: 2, status: "queued", begun: false, held: true } } }, why.queued],
      [{ ...atRest, records: { ...atRest.records, subagents: { a1: { status: "running" } } } }, why.background],
    ];
    for (const [state, reason] of cases) {
      nodesStore.getState().forgetWorkspace("w1");
      nodesStore.setState({ nodes: {} });
      await addBruce({}, {}, state);
      expect(await continueAsTerminal("bruce")).toEqual({ ok: false, why: reason });
    }
    expect(connection.call).not.toHaveBeenCalled();
    expect(leaveChat).not.toHaveBeenCalled();
    expect(payload().engine?.threadId).toBe(THREAD);
  });

  it("is refused for a message on its way, a pending approval, and what the engine still counts in the background", async () => {
    await addBruce();
    chatStore.getState().setSending("bruce", { field: { text: "" }, sent: [{ messageId: "m1", commandId: "c1", text: "hi", state: "sending" }] });
    expect(await continueAsTerminal("bruce")).toEqual({ ok: false, why: why.queued });
    chatStore.setState({ outbox: {} });
    vi.mocked(readThreadSession).mockResolvedValueOnce({ sessionId: "s-bruce", rewound: false, background: 1 });
    expect(await continueAsTerminal("bruce")).toEqual({ ok: false, why: why.background });
    expect(order).not.toContain("thread.stop");
  });

  it("is refused before its first turn, after a rewind not yet followed by one, and for what stays a chat", async () => {
    await addBruce({ launched: undefined }, {}, emptyChat);
    expect(whyNotTerminal("bruce")).toBe(why.noSession);
    nodesStore.getState().forgetWorkspace("w1");
    nodesStore.setState({ nodes: {} });
    await addBruce();
    vi.mocked(readThreadSession).mockResolvedValueOnce({ sessionId: "s-bruce", rewound: true, background: 0 });
    expect(await continueAsTerminal("bruce")).toEqual({ ok: false, why: why.rewound });
    vi.mocked(readThreadSession).mockResolvedValueOnce({ sessionId: null, rewound: false, background: 0 });
    expect(await continueAsTerminal("bruce")).toEqual({ ok: false, why: why.noSession });
    const refusedFor: [Partial<TerminalPayload>, string][] = [
      [{ decider: true }, why.decider],
      [{ role: MANAGER_ROLE }, why.mission],
      [{ ollama: { model: "llama" } as never }, why.ollama],
      [{ accountId: "work" }, why.otherAccount],
      [{ agent: "codex" }, why.notClaude],
    ];
    for (const [extra, reason] of refusedFor) {
      nodesStore.getState().forgetWorkspace("w1");
      nodesStore.setState({ nodes: {} });
      await addBruce({}, extra);
      expect(whyNotTerminal("bruce")).toBe(reason);
    }
    nodesStore.getState().forgetWorkspace("w1");
    nodesStore.setState({ nodes: {} });
    await addBruce();
    vi.mocked(underMission).mockReturnValueOnce(true);
    expect(whyNotTerminal("bruce")).toBe(why.mission);
    expect(leaveChat).not.toHaveBeenCalled();
  });

  it("never starts a second process: an agent that does not end in time leaves the chat as it was, its mode given back", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      await addBruce();
      vi.mocked(claudeSessionLive).mockResolvedValue(true);
      const switching = continueAsTerminal("bruce");
      await vi.advanceTimersByTimeAsync(11_000);
      expect(await switching).toEqual({ ok: false, why: t.noStop });
    } finally {
      vi.useRealTimers();
    }
    expect(relaunchTerminal).not.toHaveBeenCalled();
    expect(leaveChat).not.toHaveBeenCalled();
    expect(order).toEqual(["thread.stop", "provider-session.detach", "thread.runtime-mode.set auto"]);
    expect(payload().engine).toMatchObject({ threadId: THREAD, mode: "auto" });
    expect(payload().chatAside).toBeUndefined();
  });

  it("gives the chat back when its terminal does not start, once nothing of it runs", async () => {
    await addBruce();
    vi.mocked(relaunchTerminal).mockRejectedValueOnce(new Error("spawn failed"));
    expect(await continueAsTerminal("bruce")).toEqual({ ok: false, why: "spawn failed" });
    expect(stopTerminal).toHaveBeenCalledWith("bruce");
    expect(releaseTerminal).toHaveBeenCalledWith("bruce");
    expect(payload()).toMatchObject({ engine: { threadId: THREAD, mode: "auto" } });
    for (const key of ["chatAside", "sessionId", "underChat", "permission"]) expect(payload()[key as keyof TerminalPayload]).toBeUndefined();
    expect(openChat).toHaveBeenCalledWith("bruce", payload());
    expect(order.at(-1)).toBe("thread.runtime-mode.set auto");
  });

  it("keeps the terminal view, its chat safe aside, when what failed to start may still run", async () => {
    await addBruce();
    vi.mocked(relaunchTerminal).mockRejectedValueOnce(new Error("spawn failed"));
    let reads = 0;
    vi.mocked(claudeSessionLive).mockImplementation(async () => ++reads > 2);
    expect(await continueAsTerminal("bruce")).toEqual({ ok: false, why: "spawn failed" });
    expect(openChat).not.toHaveBeenCalled();
    expect(payload().chatAside?.threadId).toBe(THREAD);
  });

  it("a stop the engine refuses leaves the chat as it was", async () => {
    await addBruce();
    vi.mocked(connection.call).mockRejectedValueOnce(new Error("engine said no"));
    expect(await continueAsTerminal("bruce")).toEqual({ ok: false, why: "engine said no" });
    expect(leaveChat).not.toHaveBeenCalled();
    expect(payload().engine?.threadId).toBe(THREAD);
  });

  it("goes on with the engine out of reach on the session the card kept, and not without one", async () => {
    vi.mocked(connected).mockRejectedValue(new Error("no engine"));
    await addBruce({ sessionId: "s-kept" });
    expect(await continueAsTerminal("bruce")).toEqual({ ok: true });
    expect(payload()).toMatchObject({ sessionId: "s-kept", chatAside: { sessionId: "s-kept" } });
    expect(connection.call).not.toHaveBeenCalled();
    nodesStore.getState().forgetWorkspace("w1");
    nodesStore.setState({ nodes: {} });
    await addBruce();
    expect(await continueAsTerminal("bruce")).toEqual({ ok: false, why: why.noSession });
    // A `claude` of the person's own holds the kept session: refused at once.
    nodesStore.getState().forgetWorkspace("w1");
    nodesStore.setState({ nodes: {} });
    await addBruce({ sessionId: "s-kept" });
    vi.mocked(claudeSessionLive).mockResolvedValue(true);
    expect(await continueAsTerminal("bruce")).toEqual({ ok: false, why: why.live });
  });
});

describe("chatBlocker", () => {
  it("lets a chat at rest go", () => {
    expect(chatBlocker(THREAD, atRest, { field: { text: "draft stays" }, sent: [] })).toBeNull();
  });
});
