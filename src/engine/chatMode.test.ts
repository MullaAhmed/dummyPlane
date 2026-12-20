// @vitest-environment happy-dom
/** A chat's mode: the engine's words for it, never full access, and a picker's change that never ends a run. */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { engineHoldChat } from "@/ipc/engine";
import type { ChatMode } from "@/nodes/types";
import { nodesStore, terminalOf } from "@/store/nodes";
import { ceilingOf, chatModeOf, modeSettings, nextChatModeOf, stricter } from "./chatMode";
import { installModeWatcher, setChatMode } from "./chatModePicker";
import { chatStore } from "./chatStore";
import { emptyChat, type ChatState } from "./reducer";
import { shellStore } from "./roster";
import { threadCommand } from "./threadCommand";
import { readThread } from "./together/asks";
import { chatLine, lineIds } from "./together/lines";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("./threadCommand", () => ({ threadCommand: vi.fn(() => Promise.resolve()) }));
vi.mock("./together/asks", () => ({ readThread: vi.fn() }));
vi.mock("@/ipc/engine", () => ({ engineHoldChat: vi.fn(() => Promise.resolve()), engineBindChat: vi.fn(), engineUnbindChat: vi.fn() }));

const engine = () => terminalOf(nodesStore.getState().nodes.ada)!.engine!;
const card = (mode: ChatMode, launched: boolean, next?: ChatMode) => nodesStore.getState().update("ada", { engine: { threadId: "t-ada", model: "m", mode, next, ...(launched ? { launched: true as const } : {}) } });
/** The thread as the engine says it is. */
const threadSays = (runtimeMode: string, interactionMode = "default") => shellStore.setState({ shell: { ...shellStore.getState().shell, records: { "t-ada": { runtimeMode, interactionMode } } } });
/** The open chat, with runs in these states. */
const runs = (...statuses: string[]) =>
  chatStore.setState({ links: { ada: { state: "ready" } } as never, chats: { ada: { ...emptyChat, launched: true, runs: Object.fromEntries(statuses.map((status, at) => [`r${at}`, { id: `r${at}`, ordinal: at, status, begun: status !== "queued" }])) } as ChatState } });
const sent = () => vi.mocked(threadCommand).mock.calls.map(([, what]) => what);
const held = () => vi.mocked(engineHoldChat).mock.calls.map(([, mode]) => mode);
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));
const changed = [
  { type: "thread.runtime-mode.set", runtimeMode: "approval-required" },
  { type: "thread.interaction-mode.set", interactionMode: "default" },
];

beforeAll(async () => {
  mockIPC(() => undefined);
  await nodesStore.getState().create("ada", { workspaceId: "w1", kind: "terminal", payload: { title: "Ada", name: "Ada", agent: "claude", cwd: "C:/code", shell: "default", command: "", engine: { threadId: "t-ada", model: "m" } } });
});

describe("a chat's mode", () => {
  beforeEach(() => {
    chatStore.setState({ chats: {}, links: {}, outbox: {} });
    threadSays("auto");
    card("auto", true);
    vi.mocked(threadCommand).mockReset().mockResolvedValue(undefined as never);
    vi.mocked(engineHoldChat).mockClear();
    // The engine says what the open chat shows.
    vi.mocked(readThread).mockReset().mockImplementation(async () => chatStore.getState().chats.ada ?? emptyChat);
  });

  it("asks when none is kept, and no mode is full access", () => {
    expect(modeSettings()).toEqual({ runtimeMode: "approval-required", interactionMode: "default" });
    expect((["plan", "asks", "edits", "auto"] as const).map((mode) => modeSettings(mode).runtimeMode)).toEqual(["approval-required", "approval-required", "auto-accept-edits", "auto"]);
    expect(modeSettings("plan").interactionMode).toBe("plan");
    expect(stricter("auto", "edits")).toBe("edits");
    expect(stricter("plan", "auto")).toBe("plan");
  });

  it("is a launched chat's thread's, and its card's before the launch", async () => {
    card("edits", false);
    expect(chatModeOf("ada")).toBe("edits");
    expect(await setChatMode("ada", "plan")).toBe(true);
    expect(engine()).toMatchObject({ mode: "plan" });
    expect(engine().next).toBeUndefined();
    card("asks", true);
    for (const [runtime, interaction, mode] of [["auto", "default", "auto"], ["auto", "plan", "plan"], ["full-access", "default", "auto"]]) {
      threadSays(runtime, interaction);
      expect(chatModeOf("ada")).toBe(mode);
    }
    expect(threadCommand).not.toHaveBeenCalled();
  });

  it("is sent at once to a chat at rest, both modes together", async () => {
    runs("completed");
    await setChatMode("ada", "asks");
    expect(sent()).toEqual(changed);
    expect(engine()).toMatchObject({ mode: "asks" });
    expect(engine().next).toBeUndefined();
    expect(held().at(-1)).toBeNull();
  });

  it("is kept while it works, waits for leave or has a message waiting, a stricter one held by the guard at once", async () => {
    for (const statuses of [["running"], ["waiting"], ["completed", "queued"]]) {
      vi.mocked(engineHoldChat).mockClear();
      card("auto", true);
      runs(...statuses);
      await setChatMode("ada", "asks");
      expect([sent(), held()]).toEqual([[], ["asks"]]);
      expect([chatModeOf("ada"), nextChatModeOf("ada"), ceilingOf("ada")]).toEqual(["auto", "asks", "asks"]);
    }
    const stop = installModeWatcher();
    runs("completed", "completed");
    await tick();
    expect(sent()).toEqual(changed);
    expect(engine().next).toBeUndefined();
    expect(held().at(-1)).toBeNull();
    stop();
  });

  it("needs no holding when looser, and nothing to send when the one in force is picked again", async () => {
    threadSays("approval-required");
    card("asks", true);
    runs("running");
    await setChatMode("ada", "auto");
    expect(held()).toEqual([null]);
    expect(ceilingOf("ada")).toBe("asks");
    await setChatMode("ada", "asks");
    expect(engine().next).toBeUndefined();
    expect(threadCommand).not.toHaveBeenCalled();
  });

  it("waits for the engine's own word that the chat rests", async () => {
    runs("completed");
    vi.mocked(readThread).mockImplementation(async () => ({ ...emptyChat, runs: { r: { id: "r", ordinal: 1, status: "starting", begun: true } } }) as ChatState);
    await setChatMode("ada", "asks");
    expect(sent()).toEqual([]);
    expect(engine().next).toBe("asks");
  });

  it("and a line never overlap: the line under way goes first, one given meanwhile goes after both modes", async () => {
    runs("completed");
    let take: () => void = () => {};
    vi.mocked(threadCommand).mockImplementationOnce(() => new Promise<never>((resolve) => (take = resolve as () => void)));
    const first = chatLine("ada", "one", lineIds());
    await setChatMode("ada", "asks");
    expect(sent().map((one) => one.type)).toEqual(["message.dispatch"]);
    take();
    await first;
    vi.mocked(threadCommand).mockClear().mockImplementationOnce(() => new Promise<never>((resolve) => (take = resolve as () => void)));
    const change = setChatMode("ada", "asks");
    await tick();
    const second = chatLine("ada", "two", lineIds());
    await tick();
    expect(sent().map((one) => one.type)).toEqual(["thread.runtime-mode.set"]);
    take();
    await Promise.all([change, second]);
    expect(sent().map((one) => one.type)).toEqual(["thread.runtime-mode.set", "thread.interaction-mode.set", "message.dispatch"]);
  });

  it("is kept when a background command refuses it, and sent once the thread says something new", async () => {
    runs("completed");
    vi.mocked(threadCommand).mockRejectedValueOnce(new Error("still running background agents or commands"));
    const stop = installModeWatcher();
    await setChatMode("ada", "asks");
    await tick();
    expect(sent()).toHaveLength(1);
    expect(engine().next).toBe("asks");
    expect(held().at(-1)).toBe("asks");
    threadSays("auto");
    await tick();
    expect(sent().slice(1)).toEqual(changed);
    expect(engine().next).toBeUndefined();
    stop();
  });
});

describe("after a restart of the app", () => {
  it("holds a chat whose thread is not read yet to the mode that comes", async () => {
    vi.mocked(engineHoldChat).mockClear();
    chatStore.setState({ chats: {}, links: {} });
    shellStore.setState({ shell: { ...shellStore.getState().shell, records: {}, rows: {} } });
    card("auto", true, "edits");
    const unwatch = installModeWatcher();
    await tick();
    expect(held()).toEqual(["edits"]);
    unwatch();
  });

  let stop = () => {};
  afterAll(() => stop());

  it("holds a chat again to the mode its card keeps", async () => {
    vi.mocked(engineHoldChat).mockClear();
    chatStore.setState({ chats: {}, links: {} });
    threadSays("auto");
    card("auto", true, "plan");
    // Held over a restart, the chat's queue waits for the user: the list says it is not at rest yet.
    stop = installModeWatcher();
    await tick();
    expect(held()).toEqual(["plan"]);
  });
});
