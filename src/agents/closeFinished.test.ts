// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { mockIPC } from "@tauri-apps/api/mocks";
import { canvasStore } from "@/canvas/canvasStore";
import { chatStore } from "@/engine/chatStore";
import { emptyChat, type ChatRun, type ChatState } from "@/engine/reducer";
import { readThreadSession } from "@/engine/threadSession";
import { loopsStore } from "@/loops/live";
import { MANAGER_ROLE } from "@/ipc/pty";
import { NEW_MISSION } from "@/mission/mission";
import { clearDraft, trackInput } from "@/nodes/terminal/draft";
import type { TerminalPayload } from "@/nodes/types";
import { agentActivityStore } from "@/store/agentActivity";
import { backgroundTasksStore } from "@/store/backgroundTasks";
import { nodesStore } from "@/store/nodes";
import { subagentsStore } from "@/store/subagents";
import { terminalStatusStore } from "@/store/terminalStatus";
import { uiStore } from "@/store/ui";
import { removeNodes } from "./nodeRemoval";
import { closeFinished, finishedAgent, finishedAgents } from "./closeFinished";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/engine/sessions", async (original) => ({ ...(await original<typeof import("@/engine/sessions")>()), connected: async () => ({}) }));
vi.mock("./nodeRemoval", async (original) => ({ ...(await original<typeof import("./nodeRemoval")>()), removeNodes: vi.fn(() => null) }));
vi.mock("@/engine/threadSession", async (original) => ({ ...(await original<typeof import("@/engine/threadSession")>()), readThreadSession: vi.fn() }));

const background = (count: number) => ({ sessionId: "s", rewound: false, background: count });
const run = (over: Partial<ChatRun> = {}): ChatRun => ({ id: "r1", ordinal: 1, status: "completed", begun: true, ...over });
const chat = (over: Partial<ChatState> = {}): ChatState => ({ ...emptyChat, launched: true, runs: { r1: run() }, ...over });
const rest = (id: string) => {
  terminalStatusStore.getState().set(id, { state: "running" });
  agentActivityStore.setState((s) => ({ activities: { ...s.activities, [id]: { activity: "idle", since: 1 } } }) as never);
};
const payload = (over: Partial<TerminalPayload> = {}): TerminalPayload => ({ title: "", name: "Cyborg", agent: "claude", cwd: "C:/api", shell: "default", command: "", ...over }) as TerminalPayload;

/** A chat whose one turn is over, with nothing behind it. */
async function finishedChat(id: string, over: Partial<TerminalPayload> = {}) {
  await nodesStore.getState().create(id, { workspaceId: "w1", kind: "terminal", payload: payload({ name: id, engine: { threadId: `t-${id}`, model: "m", launched: true }, ...over }) });
  chatStore.setState((s) => ({ links: { ...s.links, [id]: { state: "ready" } }, chats: { ...s.chats, [id]: chat() } }) as never);
  rest(id);
}

beforeEach(async () => {
  mockIPC(() => undefined);
  nodesStore.setState({ nodes: {} });
  chatStore.setState({ links: {}, chats: {}, drafts: {}, files: {}, outbox: {} });
  backgroundTasksStore.setState({ sessions: {} });
  subagentsStore.setState({ running: {} });
  loopsStore.setState({ loops: [], runtime: {} } as never);
  uiStore.getState().setClosing(null);
  clearDraft("a");
  vi.mocked(readThreadSession).mockReset().mockResolvedValue(background(0));
  await finishedChat("a");
});

const change = (over: Partial<TerminalPayload>) => nodesStore.getState().update("a", over);
const talk = (over: Partial<ChatState>) => chatStore.setState((s) => ({ chats: { ...s.chats, a: chat(over) } }));
const fleetWith = (mission: object) => nodesStore.getState().create("f", { workspaceId: "w1", kind: "fleet", payload: { name: "Fleet", mission: { ...NEW_MISSION, state: "en_cours", ...mission } } as never });

describe("finishedAgent", () => {
  it("is a chat whose turn is over, with nothing behind it", () => {
    expect(finishedAgent("a")).toBe(true);
  });

  it("is a sub-agent that reported done", () => {
    change({ spawnedBy: "p", lastReport: { status: "done", summary: "" } });
    expect(finishedAgent("a")).toBe(true);
  });

  it.each<[string, () => unknown]>([
    ["at work", () => talk({ runs: { r1: run({ status: "running" }) } })],
    ["at work by its activity", () => agentActivityStore.setState({ activities: { a: { activity: "working", since: 1 } } } as never)],
    ["waiting for an answer", () => agentActivityStore.setState({ activities: { a: { activity: "waiting", since: 1 } } } as never)],
    ["ended its turn on a question to the person", () => talk({ entries: [{ kind: "message", id: "m", role: "assistant", text: "It is ready. Want me to deploy it?" }] as never })],
    ["its last turn failed", () => talk({ runs: { r1: run({ status: "failed" }) } })],
    ["stopped half-way", () => talk({ runs: { r1: run({ status: "interrupted" }) } })],
    ["reported failed", () => change({ spawnedBy: "p", lastReport: { status: "failed", summary: "" } })],
    ["reported blocked", () => change({ spawnedBy: "p", lastReport: { status: "blocked", summary: "" } })],
    ["a sub-agent that has not reported", () => change({ spawnedBy: "p" })],
    ["new: nothing asked of it yet", () => talk({ runs: {} })],
    ["unsent words in its field", () => chatStore.getState().setDraft("a", "and then")],
    ["a file attached, not sent", () => chatStore.setState({ files: { a: [{}] } } as never)],
    ["a message on its way", () => chatStore.setState({ outbox: { a: { sent: [{ state: "waiting" }] } } } as never)],
    ["a queued message", () => talk({ runs: { r1: run(), r2: run({ id: "r2", ordinal: 2, status: "queued", begun: false }) } })],
    ["a queued message held", () => talk({ runs: { r1: run(), r2: run({ id: "r2", ordinal: 2, status: "queued", begun: false, held: true }) } })],
    ["a sub-agent of its session at work", () => subagentsStore.getState().set("a", 1)],
    ["background work its last turn told of", () => backgroundTasksStore.getState().set("a", 1)],
    ["the engine out of reach", () => chatStore.setState({ links: { a: { state: "lost" } } } as never)],
    ["a loop's target", () => loopsStore.setState({ loops: [{ id: "l", targets: ["a"] }], runtime: { l: { running: true } } } as never)],
    ["the Decider", () => change({ decider: true })],
    ["marked a Manager", () => change({ coordinator: true })],
    ["a mission's Manager", () => change({ role: MANAGER_ROLE, fleet: "f" })],
    ["named the Manager by its mission", () => fleetWith({ manager: "a" })],
    ["an agent of a mission", () => fleetWith({ members: [{ nodeId: "a" }] })],
    ["a sub-agent of its own at work", async () => {
      await nodesStore.getState().create("child", { workspaceId: "w1", kind: "terminal", payload: payload({ spawnedBy: "a" }) });
      terminalStatusStore.getState().set("child", { state: "running" });
      agentActivityStore.setState((s) => ({ activities: { ...s.activities, child: { activity: "working", since: 1 } } }) as never);
    }],
    ["a plain shell of the person's", () => change({ engine: undefined, agent: "shell" })],
    ["a terminal of the person's, at rest", () => change({ engine: undefined })],
    ["a terminal with unsent words, however old", () => {
      change({ engine: undefined, spawnedBy: "p", lastReport: { status: "done", summary: "" } });
      trackInput("a", "half a sentence", 1);
    }],
    ["closed already", () => nodesStore.getState().close("a")],
  ])("never one that is, or has: %s", async (_why, set) => {
    await set();
    expect(finishedAgent("a")).toBe(false);
  });

  it("is a terminal of a sub-agent that reported done", () => {
    change({ engine: undefined, spawnedBy: "p", lastReport: { status: "done", summary: "" } });
    expect(finishedAgent("a")).toBe(true);
  });

  it("is never a Fleet", async () => {
    await fleetWith({});
    expect(finishedAgent("f")).toBe(false);
  });
});

describe("closeFinished", () => {
  beforeEach(async () => {
    await finishedChat("b");
    canvasStore.setState({ nodeIds: ["a", "b"] });
  });

  it("asks once, for all of the canvas on screen", async () => {
    await finishedChat("elsewhere");
    expect(finishedAgents()).toEqual(["a", "b"]);
    expect(await closeFinished()).toBe(true);
    expect(uiStore.getState().closing).toMatchObject({ agents: ["a", "b"], remove: ["a", "b"], finished: { kept: [] } });
  });

  it.each<[string, () => Promise<never> | Promise<ReturnType<typeof background>>]>([
    ["the engine still counts background work for it", async () => background(1)],
    ["the engine does not say", async () => Promise.reject(new Error("gone"))],
  ])("leaves one open, named, when %s", async (_why, answer) => {
    vi.mocked(readThreadSession).mockImplementation(async (_connection, threadId) => (threadId === "t-a" ? answer() : background(0)));
    expect(await closeFinished()).toBe(true);
    expect(uiStore.getState().closing).toMatchObject({ agents: ["b"], finished: { kept: ["a"] } });
  });

  it("closes, once confirmed, only those still finished, in one step", async () => {
    await closeFinished();
    // One was written to while the question stood.
    chatStore.getState().setDraft("b", "one more thing");
    uiStore.getState().closing!.finished!.close();
    expect(removeNodes).toHaveBeenCalledExactlyOnceWith("w1", ["a"]);
  });

  it("asks nothing when none may close", async () => {
    vi.mocked(readThreadSession).mockResolvedValue(background(1));
    expect(await closeFinished()).toBe(false);
    expect(uiStore.getState().closing).toBeNull();
  });
});
