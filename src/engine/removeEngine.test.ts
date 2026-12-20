import { beforeEach, describe, expect, it, vi } from "vitest";
import { connectEngine } from "./client";
import type { EngineConnection } from "./connection";
import { engineGetting } from "./getting";
import { engineLink } from "./link";
import { EngineBusy, removeEngine } from "./removeEngine";
import { shellStore } from "./roster";

const order = vi.hoisted(() => [] as string[]);
const running = vi.hoisted(() => vi.fn(async (): Promise<{ url: string; token: string } | null> => null));
vi.mock("@/ipc/removeEngine", () => ({
  engineRunning: running,
  engineRemoveDownloads: async () => (order.push("removed"), ["C:/left"]),
}));
vi.mock("./client", () => ({ connectEngine: vi.fn() }));

/** An engine whose list holds `threads`. */
function engine(threads: object[]) {
  const connection = {
    closed: false,
    close: vi.fn(),
    stream: (_tag: string, _payload: unknown, onValue: (value: unknown) => void) => {
      queueMicrotask(() => onValue({ kind: "snapshot", snapshot: { snapshotSequence: 1, projects: [], threads } }));
      return { done: new Promise<void>(() => {}), cancel: () => {} };
    },
  };
  vi.mocked(connectEngine).mockResolvedValue(connection as unknown as EngineConnection);
  running.mockResolvedValue({ url: "http://127.0.0.1:1", token: "t" });
  return connection;
}

const chat = (id: string, more: object = {}) => ({ id, projectId: "p", title: id, status: "idle", ...more });

describe("removing the engine", () => {
  beforeEach(() => {
    order.length = 0;
    running.mockReset().mockResolvedValue(null);
    engineGetting.setState({ now: null });
    vi.spyOn(engineLink, "release").mockImplementation(() => void order.push("released"));
  });

  it("is refused while a chat works or waits for an answer, and then nothing is touched", async () => {
    const connection = engine([chat("a"), chat("b", { status: "running" }), chat("c", { pendingRuntimeRequest: { id: "r", kind: "command" } })]);
    const refused = await removeEngine().catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(EngineBusy);
    expect(refused).toMatchObject({ chats: 2 });
    expect(order).toEqual([]);
    expect(connection.close).toHaveBeenCalled();
  });

  it("is refused while the engine is being downloaded, and when it cannot say which chats work", async () => {
    engineGetting.setState({ now: { step: "download", share: 0.5 } });
    await expect(removeEngine()).rejects.toThrow("engine-busy: 0");
    engineGetting.setState({ now: null });
    running.mockResolvedValue({ url: "http://127.0.0.1:1", token: "t" });
    vi.mocked(connectEngine).mockRejectedValue(new Error("no answer"));
    await expect(removeEngine()).rejects.toThrow("no answer");
    expect(order).toEqual([]);
  });

  it("lets the engine go before it removes it, and forgets the list", async () => {
    engine([chat("a")]);
    shellStore.setState({ shell: { ...shellStore.getState().shell, sequence: 4 } });
    expect(await removeEngine()).toEqual(["C:/left"]);
    expect(order).toEqual(["released", "removed"]);
    expect(shellStore.getState().shell.sequence).toBe(-1);
  });

  it("starts no engine to remove one that does not run", async () => {
    vi.mocked(connectEngine).mockClear();
    expect(await removeEngine()).toEqual(["C:/left"]);
    expect(connectEngine).not.toHaveBeenCalled();
    expect(order).toEqual(["released", "removed"]);
  });
});
