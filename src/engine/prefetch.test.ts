import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ enginePrefetch: vi.fn(), logInfo: vi.fn() }));
vi.mock("@/ipc/engine", () => ({ enginePrefetch: mocks.enginePrefetch }));
vi.mock("@/app/log", () => ({ logInfo: mocks.logInfo }));

import { forgetEnginePrefetch, installEnginePrefetch, RETRY, SETTLE } from "./prefetch";

describe("the engine fetched ahead", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mocks.enginePrefetch.mockReset();
    mocks.logInfo.mockReset();
    forgetEnginePrefetch();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("waits for the app to settle, then asks once", async () => {
    mocks.enginePrefetch.mockResolvedValue("got");
    installEnginePrefetch();
    installEnginePrefetch();
    await vi.advanceTimersByTimeAsync(SETTLE - 1);
    expect(mocks.enginePrefetch).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(mocks.enginePrefetch).toHaveBeenCalledTimes(1);
    // It is there: nothing is asked again.
    await vi.advanceTimersByTimeAsync(RETRY[RETRY.length - 1] * 2);
    expect(mocks.enginePrefetch).toHaveBeenCalledTimes(1);
  });

  it.each(["here", "busy", "removed", "pointed"])("does not ask again when it ends in %s", async (outcome) => {
    mocks.enginePrefetch.mockResolvedValue(outcome);
    installEnginePrefetch();
    await vi.advanceTimersByTimeAsync(SETTLE + RETRY[RETRY.length - 1] * 2);
    expect(mocks.enginePrefetch).toHaveBeenCalledTimes(1);
  });

  it("stays quiet when it fails, and tries again later, a few times", async () => {
    mocks.enginePrefetch.mockRejectedValue("engine-fetch: offline");
    installEnginePrefetch();
    await vi.advanceTimersByTimeAsync(SETTLE);
    expect(mocks.enginePrefetch).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(RETRY[0]);
    expect(mocks.enginePrefetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(RETRY[1]);
    expect(mocks.enginePrefetch).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(RETRY.reduce((a, b) => a + b, 0) * 3);
    // The first try and one for each wait: no more.
    expect(mocks.enginePrefetch).toHaveBeenCalledTimes(1 + RETRY.length);
    expect(mocks.logInfo).toHaveBeenCalledWith(expect.stringContaining("engine-fetch: offline"));
  });

  it("waits out a metered connection, then gets it", async () => {
    mocks.enginePrefetch.mockResolvedValueOnce("metered").mockResolvedValueOnce("got");
    installEnginePrefetch();
    await vi.advanceTimersByTimeAsync(SETTLE + RETRY[0]);
    expect(mocks.enginePrefetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(RETRY[RETRY.length - 1] * 2);
    expect(mocks.enginePrefetch).toHaveBeenCalledTimes(2);
  });
});
