// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { modelRouterStore } from "@/app/modelRouterSetting";
import { SettingsWorkspace } from "@/settings/SettingsPage";
import { settingsPageStore, stopWaitingForSettings } from "@/settings/settingsStore";
import { projectsStore } from "@/store/projects";
import { useWorkspaces, workspacesStore, type Workspace } from "@/store/workspaces";
import { SettingsMenu } from "./SettingsMenu";
import { menuLayoutStore } from "@/menus/menuLayout";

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
  // No project open unless a test opens one: Settings is then the floating page.
  projectsStore.setState({ view: "home", activeId: null });
  workspacesStore.setState(workspacesStore.getInitialState(), true);
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<SettingsMenu trigger={<button type="button">Settings</button>} />));
});
afterEach(async () => {
  stopWaitingForSettings();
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

it("holds nine rows: the four palettes, four switches, then the way to the page; no submenu", async () => {
  await openMenu();
  expect(rows().map((row) => [row.getAttribute("role"), row.textContent?.trim()])).toEqual([
    ["menuitemradio", "Calm and Playful"],
    ["menuitemradio", "Electric and Energetic"],
    ["menuitemradio", "Dark and Expressive"],
    ["menuitemradio", "Frosted Glass"],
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

it("opens the floating Settings page from All settings…, with no project open, and closes", async () => {
  await openMenu();
  const all = document.querySelector<HTMLElement>("[data-all-settings]")!;
  await act(async () => all.click());
  expect(settingsPageStore.getState().open).toBe(true);
  await vi.waitFor(() => expect(document.querySelector('[data-slot="dropdown-menu-content"]')).toBeNull());
});

it("opens the project's Settings tab from All settings…, and the chosen row gets the keyboard once the menu has gone", async () => {
  const created: unknown[] = [];
  mockIPC((cmd, raw) => {
    if (cmd === "get_setting") return null;
    if (cmd !== "create_workspace") return undefined;
    created.push(raw);
    const { name, kind } = raw as { name: string; kind: Workspace["kind"] };
    return { id: "s1", projectId: "p1", name, position: 1, pantheon: null, kind, folder: null };
  });
  projectsStore.setState({ view: "project", activeId: "p1" });
  workspacesStore.setState({
    projectId: "p1",
    workspaces: [{ id: "c1", projectId: "p1", name: "Workspace 1", position: 0, pantheon: null, kind: "canvas", folder: null }],
    activeId: "c1",
    status: "ready",
  });
  // What the project view draws: the Settings tab, beside the gear's menu.
  function Project() {
    const kind = useWorkspaces((s) => s.workspaces.find((w) => w.id === s.activeId)?.kind);
    return (
      <>
        <SettingsMenu trigger={<button type="button">Settings</button>} />
        {kind === "settings" && <SettingsWorkspace />}
      </>
    );
  }
  await act(async () => root.render(<Project />));
  await openMenu();
  const all = document.querySelector<HTMLElement>("[data-all-settings]")!;
  await act(async () => all.click());
  await vi.waitFor(() => expect(document.querySelector('[data-slot="dropdown-menu-content"]')).toBeNull());
  await act(async () => void (await vi.waitFor(() => expect(document.querySelector('[data-settings-page] [role="tab"][data-state="active"]')).not.toBeNull())));
  const chosen = document.querySelector<HTMLElement>('[data-settings-page] [role="tab"][data-state="active"]')!;
  await act(async () => void (await vi.waitFor(() => expect(document.activeElement).toBe(chosen))));
  expect(created).toEqual([{ projectId: "p1", name: "Settings", kind: "settings" }]);
  expect(workspacesStore.getState().workspaces.find((w) => w.id === workspacesStore.getState().activeId)?.kind).toBe("settings");
  expect(settingsPageStore.getState().open).toBe(false);
  expect(document.querySelector("[data-settings-page][data-floating]")).toBeNull();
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

it("follows the person's layout: the theme block hidden, a pinned switch first, a hidden one gone, All settings… always last", async () => {
  menuLayoutStore.setState({
    layouts: { "menu.gear": { pinned: ["gear.modelRouter"], order: ["gear.followWaiting", "gear.autoArrange", "gear.nativeNotifications"], hidden: ["gear.theme", "gear.nativeNotifications", "gear.allSettings"] } },
  });
  try {
    await openMenu();
    const names = rows().map((row) => row.textContent?.trim());
    expect(names).toEqual(["Model router", "Go to agents that ask", "Auto-arrange", "All settings…"]);
    expect(document.querySelector("[data-all-settings]")).not.toBeNull();
  } finally {
    menuLayoutStore.setState({ layouts: {} });
  }
});
