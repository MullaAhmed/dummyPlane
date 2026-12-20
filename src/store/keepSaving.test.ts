import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ toastError: vi.fn(), dismiss: vi.fn(), saveNode: vi.fn() }));
vi.mock("@/lib/errorToast", () => ({ toastError: mocks.toastError }));
vi.mock("sonner", () => ({ toast: { dismiss: mocks.dismiss } }));
vi.mock("@/ipc/db", () => ({ saveNode: mocks.saveNode }));

let saving: typeof import("./keepSaving");

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetAllMocks();
  vi.resetModules();
  saving = await import("./keepSaving");
});

const full = () => Promise.reject(new Error("database or disk is full"));

describe("what could not be saved", () => {
  it("is tried again after 5 s and then every 30 s, under one notice, until it lands", async () => {
    const write = vi.fn(full);
    const other = vi.fn(full);
    await saving.keepSaving("a", write);
    await saving.keepSaving("b", other);
    expect(mocks.toastError).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(4_999);
    expect(write).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(write).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(29_999);
    expect(write).toHaveBeenCalledTimes(2);
    write.mockImplementation(() => Promise.resolve() as Promise<never>);
    await vi.advanceTimersByTimeAsync(1);
    expect(write).toHaveBeenCalledTimes(3);
    expect(mocks.dismiss).not.toHaveBeenCalled();
    other.mockImplementation(() => Promise.resolve() as Promise<never>);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(mocks.dismiss).toHaveBeenCalledExactlyOnceWith("save-failed");
    await vi.advanceTimersByTimeAsync(120_000);
    expect(write).toHaveBeenCalledTimes(3);
    expect(mocks.toastError).toHaveBeenCalledTimes(1);
  });

  it("is the last state only, and a failure after all was saved is told anew", async () => {
    const old = vi.fn(full);
    const last = vi.fn(() => Promise.resolve());
    await saving.keepSaving("a", old);
    await saving.keepSaving("a", last);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(old).toHaveBeenCalledTimes(1);
    expect(last).toHaveBeenCalledTimes(1);
    await saving.keepSaving("a", full);
    expect(mocks.toastError).toHaveBeenCalledTimes(2);
  });

  it("is written before the window closes, and let go of when its card is", async () => {
    const write = vi.fn(full);
    await saving.keepSaving("a", write);
    await saving.saveWhatWaits();
    expect(write).toHaveBeenCalledTimes(2);
    saving.forgetSaving("a");
    await vi.advanceTimersByTimeAsync(120_000);
    expect(write).toHaveBeenCalledTimes(2);
    expect(mocks.dismiss).toHaveBeenCalled();
  });

  it("saves a card's last payload once there is room again", async () => {
    const { createNodesStore } = await import("./nodes");
    const { store } = createNodesStore();
    mocks.saveNode.mockResolvedValue(undefined);
    await store.getState().create("n1", { workspaceId: "w1", kind: "note", payload: { text: "one" } } as never);
    mocks.saveNode.mockRejectedValue(new Error("database or disk is full"));
    store.getState().update("n1", { text: "two" } as never);
    await vi.advanceTimersByTimeAsync(600);
    store.getState().update("n1", { text: "three" } as never);
    await vi.advanceTimersByTimeAsync(600);
    mocks.saveNode.mockReset().mockResolvedValue(undefined);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(mocks.saveNode).toHaveBeenCalledExactlyOnceWith("n1", "w1", "note", JSON.stringify({ text: "three" }));
    expect(mocks.toastError).toHaveBeenCalledTimes(1);
  });
});
