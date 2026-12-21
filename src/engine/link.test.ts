import { afterEach, expect, it, vi } from "vitest";

import type { EngineConnection } from "./connection";

const mocks = vi.hoisted(() => ({ ensureEngine: vi.fn(), engineCopyMissed: vi.fn(), toastError: vi.fn() }));
vi.mock("./engine", () => ({ ensureEngine: mocks.ensureEngine }));
vi.mock("@/ipc/engine", () => ({ engineCopyMissed: mocks.engineCopyMissed }));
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
