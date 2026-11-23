// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { modelRouterStore } from "@/app/modelRouterSetting";
import { settingsPageStore } from "@/settings/settingsStore";
import { SettingsMenu } from "./SettingsMenu";

vi.mock("@excalidraw/excalidraw", () => ({}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let saved: { key: string; value: unknown }[];

beforeEach(async () => {
  saved = [];
  mockIPC((cmd, args) => {
    if (cmd === "set_setting") saved.push(args as { key: string; value: unknown });
    return cmd === "get_setting" ? null : undefined;
  });
  modelRouterStore.setState({ on: true, levels: {} });
  settingsPageStore.setState({ open: false, section: null });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<SettingsMenu trigger={<button type="button">Settings</button>} />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearMocks();
});

/** Opens the menu as a click does. */
async function openMenu() {
  const trigger = host.querySelector("button")!;
  await act(async () => void trigger.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, pointerType: "mouse" })));
}

const rows = () => [...document.querySelectorAll<HTMLElement>('[data-slot="dropdown-menu-content"] [role^="menuitem"]')];

it("holds eight rows: the three palettes, four switches, then the way to the page; no submenu", async () => {
  await openMenu();
  expect(rows().map((row) => [row.getAttribute("role"), row.textContent?.trim()])).toEqual([
    ["menuitemradio", "Calm and Playful"],
    ["menuitemradio", "Electric and Energetic"],
    ["menuitemradio", "Dark and Expressive"],
    ["menuitemcheckbox", "Auto-arrange"],
    ["menuitemcheckbox", "Go to agents that ask"],
    ["menuitemcheckbox", "Windows notifications"],
    ["menuitemcheckbox", "Model router"],
    ["menuitem", "All settings…"],
  ]);
  expect(document.querySelector('[data-slot="dropdown-menu-sub-trigger"]')).toBeNull();
  // The theme keeps its label; the switches are one unlabelled group.
  const labels = [...document.querySelectorAll('[role="group"][aria-labelledby]')].map((group) => document.getElementById(group.getAttribute("aria-labelledby")!)?.textContent);
  expect(labels).toEqual(["Theme"]);
  expect(document.querySelectorAll('[data-slot="dropdown-menu-separator"]')).toHaveLength(2);
});

it("turns a switch in place, the menu staying open on its new state", async () => {
  await openMenu();
  const router = rows().find((row) => row.textContent?.includes("Model router"))!;
  expect(router.getAttribute("aria-checked")).toBe("true");
  await act(async () => router.click());
  expect(modelRouterStore.getState().on).toBe(false);
  expect(saved).toEqual([{ key: "agents.modelRouter", value: false }]);
  expect(document.querySelector('[data-slot="dropdown-menu-content"]')).not.toBeNull();
});

it("opens the Settings page from All settings…, and closes", async () => {
  await openMenu();
  const all = document.querySelector<HTMLElement>("[data-all-settings]")!;
  await act(async () => all.click());
  expect(settingsPageStore.getState().open).toBe(true);
  await vi.waitFor(() => expect(document.querySelector('[data-slot="dropdown-menu-content"]')).toBeNull());
});

it("marks its open content for the toasts to lift clear of, in a portal right under <body>, and leaves the padding to the menu", async () => {
  await openMenu();
  const content = document.querySelector<HTMLElement>('[data-slot="dropdown-menu-content"]')!;
  expect(content.hasAttribute("data-rail-overlay")).toBe(true);
  // shell/toastLift.ts watches <body>'s children: the portal it opens in is one.
  let portal: HTMLElement = content;
  while (portal.parentElement && portal.parentElement !== document.body) portal = portal.parentElement;
  expect(portal.parentElement).toBe(document.body);
  expect([...content.classList]).toContain("max-h-(--radix-dropdown-menu-content-available-height)");
});
