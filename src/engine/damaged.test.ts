import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ engineRestoreCopy: vi.fn(), engineBeginAnew: vi.fn(), retryNow: vi.fn() }));
vi.mock("@/ipc/engine", () => ({ engineRestoreCopy: mocks.engineRestoreCopy, engineBeginAnew: mocks.engineBeginAnew }));
vi.mock("./link", () => ({ engineLink: { retryNow: mocks.retryNow } }));

import { beginAnew, bringBackCopy, damagedOf } from "./damaged";

beforeEach(() => vi.resetAllMocks());

describe("a start the chats' database stopped", () => {
  it("says when the copy on offer is from, or that there is none", () => {
    expect(damagedOf("engine-damaged: copy=1797775687443: the chats' database is gone, empty or damaged (C:/x)")).toEqual({ copyAt: 1797775687443, detail: "the chats' database is gone, empty or damaged (C:/x)" });
    expect(damagedOf(new Error("engine-damaged: copy=none: The T3 Code database at x is damaged"))).toEqual({ copyAt: null, detail: "The engine database at x is damaged" });
    expect(damagedOf("engine-failed: no free port")).toBeNull();
  });

  it("is answered by the person, and the link tries again whether it worked or not", async () => {
    await bringBackCopy();
    expect(mocks.engineRestoreCopy).toHaveBeenCalledOnce();
    expect(mocks.engineBeginAnew).not.toHaveBeenCalled();
    mocks.engineBeginAnew.mockRejectedValue("engine-failed: the chats' database was not changed: in use");
    await expect(beginAnew()).rejects.toBe("engine-failed: the chats' database was not changed: in use");
    expect(mocks.retryNow).toHaveBeenCalledTimes(2);
  });
});
