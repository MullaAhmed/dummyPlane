import { beforeEach, describe, expect, it, vi } from "vitest";
import { chatStore } from "./chatStore";
import { connectEngine } from "./client";
import type { EngineConnection } from "./connection";
import { engineGetting } from "./getting";
import { engineLink } from "./link";
import { atWork, EngineBusy, removeEngine } from "./removeEngine";
import { shellStore } from "./roster";

const order = vi.hoisted(() => [] as string[]);
const running = vi.hoisted(() => vi.fn(async (): Promise<{ url: string; token: string } | null> => null));
const remove = vi.hoisted(() => vi.fn(async (): Promise<string[]> => []));
vi.mock("@/ipc/removeEngine", () => ({ engineRunning: running, engineRemoveDownloads: remove, engineOnThisPc: vi.fn() }));
vi.mock("./client", () => ({ connectEngine: vi.fn() }));

/** A row of the real engine's list (2026-12-20): a chat at rest that left a dev server running. */
const DEV_SERVER = {
  id: "bg",
  title: "bg",
  status: "completed",
  activityRunStatus: null,
  pendingRuntimeRequest: null,
  pendingBackgroundTasks: [{ command: "node server.js", taskId: "bj90z192j", description: "Start dev server", kind: "command" }],
};
const chat = (id: string, more: object = {}) => ({ id, title: id, status: "idle", pendingRuntimeRequest: null, ...more });

/** An engine whose list holds `threads`, and `archived` beside it. */
function engine(threads: object[], archived: object[] = []) {
  const connection = {
    closed: false,
    close: vi.fn(),
    call: vi.fn(async () => ({ threads: archived })),
    stream: (_tag: string, _payload: unknown, onValue: (value: unknown) => void) => {
      queueMicrotask(() => onValue({ kind: "snapshot", snapshot: { snapshotSequence: 1, projects: [], threads } }));
      return { done: new Promise<void>(() => {}), cancel: () => {} };
    },
  };
  vi.mocked(connectEngine).mockResolvedValue(connection as unknown as EngineConnection);
  running.mockResolvedValue({ url: "http://127.0.0.1:1", token: "t" });
  return connection;
}

describe("what of the engine's chats still runs", () => {
  it("counts the chats that work or wait, and names the commands left behind", () => {
    const threads = [
      chat("rest"),
      chat("over", { status: "completed" }),
      chat("works", { status: "running" }),
      chat("behind", { status: "completed", activityRunStatus: "running" }),
      chat("asks", { pendingRuntimeRequest: { id: "r", kind: "command" } }),
      chat("helpers", { pendingBackgroundTasks: [{ kind: "subagent", taskId: "s" }] }),
      DEV_SERVER,
      chat("watch", { pendingBackgroundTasks: [{ kind: "monitor", taskId: "m1", description: "Watch the build" }] }),
    ];
    expect(atWork(threads)).toEqual({
      chats: 4,
      commands: [
        { chat: "bg", command: "node server.js" },
        { chat: "watch", command: "Watch the build" },
      ],
    });
  });
});

describe("removing the engine", () => {
  beforeEach(() => {
    order.length = 0;
    running.mockReset().mockResolvedValue(null);
    remove.mockReset().mockImplementation(async () => (order.push("removed"), ["C:/left"]));
    engineGetting.setState({ now: null });
    vi.spyOn(engineLink, "release").mockImplementation(() => void order.push("released"));
    vi.spyOn(engineLink, "want").mockImplementation(() => void order.push("wanted"));
  });

  it("is refused while a chat works or waits for an answer, with their number, and then nothing is touched", async () => {
    const connection = engine([chat("a"), chat("b", { status: "running" }), chat("c", { pendingRuntimeRequest: { id: "r", kind: "command" } })]);
    const refused = await removeEngine().catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(EngineBusy);
    expect(refused).toMatchObject({ chats: 2, commands: [] });
    expect(order).toEqual([]);
    expect(connection.close).toHaveBeenCalled();
  });

  it("is refused while a chat at rest has a command running, which it names, an archived chat's too", async () => {
    engine([DEV_SERVER]);
    await expect(removeEngine()).rejects.toMatchObject({ chats: 0, commands: [{ chat: "bg", command: "node server.js" }] });
    engine([], [DEV_SERVER]);
    await expect(removeEngine()).rejects.toMatchObject({ commands: [{ command: "node server.js" }] });
    expect(order).toEqual([]);
  });

  it("is refused while the engine is being downloaded, and when it cannot say what runs", async () => {
    engineGetting.setState({ now: { step: "download", share: 0.5 } });
    await expect(removeEngine()).rejects.toBeInstanceOf(EngineBusy);
    engineGetting.setState({ now: null });
    running.mockResolvedValue({ url: "http://127.0.0.1:1", token: "t" });
    vi.mocked(connectEngine).mockRejectedValue(new Error("no answer"));
    await expect(removeEngine()).rejects.toThrow("no answer");
    expect(order).toEqual([]);
  });

  it("says the command's own refusal the same way, and takes the engine up again", async () => {
    engine([chat("a")]);
    remove.mockRejectedValue('engine-busy: {"chats":1,"commands":[{"chat":"a","command":"node server.js"}]}');
    const refused = await removeEngine().catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(EngineBusy);
    expect(refused).toMatchObject({ chats: 1, commands: [{ chat: "a", command: "node server.js" }] });
    expect(order).toEqual(["released", "wanted"]);
  });

  it("lets the engine go before it removes it, and forgets the list", async () => {
    engine([chat("a")]);
    shellStore.setState({ shell: { ...shellStore.getState().shell, sequence: 4 } });
    expect(await removeEngine()).toEqual(["C:/left"]);
    expect(order).toEqual(["released", "removed"]);
    expect(shellStore.getState().shell.sequence).toBe(-1);
  });

  it("says of each open chat that the engine is removed, and of none when it stays", async () => {
    const links = () => Object.fromEntries(Object.entries(chatStore.getState().links).map(([node, link]) => [node, link.state]));
    chatStore.setState({ links: { n1: { state: "ready" }, n2: { state: "reconnecting" }, n3: { state: "gone" } } });
    engine([chat("a", { status: "running" })]);
    await expect(removeEngine()).rejects.toBeInstanceOf(EngineBusy);
    expect(links()).toEqual({ n1: "ready", n2: "reconnecting", n3: "gone" });
    running.mockResolvedValue(null);
    await removeEngine();
    expect(links()).toEqual({ n1: "removed", n2: "removed", n3: "gone" });
    chatStore.setState({ links: {} });
  });

  it("starts no engine to remove one that does not run", async () => {
    vi.mocked(connectEngine).mockClear();
    expect(await removeEngine()).toEqual(["C:/left"]);
    expect(connectEngine).not.toHaveBeenCalled();
    expect(order).toEqual(["released", "removed"]);
  });
});
