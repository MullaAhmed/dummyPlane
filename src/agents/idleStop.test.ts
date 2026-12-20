// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { subagentSettingsStore } from "@/app/subagentSettings";
import { MANAGER_ROLE } from "@/ipc/pty";
import { pendingEvents } from "@/mission/events";
import { hasUnsentInput } from "@/nodes/terminal/draft";
import { hasFocus, isLiveInRust, stopTerminal, touchedAgo, typedAgo } from "@/nodes/terminal/registry";
import { isAsleep, type TerminalPayload } from "@/nodes/types";
import { agentActivityStore } from "@/store/agentActivity";
import { backgroundTasksStore } from "@/store/backgroundTasks";
import { nodesStore, terminalOf } from "@/store/nodes";
import { subagentsStore } from "@/store/subagents";
import { terminalStatusStore } from "@/store/terminalStatus";
import { wakeable, wakeFinished } from "./finishedStop";
import { IDLE_STOP_DELAY_MS, IDLE_SWEEP_MS, idleDue, installIdleStops } from "./idleStop";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/nodes/terminal/registry", () => ({
  stopTerminal: vi.fn(),
  relaunchTerminal: vi.fn(() => Promise.resolve()),
  touchedAgo: vi.fn(() => Infinity),
  typedAgo: vi.fn(() => Infinity),
  hasFocus: vi.fn(() => false),
  isLiveInRust: vi.fn(() => false),
  freshText: vi.fn(() => ""),
  quietFor: vi.fn(() => 5000),
  xtermOf: vi.fn(),
}));
vi.mock("@/mission/events", () => ({ pendingEvents: vi.fn(() => []) }));
vi.mock("@/nodes/terminal/draft", () => ({ hasUnsentInput: vi.fn(() => false) }));
/** The loops running and their targets: none unless a test says so. */
const loops = { loops: [] as { id: string; targets: string[] }[], runtime: {} as Record<string, { running: boolean }> };
vi.mock("@/loops/live", () => ({ loopsStore: { getState: () => loops } }));
vi.mock("./finishedStop", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./finishedStop")>()),
  wakeFinished: vi.fn(() => Promise.resolve(true)),
}));

const agent: TerminalPayload = { title: "", name: "Batman", agent: "claude", cwd: "C:/p", shell: "default", command: "", sessionId: "s-batman" };
const payloadOf = (id: string) => terminalOf(nodesStore.getState().nodes[id])!;

async function terminal(id: string, extra: Partial<TerminalPayload> = {}) {
  await nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload: { ...agent, name: id, sessionId: `s-${id}`, ...extra } });
  terminalStatusStore.getState().set(id, { state: "running" });
}

/** Its turn ends now, as its hooks say: idle, and what it left running behind it (`Stop`'s background tasks and crons). */
function turnEnds(id: string, running: number | null = 0) {
  agentActivityStore.getState().apply({ nodeId: id, activity: "idle", since: Date.now() });
  if (running !== null) backgroundTasksStore.getState().set(id, running);
}

const wait = (ms: number) => vi.advanceTimersByTimeAsync(ms);
/** Long enough for the delay and the sweep that follows it. */
const pastDelay = () => wait(IDLE_STOP_DELAY_MS + IDLE_SWEEP_MS);

let uninstall: () => void;

beforeEach(async () => {
  vi.useFakeTimers();
  mockIPC(() => undefined);
  vi.clearAllMocks();
  // Its process ends, as a kill ends it.
  vi.mocked(stopTerminal).mockImplementation((id) => terminalStatusStore.getState().set(id, { state: "exited", code: null }));
  vi.mocked(touchedAgo).mockReturnValue(Infinity);
  vi.mocked(typedAgo).mockReturnValue(Infinity);
  vi.mocked(hasFocus).mockReturnValue(false);
  vi.mocked(isLiveInRust).mockReturnValue(false);
  vi.mocked(pendingEvents).mockReturnValue([]);
  vi.mocked(hasUnsentInput).mockReturnValue(false);
  loops.loops = [];
  loops.runtime = {};
  nodesStore.setState({ nodes: {} });
  terminalStatusStore.setState({ statuses: {}, restarts: {} });
  agentActivityStore.setState({ activities: {}, under: {} });
  backgroundTasksStore.setState({ sessions: {} });
  subagentsStore.setState({ running: {} });
  subagentSettingsStore.setState({ stopIdle: true });
  await terminal("batman");
  uninstall = installIdleStops();
});
afterEach(() => {
  uninstall();
  vi.useRealTimers();
});

describe("an agent idle ten minutes with nothing running behind it", () => {
  it("stops its process to free its memory, its conversation kept, once", async () => {
    turnEnds("batman");
    await wait(IDLE_STOP_DELAY_MS - IDLE_SWEEP_MS);
    expect(stopTerminal).not.toHaveBeenCalled();
    await wait(2 * IDLE_SWEEP_MS);
    expect(stopTerminal).toHaveBeenCalledExactlyOnceWith("batman");
    expect(payloadOf("batman")).toMatchObject({ stoppedIdle: true, sessionId: "s-batman" });
    expect(isAsleep(payloadOf("batman"))).toBe(true);
    await wait(5 * IDLE_STOP_DELAY_MS);
    expect(stopTerminal).toHaveBeenCalledTimes(1);
  });

  it("is woken by a message from any agent wired to it, which one the user stopped by hand is not", async () => {
    await terminal("cyborg");
    turnEnds("batman");
    await pastDelay();
    expect(wakeable("batman", "cyborg")).toBe(true);
    // The user's Stop: no mark, it stays theirs.
    terminalStatusStore.getState().set("cyborg", { state: "stopped" });
    expect(wakeable("cyborg", "batman")).toBe(false);
  });

  it("wakes no longer asleep once its process runs again, and starts again when the user expands its card", async () => {
    nodesStore.getState().update("batman", { minimized: true });
    turnEnds("batman");
    await pastDelay();
    nodesStore.getState().update("batman", { minimized: undefined });
    expect(wakeFinished).toHaveBeenCalledWith("batman");
    terminalStatusStore.getState().set("batman", { state: "running" });
    expect(payloadOf("batman").stoppedIdle).toBeUndefined();
  });

  it("counts its rest from its last turn's end, a background task's end that left it idle all along included", async () => {
    turnEnds("batman", 1);
    await wait(IDLE_STOP_DELAY_MS - IDLE_SWEEP_MS);
    // The shell ends: Claude's turn on it ends with nothing left, its activity idle all along.
    backgroundTasksStore.getState().set("batman", 0);
    await wait(IDLE_STOP_DELAY_MS - IDLE_SWEEP_MS);
    expect(stopTerminal).not.toHaveBeenCalled();
    await wait(2 * IDLE_SWEEP_MS);
    expect(stopTerminal).toHaveBeenCalledWith("batman");
  });
});

describe("an idle agent runs on", () => {
  it("while a background shell or a cron its last turn left runs, or while nothing is known of them", async () => {
    turnEnds("batman", 1);
    await terminal("cyborg");
    // A Claude whose Stop hook said nothing (another version, a body cut short): unknown is never none.
    turnEnds("cyborg", null);
    await wait(3 * IDLE_STOP_DELAY_MS);
    expect(stopTerminal).not.toHaveBeenCalled();
  });

  it("while a subagent of Claude's own or a sub-agent it opened is at work", async () => {
    turnEnds("batman");
    subagentsStore.getState().set("batman", 1);
    await terminal("cyborg", { spawnedBy: "batman" });
    turnEnds("cyborg", 1);
    await wait(2 * IDLE_STOP_DELAY_MS);
    expect(stopTerminal).not.toHaveBeenCalled();
    subagentsStore.getState().set("batman", 0);
    await wait(2 * IDLE_STOP_DELAY_MS);
    // Its sub-agent, alive and not reported (idle or waiting), is still at work: its report must find it running.
    expect(stopTerminal).not.toHaveBeenCalled();
    nodesStore.getState().update("cyborg", { lastReport: { status: "done", summary: "done" } });
    await pastDelay();
    expect(stopTerminal).toHaveBeenCalledExactlyOnceWith("batman");
  });

  it("after a turn that ended with no Stop (an Esc, an API error): the turn before's count no longer holds", async () => {
    turnEnds("batman", 0);
    // A new turn clears the count (Rust's \`background_change\`): a shell it starts may run on after an Esc.
    agentActivityStore.getState().apply({ nodeId: "batman", activity: "working", since: Date.now() });
    backgroundTasksStore.getState().set("batman", null);
    await wait(1000);
    turnEnds("batman", null);
    await wait(3 * IDLE_STOP_DELAY_MS);
    expect(stopTerminal).not.toHaveBeenCalled();
  });

  it("while it works, waits for the user, or has left its terminal", async () => {
    agentActivityStore.getState().apply({ nodeId: "batman", activity: "working", since: Date.now() });
    backgroundTasksStore.getState().set("batman", 0);
    await terminal("cyborg");
    agentActivityStore.getState().apply({ nodeId: "cyborg", activity: "waiting", since: Date.now() });
    backgroundTasksStore.getState().set("cyborg", 0);
    await terminal("flash");
    agentActivityStore.getState().apply({ nodeId: "flash", activity: "idle", since: Date.now(), left: true });
    backgroundTasksStore.getState().set("flash", 0);
    await wait(3 * IDLE_STOP_DELAY_MS);
    expect(stopTerminal).not.toHaveBeenCalled();
  });

  it("while the user is at it: its keyboard, a touch or a key these ten minutes, a draft not sent", async () => {
    turnEnds("batman");
    vi.mocked(hasFocus).mockReturnValue(true);
    await pastDelay();
    vi.mocked(hasFocus).mockReturnValue(false);
    vi.mocked(touchedAgo).mockReturnValue(IDLE_STOP_DELAY_MS - 1);
    await wait(IDLE_SWEEP_MS);
    vi.mocked(touchedAgo).mockReturnValue(Infinity);
    vi.mocked(typedAgo).mockReturnValue(1000);
    await wait(IDLE_SWEEP_MS);
    vi.mocked(typedAgo).mockReturnValue(Infinity);
    vi.mocked(hasUnsentInput).mockReturnValue(true);
    await wait(IDLE_SWEEP_MS);
    vi.mocked(pendingEvents).mockReturnValue(["a line for it"]);
    vi.mocked(hasUnsentInput).mockReturnValue(false);
    await wait(IDLE_SWEEP_MS);
    expect(stopTerminal).not.toHaveBeenCalled();
    vi.mocked(pendingEvents).mockReturnValue([]);
    await wait(IDLE_SWEEP_MS);
    expect(stopTerminal).toHaveBeenCalledWith("batman");
  });

  it("when it is not a Claude that resumes its own conversation, a Manager, the Decider, a role, Remote Control or a one-shot", async () => {
    nodesStore.setState({ nodes: {} });
    const kinds: [string, Partial<TerminalPayload>][] = [
      ["codex", { agent: "codex" }],
      ["shell", { agent: "shell" }],
      ["handmade", { fromShell: true }],
      ["oneshot", { oneShot: true }],
      ["remote", { remoteControl: true }],
      ["manager", { role: MANAGER_ROLE }],
      ["marked-manager", { coordinator: true }],
      ["decider", { decider: true }],
      ["fresh", { sessionId: undefined }],
    ];
    for (const [id, extra] of kinds) {
      await terminal(id, extra);
      turnEnds(id);
    }
    await wait(2 * IDLE_STOP_DELAY_MS);
    for (const [id] of kinds) expect(idleDue(id), id).toBe(false);
    expect(stopTerminal).not.toHaveBeenCalled();
  });

  it("when a mission under way counts on it, or a running loop types into it", async () => {
    await nodesStore.getState().create("fleet", { workspaceId: "w1", kind: "fleet", payload: { name: "Fleet", mission: { state: "en_cours", members: [{ nodeId: "batman" }] } } as never });
    await terminal("cyborg");
    loops.loops = [{ id: "l1", targets: ["cyborg"] }];
    loops.runtime = { l1: { running: true } };
    turnEnds("batman");
    turnEnds("cyborg");
    await wait(2 * IDLE_STOP_DELAY_MS);
    expect(stopTerminal).not.toHaveBeenCalled();
    loops.runtime = { l1: { running: false } };
    await wait(IDLE_SWEEP_MS);
    expect(stopTerminal).toHaveBeenCalledExactlyOnceWith("cyborg");
  });

  it("when Stop idle agents is off", async () => {
    subagentSettingsStore.setState({ stopIdle: false });
    turnEnds("batman");
    await wait(3 * IDLE_STOP_DELAY_MS);
    expect(stopTerminal).not.toHaveBeenCalled();
    subagentSettingsStore.setState({ stopIdle: true });
    await wait(IDLE_SWEEP_MS);
    expect(stopTerminal).toHaveBeenCalledWith("batman");
  });

  it("and never the Decider, which manages the autonomous agents", async () => {
    await terminal("judge", { decider: true });
    turnEnds("judge");
    await pastDelay();
    expect(stopTerminal).not.toHaveBeenCalledWith("judge");
  });
});
