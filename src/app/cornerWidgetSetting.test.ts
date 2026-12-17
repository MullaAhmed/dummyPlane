import { beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "sonner";
import { getSetting, setSetting } from "@/ipc/db";
import { widgetSetEnabled } from "@/ipc/widget";
import { errorToasts } from "@/lib/errorToast.testkit";
import { readSource } from "@/theme/cssBlocks";
import { cornerWidgetStore, loadCornerWidget, setCornerWidget } from "./cornerWidgetSetting";

vi.mock("sonner", () => ({ toast: { error: vi.fn() } }));
vi.mock("@/ipc/db", () => ({ getSetting: vi.fn(), setSetting: vi.fn(() => Promise.resolve()) }));
vi.mock("@/ipc/widget", () => ({ widgetSetEnabled: vi.fn(() => Promise.resolve()) }));

const enabled = () => cornerWidgetStore.getState().enabled;

beforeEach(() => {
  vi.clearAllMocks();
  cornerWidgetStore.setState({ enabled: true });
});

describe('the "Corner widget while minimized" setting', () => {
  it("is on until it is turned off, and Rust is told at boot", async () => {
    vi.mocked(getSetting).mockResolvedValue(undefined as never);
    await loadCornerWidget();
    expect(enabled()).toBe(true);
    expect(widgetSetEnabled).toHaveBeenCalledWith(true);
  });

  it("stays off after a restart", async () => {
    vi.mocked(getSetting).mockResolvedValue(false as never);
    await loadCornerWidget();
    expect(enabled()).toBe(false);
    expect(widgetSetEnabled).toHaveBeenCalledWith(false);
  });

  it("stays on when the setting cannot be read", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.mocked(getSetting).mockRejectedValue(new Error("locked"));
    await loadCornerWidget();
    expect(enabled()).toBe(true);
    warn.mockRestore();
  });

  it("saves the choice and tells Rust at once", async () => {
    await setCornerWidget(false);
    expect(enabled()).toBe(false);
    expect(widgetSetEnabled).toHaveBeenCalledWith(false);
    expect(setSetting).toHaveBeenCalledWith("notifications.cornerWidget", false);
  });

  it("applies the choice for the session and says so when it cannot be saved", async () => {
    vi.mocked(setSetting).mockRejectedValue(new Error("disk full"));
    await setCornerWidget(false);
    expect(enabled()).toBe(false);
    expect(errorToasts(vi.mocked(toast.error))).toEqual([{ title: "Could not save the setting", description: expect.stringContaining("It applies until dummyPlane restarts") }]);
  });

  it("only logs when Rust cannot be told: the widget is an extra", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    vi.mocked(setSetting).mockResolvedValue(undefined as never);
    vi.mocked(widgetSetEnabled).mockRejectedValue(new Error("no window"));
    await setCornerWidget(false);
    expect(toast.error).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("is on the Settings page, under Alerts", () => {
    expect(readSource("settings/sections/AlertsSection.tsx")).toContain("setCornerWidget(on === true)");
  });
});
