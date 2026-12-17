// @vitest-environment happy-dom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { toast } from "sonner";
import { historyKey } from "@/agents/history";
import { launchFolderKey } from "@/agents/launchFolder";
import { keepSettingAside, setSetting } from "@/ipc/db";
import { LOOPS_KEY } from "@/loops/store";
import { NOTIFICATIONS_KEY } from "@/notifications/store";
import { PRESETS_KEY } from "@/presets/store";
import { installResetNotice } from "./resetNotice";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { warning: vi.fn(), error: vi.fn() }) }));

beforeEach(() => vi.mocked(toast.warning).mockClear());
afterEach(() => clearMocks());

/** What the user is told when a write over `key` kept its unreadable text as `aside`. */
async function toldFor(key: string, aside = `${key}.unreadable`) {
  mockIPC((cmd) => (cmd === "set_setting" ? aside : undefined));
  vi.mocked(toast.warning).mockClear();
  await setSetting(key, null);
  return vi.mocked(toast.warning).mock.calls;
}

it("says, once, which list was reset and where its old text is kept, in the app's words", async () => {
  installResetNotice();
  const calls = await toldFor(LOOPS_KEY);
  expect(calls).toEqual([["Your loops were unreadable", { description: "Starting empty; the old text is kept in settings" }]]);
});

it("names each list the stores keep, by its key", async () => {
  installResetNotice();
  const titles: [string, string][] = [
    [LOOPS_KEY, "Your loops were unreadable"],
    [PRESETS_KEY, "Your team presets were unreadable"],
    [historyKey("p1"), "A project's command history was unreadable"],
    [launchFolderKey("p1"), "A project's recent folders were unreadable"],
    [NOTIFICATIONS_KEY, "Your notification history was unreadable"],
    ["ui.workspaceOrder.p1", "A project's workspace order was unreadable"],
    ["agents.modelRouterLevels", "Your model router levels were unreadable"],
    ["ui.theme", "A saved setting was unreadable"],
  ];
  for (const [key, title] of titles) {
    const calls = await toldFor(key);
    expect(calls.map((call) => call[0]), key).toEqual([title]);
  }
});

it("says nothing when a write kept nothing", async () => {
  installResetNotice();
  mockIPC(() => null);
  await setSetting(LOOPS_KEY, []);
  expect(toast.warning).not.toHaveBeenCalled();
});

it("says that only some of a list could not be read, for the loops and the presets that kept part of themselves", async () => {
  installResetNotice();
  mockIPC((cmd) => (cmd === "keep_setting" ? "x.unreadable" : undefined));
  const said = async (key: string, some: boolean) => {
    vi.mocked(toast.warning).mockClear();
    await keepSettingAside(key, some);
    return vi.mocked(toast.warning).mock.calls.map((call) => call[0]);
  };
  expect(await said(LOOPS_KEY, true)).toEqual(["Some of your loops were unreadable"]);
  expect(await said(PRESETS_KEY, true)).toEqual(["Some team presets were unreadable"]);
  // None of it read: as before.
  expect(await said(LOOPS_KEY, false)).toEqual(["Your loops were unreadable"]);
});

it("says what could not be read of the four lists that keep part of themselves, and says it as before when all of it was", async () => {
  installResetNotice();
  mockIPC((cmd) => (cmd === "keep_setting" ? "x.unreadable" : undefined));
  const said = async (key: string, some: boolean) => {
    vi.mocked(toast.warning).mockClear();
    await keepSettingAside(key, some);
    return vi.mocked(toast.warning).mock.calls.map((call) => call[0]);
  };
  const lists: [string, string, string][] = [
    [historyKey("p1"), "Part of a command history was unreadable", "A project's command history was unreadable"],
    [launchFolderKey("p1"), "Some recent folders were unreadable", "A project's recent folders were unreadable"],
    ["agents.modelRouterLevels", "Some model router levels were unreadable", "Your model router levels were unreadable"],
    ["ui.workspaceOrder.p1", "Part of a workspace order was unreadable", "A project's workspace order was unreadable"],
  ];
  for (const [key, some, all] of lists) {
    expect(await said(key, true), key).toEqual([some]);
    expect(await said(key, false), key).toEqual([all]);
  }
});
