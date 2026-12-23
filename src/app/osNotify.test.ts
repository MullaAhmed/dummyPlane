import { beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { nativeNotificationsStore } from "./nativeNotifications";
import { notifyPerson, onNotificationClick, osNotifyStore, resetShown, withdraw, withdrawFor } from "./osNotify";

const win = vi.hoisted(() => ({
  isFocused: vi.fn(() => Promise.resolve(false)),
  requestUserAttention: vi.fn(() => Promise.resolve()),
}));
vi.mock("@tauri-apps/api/window", () => ({ getCurrentWindow: () => win, UserAttentionType: { Critical: 1, Informational: 2 } }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(() => Promise.resolve()) }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(() => Promise.resolve(() => undefined)) }));

const calls = (command: string) => vi.mocked(invoke).mock.calls.filter(([name]) => name === command).map(([, args]) => args as { tag: string; title?: string; body?: string });
const notice = (extra: Partial<Parameters<typeof notifyPerson>[0]> = {}) => ({ tag: "wait:batman:1", nodeId: "batman", title: "Batman · Waiting", body: "Has a question for you", ...extra });
const settled = () => new Promise((resolve) => setTimeout(resolve));

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(invoke).mockReset();
  vi.mocked(invoke).mockResolvedValue(undefined);
  vi.mocked(listen).mockReset();
  vi.mocked(listen).mockResolvedValue(() => undefined);
  win.isFocused.mockResolvedValue(false);
  win.requestUserAttention.mockResolvedValue(undefined);
  nativeNotificationsStore.setState({ enabled: true });
  osNotifyStore.setState({ state: null, refused: null });
  resetShown();
});

describe("notifyPerson", () => {
  it("sends the tag, title and body to Rust when the switch is on and the window is behind, and answers true", async () => {
    await expect(notifyPerson(notice())).resolves.toBe(true);
    expect(invoke).toHaveBeenCalledExactlyOnceWith("toast_show", { tag: "wait:batman:1", title: "Batman · Waiting", body: "Has a question for you" });
  });

  it("sends nothing when the switch is off, and answers false", async () => {
    nativeNotificationsStore.setState({ enabled: false });
    await expect(notifyPerson(notice({ calls: true }))).resolves.toBe(false);
    expect(invoke).not.toHaveBeenCalled();
    expect(win.requestUserAttention).not.toHaveBeenCalled();
  });

  it("sends nothing when the window is in front, and answers false", async () => {
    win.isFocused.mockResolvedValue(true);
    await expect(notifyPerson(notice({ calls: true }))).resolves.toBe(false);
    expect(invoke).not.toHaveBeenCalled();
    expect(win.requestUserAttention).not.toHaveBeenCalled();
  });

  it("counts a window it cannot read as in front", async () => {
    win.isFocused.mockRejectedValue(new Error("no window"));
    await expect(notifyPerson(notice())).resolves.toBe(false);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("a notice that calls flashes the taskbar, critically", async () => {
    await notifyPerson(notice({ calls: true }));
    expect(win.requestUserAttention).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("a notice that only tells does not flash", async () => {
    await notifyPerson(notice());
    await notifyPerson(notice({ tag: "finish:batman:2", calls: false }));
    expect(win.requestUserAttention).not.toHaveBeenCalled();
    expect(calls("toast_show")).toHaveLength(2);
  });

  it("a flash that fails is logged and the notification still goes", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    win.requestUserAttention.mockRejectedValue(new Error("no taskbar"));
    await expect(notifyPerson(notice({ calls: true }))).resolves.toBe(true);
    await settled();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("a notification Windows refuses is kept as refused, in Windows' words, and answers false", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.mocked(invoke).mockRejectedValue("disabledForApplication");
    await expect(notifyPerson(notice())).resolves.toBe(false);
    expect(osNotifyStore.getState().refused).toBe("disabledForApplication");
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("an Error's message is kept as the reason", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.mocked(invoke).mockRejectedValue(new Error("no registration"));
    await notifyPerson(notice());
    expect(osNotifyStore.getState().refused).toBe("no registration");
    warn.mockRestore();
  });

  it("a notification refused is not known afterwards: it cannot be withdrawn nor clicked", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.mocked(invoke).mockRejectedValueOnce("disabledForApplication");
    await notifyPerson(notice());
    withdraw("wait:batman:1");
    expect(calls("toast_remove")).toEqual([]);
    warn.mockRestore();
  });

  it("clears the refusal once one goes out", async () => {
    osNotifyStore.setState({ refused: "disabledForApplication" });
    await expect(notifyPerson(notice())).resolves.toBe(true);
    expect(osNotifyStore.getState().refused).toBeNull();
  });
});

describe("withdraw", () => {
  it("removes a tag it showed, once", async () => {
    await notifyPerson(notice());
    withdraw("wait:batman:1");
    withdraw("wait:batman:1");
    expect(calls("toast_remove")).toEqual([{ tag: "wait:batman:1" }]);
  });

  it("removes nothing it did not show", () => {
    withdraw("wait:batman:1");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("removes nothing when the switch was off, so nothing was shown", async () => {
    nativeNotificationsStore.setState({ enabled: false });
    await notifyPerson(notice());
    withdraw("wait:batman:1");
    expect(invoke).not.toHaveBeenCalled();
  });

  it("a removal that fails is logged, not thrown", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    await notifyPerson(notice());
    vi.mocked(invoke).mockRejectedValueOnce("gone");
    expect(() => withdraw("wait:batman:1")).not.toThrow();
    await settled();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe("withdrawFor", () => {
  it("removes the tags of one node that start with the prefix, and no other", async () => {
    await notifyPerson(notice({ tag: "wait:batman:1" }));
    await notifyPerson(notice({ tag: "stuck:batman:2" }));
    await notifyPerson(notice({ tag: "wait:robin:3", nodeId: "robin" }));
    await notifyPerson(notice({ tag: "finish:batman:4", finished: true }));
    withdrawFor("batman", "wait:");
    expect(calls("toast_remove")).toEqual([{ tag: "wait:batman:1" }]);
    withdrawFor("batman", "stuck:");
    expect(calls("toast_remove")).toEqual([{ tag: "wait:batman:1" }, { tag: "stuck:batman:2" }]);
  });

  it("removes several of the same kind", async () => {
    await notifyPerson(notice({ tag: "ask:batman:1" }));
    await notifyPerson(notice({ tag: "ask:batman:2" }));
    withdrawFor("batman", "ask:");
    expect(calls("toast_remove").map((c) => c.tag)).toEqual(["ask:batman:1", "ask:batman:2"]);
  });
});

describe("onNotificationClick", () => {
  /** What Rust sends for a click on the notification `tag`. */
  const activate = async (tag: string) => {
    const handler = vi.mocked(listen).mock.calls[0][1] as unknown as (event: { payload: string }) => void;
    handler({ payload: tag });
    await settled();
  };

  it("listens to toast-activated", () => {
    onNotificationClick(() => undefined);
    expect(listen).toHaveBeenCalledExactlyOnceWith("toast-activated", expect.any(Function));
  });

  it("answers what the notification was about, once", async () => {
    const onClick = vi.fn();
    await notifyPerson(notice({ tag: "finish:batman:4", finished: true }));
    onNotificationClick(onClick);
    await activate("finish:batman:4");
    await activate("finish:batman:4");
    expect(onClick).toHaveBeenCalledExactlyOnceWith({ nodeId: "batman", finished: true });
  });

  it("a wait's click says no finished", async () => {
    const onClick = vi.fn();
    await notifyPerson(notice());
    onNotificationClick(onClick);
    await activate("wait:batman:1");
    expect(onClick).toHaveBeenCalledExactlyOnceWith({ nodeId: "batman" });
  });

  it("does nothing for a tag it did not show", async () => {
    const onClick = vi.fn();
    onNotificationClick(onClick);
    await activate("wait:ghost:9");
    expect(onClick).not.toHaveBeenCalled();
  });

  it("does nothing for a notification already withdrawn", async () => {
    const onClick = vi.fn();
    await notifyPerson(notice());
    withdraw("wait:batman:1");
    onNotificationClick(onClick);
    await activate("wait:batman:1");
    expect(onClick).not.toHaveBeenCalled();
  });

  it("stops listening when asked", async () => {
    const stop = vi.fn();
    vi.mocked(listen).mockResolvedValue(stop);
    onNotificationClick(() => undefined)();
    await settled();
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it("logs a listener that cannot be set up, and its stop does nothing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.mocked(listen).mockRejectedValue(new Error("no events"));
    const stop = onNotificationClick(() => undefined);
    await settled();
    expect(warn).toHaveBeenCalled();
    expect(() => stop()).not.toThrow();
    warn.mockRestore();
  });
});
