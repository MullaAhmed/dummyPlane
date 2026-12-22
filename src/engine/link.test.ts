import { afterEach, describe, expect, it, vi } from "vitest";

import type { EngineConnection } from "./connection";

const mocks = vi.hoisted(() => ({ ensureEngine: vi.fn(), engineCopyMissed: vi.fn(), engineStart: vi.fn(), toastError: vi.fn() }));
vi.mock("./engine", () => ({ ensureEngine: mocks.ensureEngine }));
vi.mock("@/ipc/engine", () => ({ engineCopyMissed: mocks.engineCopyMissed, engineStart: mocks.engineStart }));
vi.mock("@/lib/errorToast", () => ({ toastError: mocks.toastError }));

afterEach(() => vi.useRealTimers());

const connection = (answers: boolean) => {
  const close = vi.fn();
  const call = vi.fn(() => (answers ? Promise.resolve({}) : new Promise(() => {})));
  return { closed: false, close, call, onClose: () => () => {} } as unknown as EngineConnection & { close: typeof close; call: typeof call };
};

it("notices by itself a connection that looks open and no longer answers", async () => {
  vi.useFakeTimers();
  const dead = connection(false);
  const live = connection(true);
  mocks.ensureEngine.mockResolvedValueOnce(dead).mockResolvedValue(live);
  const { engineLink } = await import("./link");
  engineLink.want();
  await vi.advanceTimersByTimeAsync(0);
  expect(engineLink.connection).toBe(dead);
  // Nobody touches the window: the heartbeat asks, and the engine has ten seconds.
  await vi.advanceTimersByTimeAsync(40_000);
  expect(dead.close).toHaveBeenCalled();
  expect(engineLink.connection).toBe(live);
  // One that answers is kept.
  await vi.advanceTimersByTimeAsync(120_000);
  expect(live.call).toHaveBeenCalledWith("server.probe", {});
  expect(live.close).not.toHaveBeenCalled();
  expect(mocks.ensureEngine).toHaveBeenCalledTimes(2);
  // Let go of: nothing is asked any more.
  engineLink.release();
  const asked = live.call.mock.calls.length;
  await vi.advanceTimersByTimeAsync(120_000);
  expect(live.call.mock.calls.length).toBe(asked);
});

it("waits for the person on a database that stops the start, and says once that no copy was made", async () => {
  vi.useFakeTimers();
  vi.resetModules();
  mocks.ensureEngine.mockReset().mockRejectedValueOnce("engine-damaged: copy=none: hurt").mockResolvedValue(connection(true));
  mocks.engineCopyMissed.mockResolvedValue({ why: "room", detail: "3 MB free" });
  const { engineLink } = await import("./link");
  engineLink.want();
  await vi.advanceTimersByTimeAsync(120_000);
  expect(engineLink.link.phase).toBe("blocked");
  expect(mocks.ensureEngine).toHaveBeenCalledTimes(1);
  engineLink.retryNow();
  await vi.advanceTimersByTimeAsync(0);
  expect(mocks.toastError).toHaveBeenCalledExactlyOnceWith("No copy of your chats was made", { next: "There is not enough room on the disk", error: "3 MB free" });
  engineLink.release();
});

describe("warmEngine", () => {
  it("starts the engine while nothing links to it yet, and connects nothing", async () => {
    vi.resetModules();
    mocks.ensureEngine.mockReset();
    mocks.engineStart.mockReset().mockResolvedValue({});
    const { engineLink, warmEngine } = await import("./link");
    warmEngine();
    expect(mocks.engineStart).toHaveBeenCalledTimes(1);
    expect(mocks.ensureEngine).not.toHaveBeenCalled();
    expect(engineLink.link).toEqual({ phase: "off" });
  });

  it("leaves an engine a chat wants already to the link", async () => {
    vi.resetModules();
    mocks.ensureEngine.mockReset().mockReturnValue(new Promise(() => {}));
    mocks.engineStart.mockReset();
    const { engineLink, warmEngine } = await import("./link");
    engineLink.want();
    warmEngine();
    expect(mocks.engineStart).not.toHaveBeenCalled();
    engineLink.release();
  });

  it("says nothing of an engine this PC does not have: the card gets it once placed", async () => {
    vi.resetModules();
    mocks.engineStart.mockReset().mockRejectedValue(new Error("engine-absent: 188"));
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      const { warmEngine } = await import("./link");
      warmEngine();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });
});
