import { describe, expect, it } from "vitest";
import { messages } from "@/i18n";
import { settingsMessages } from "../messages";
import { healthLine } from "./NotificationHealth";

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

  it("says it does not know before Windows answered", () => {
    expect(healthLine(t, null, null)).toEqual({ text: t.unknown, trouble: false });
  });
});
