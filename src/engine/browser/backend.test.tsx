// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({ available: vi.fn(async () => ({ available: true })) }));
vi.mock("@/ipc/nativeBrowser", () => ({ nativeBrowserAvailable: world.available }));

import { backendStore, onWindows, refreshBackend, resetBackend, useNativeBackend } from "./backend";

const agent = (text: string) => vi.spyOn(navigator, "userAgent", "get").mockReturnValue(text);
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36";

beforeEach(() => {
  world.available.mockReset();
  world.available.mockResolvedValue({ available: true });
});
afterEach(() => {
  vi.restoreAllMocks();
  resetBackend();
});

describe("which browser a chat gets", () => {
  it("is the engine's on a system that is not Windows, and the app is never asked", async () => {
    agent(MAC);
    expect(onWindows()).toBe(false);
    expect(await refreshBackend()).toBe(false);
    expect(world.available).not.toHaveBeenCalled();
    expect(backendStore.getState().native).toBe(false);
  });

  it("is the built-in one on Windows when the app says it is there", async () => {
    agent(WINDOWS);
    expect(await refreshBackend()).toBe(true);
    expect(backendStore.getState().native).toBe(true);
  });

  it("is the engine's on Windows when the app says no (the runtime is missing, or the setting is off)", async () => {
    agent(WINDOWS);
    world.available.mockResolvedValue({ available: false, reason: "setting off" } as never);
    expect(await refreshBackend()).toBe(false);
    expect(backendStore.getState().native).toBe(false);
  });

  it("is the engine's when the app cannot answer", async () => {
    agent(WINDOWS);
    world.available.mockRejectedValue(new Error("no such command"));
    expect(await refreshBackend()).toBe(false);
  });

  it("follows the setting when it is asked again", async () => {
    agent(WINDOWS);
    expect(await refreshBackend()).toBe(true);
    world.available.mockResolvedValue({ available: false });
    expect(await refreshBackend()).toBe(false);
    expect(backendStore.getState().native).toBe(false);
  });

  it("lets an older answer, arriving late, change nothing", async () => {
    agent(WINDOWS);
    let late: (value: { available: boolean }) => void = () => {};
    world.available.mockImplementationOnce(() => new Promise((resolve) => (late = resolve)));
    const first = refreshBackend();
    world.available.mockResolvedValueOnce({ available: false });
    await refreshBackend();
    late({ available: true });
    await first;
    expect(backendStore.getState().native).toBe(false);
  });
});

describe("the hook", () => {
  const show = async () => {
    const seen: (boolean | null)[] = [];
    function Probe() {
      seen.push(useNativeBackend());
      return null;
    }
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(<Probe />));
    await act(async () => {});
    return { seen, root };
  };

  it("is null while Windows is being asked, then the answer", async () => {
    agent(WINDOWS);
    resetBackend();
    const { seen, root } = await show();
    expect(seen[0]).toBeNull();
    expect(seen[seen.length - 1]).toBe(true);
    expect(world.available).toHaveBeenCalledTimes(1);
    await act(async () => root.unmount());
  });

  it("is false at once off Windows", async () => {
    agent(MAC);
    resetBackend();
    const { seen, root } = await show();
    expect(seen).toEqual([false]);
    await act(async () => root.unmount());
  });
});
