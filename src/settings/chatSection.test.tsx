// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pageAsksStore, takePageAsks } from "@/chat/client/pageAsks";
import { keptFields } from "@/chat/client/pageSettings";
import { rereadChatSettings } from "./chatSettings";
import { engineSettingsStore } from "./engineSettings";
import { ChatSection } from "./sections/ChatSection";
import { inUnits } from "./sections/SnoozeRow";

const calls: [string, unknown][] = [];
vi.mock("@/engine/link", () => ({
  engineLink: {
    want: () => undefined,
    onChange: () => () => undefined,
    connection: {
      call: async (method: string, payload: unknown) => {
        calls.push([method, payload]);
        return method === "server.getSettings" ? { sidebarAutoSettleAfterDays: 3, snoozePresets: [{ kind: "after", minutes: 180 }, { kind: "at", day: "monday", time: "09:00" }] } : {};
      },
    },
  },
}));

let root: Root;
const row = (name: string) => document.querySelector<HTMLElement>(`[data-setting="${name}"]`);
const press = (element: Element) => act(async () => void (element as HTMLElement).click());

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  rereadChatSettings();
  engineSettingsStore.setState({ values: null });
  calls.length = 0;
  document.body.innerHTML = "<div></div>";
  root = createRoot(document.body.firstElementChild!);
  await act(async () => root.render(<ChatSection />));
});
afterEach(() => act(() => root.unmount()));

describe("Settings > Chat", () => {
  it("shows the groups in order, with no word of a choice that has no row any more", () => {
    expect([...document.querySelectorAll("h4")].map((h) => h.textContent)).toEqual(["Message field", "Replies", "Changes", "Chat list", "Before it happens", "Settling and snooze", "Read aloud"]);
    expect(document.body.textContent).not.toMatch(/Delete confirmation|Language|Effort|…/);
  });

  it("turns a switch into the value both views read", async () => {
    await press(row("showSkillsInSlashMenu")!.querySelector('[role="switch"]')!);
    expect(keptFields().showSkillsInSlashMenu).toBe(false);
    // Copies of one repository apart, then together again the way they were.
    await press(row("sidebarProjectGroupingMode")!.querySelector('[role="switch"]')!);
    expect(keptFields().sidebarProjectGroupingMode).toBe("separate");
    await press(row("sidebarProjectGroupingMode")!.querySelector('[role="switch"]')!);
    expect(keptFields().sidebarProjectGroupingMode).toBe("repository");
  });

  it("reads what the engine holds, and writes a change back to it alone", async () => {
    expect(row("sidebarAutoSettleAfterDays")!.textContent).toContain("After 3 days");
    expect(row("snooze-choices")!.textContent).toContain("In 3 hours, Monday ");
    await press(row("snoozeLimitedThreads")!.querySelector('[role="switch"]')!);
    expect(calls.filter(([method]) => method === "server.updateSettings")).toEqual([["server.updateSettings", { patch: { snoozeLimitedThreads: true } }]]);
  });

  it("takes a snooze choice away, and keeps the rest", async () => {
    await press(row("snooze-choices")!.querySelector("button")!);
    await press(document.querySelector('[aria-label="Remove choice 1"]')!);
    expect(calls.at(-1)).toEqual(["server.updateSettings", { patch: { snoozePresets: [{ kind: "at", day: "monday", time: "09:00" }] } }]);
  });

  it("writes a length of time in the largest unit that holds it", () => {
    expect([60, 90, 180, 2880].map(inUnits)).toEqual([{ amount: 1, unit: "hours" }, { amount: 90, unit: "minutes" }, { amount: 3, unit: "hours" }, { amount: 2, unit: "days" }]);
  });

  it("asks the page for its row editor in dummyPlane's window alone", async () => {
    expect(row("sidebarRowLayout")).toBeNull();
    await act(async () => root.unmount());
    (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};
    root = createRoot(document.body.firstElementChild!);
    await act(async () => root.render(<ChatSection />));
    await press(row("sidebarRowLayout")!.querySelector("button")!);
    expect(takePageAsks()).toEqual(["sidebarRows"]);
    expect(pageAsksStore.getState().asked).toBeNull();
    delete (window as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  });
});
