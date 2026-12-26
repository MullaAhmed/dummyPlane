// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { nativeNotificationsStore } from "@/app/nativeNotifications";
import { messages } from "@/i18n";
import { settingsMessages } from "../messages";
import { healthLine, NotificationHealth } from "./NotificationHealth";

const t = messages(settingsMessages).windowsNotifications;
const state = (setting: string, registered = true) => ({ appId: "dev.dummyplane.app", registered, setting });

describe("what Settings says of Windows notifications", () => {
  it("says Windows shows them, with Do not disturb's part, when all is well", () => {
    expect(healthLine(t, state("enabled"), null)).toEqual({ text: t.ok, trouble: false });
  });

  it("says plainly where Windows has them off", () => {
    expect(healthLine(t, state("disabledForApplication"), null)).toEqual({ text: t.disabledForApplication, trouble: true });
    expect(healthLine(t, state("disabledForUser"), null)).toEqual({ text: t.disabledForUser, trouble: true });
    expect(healthLine(t, state("disabledByGroupPolicy"), null)).toEqual({ text: t.disabledByGroupPolicy, trouble: true });
  });

  it("does not believe an enabled setting of an id Windows does not know", () => {
    expect(healthLine(t, state("enabled", false), null)).toEqual({ text: t.unregistered, trouble: true });
  });

  it("says why the last one did not go out", () => {
    expect(healthLine(t, state("enabled"), "Element not found")).toEqual({ text: t.refused("Element not found"), trouble: true });
  });

  it("says it is ready while Windows has no record of the app, its first one not sent yet", () => {
    expect(healthLine(t, state("notYet"), null)).toEqual({ text: t.notYet, trouble: false });
    expect(healthLine(t, state("notYet", false), null)).toEqual({ text: t.unregistered, trouble: true });
  });

  it("says it does not know before Windows answered", () => {
    expect(healthLine(t, null, null)).toEqual({ text: t.unknown, trouble: false });
  });
});

const invoke = vi.hoisted(() => vi.fn());
vi.mock("@tauri-apps/api/core", () => ({ invoke }));

describe("Send a test", () => {
  it("says once why it did not go out", async () => {
    nativeNotificationsStore.setState({ enabled: true });
    invoke.mockImplementation((command: string) => (command === "toast_show" ? Promise.reject("No room") : Promise.resolve(state("enabled"))));
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    await act(async () => root.render(<NotificationHealth />));
    await act(async () => host.querySelector<HTMLButtonElement>("[data-notification-test]")!.click());
    expect(host.textContent!.split(t.refused("No room"))).toHaveLength(2);
    expect(host.textContent).not.toContain(t.sent);
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });
});
