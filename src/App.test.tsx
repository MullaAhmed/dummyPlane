// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { projectsStore } from "@/store/projects";
import App from "./App";

vi.mock("@/app/boot", () => ({ boot: () => Promise.reject(new Error("local server refused")) }));
// The canvas and the palette pull Excalidraw, which does not load under Vitest.
vi.mock("@/shell/ProjectView", () => ({ ProjectView: () => null }));
vi.mock("@/home/HomeScreen", () => ({ HomeScreen: () => null }));
vi.mock("@/settings/SettingsPage", () => ({ SettingsHost: () => <div data-settings-host /> }));
vi.mock("@/commands/Palette", () => ({ Palette: () => null }));
vi.mock("@/commands/ShortcutsDialog", () => ({ ShortcutsDialog: () => null }));
vi.mock("@/accounts/AccountsDialog", () => ({ AccountsDialog: () => null }));
vi.mock("@/agents/ArrangeLayoutMenu", () => ({ ArrangeLayoutMenu: () => null }));
vi.mock("@/agents/GroupAgentMenu", () => ({ GroupAgentMenu: () => null }));
vi.mock("@/agents/OtherAgentMenu", () => ({ OtherAgentMenu: () => null }));
vi.mock("@/loops/LoopsDialog", () => ({ LoopsDialog: () => null }));
vi.mock("@/loops/LoopsIndicator", () => ({ LoopsIndicator: () => null }));
vi.mock("@/presets/SavePresetDialog", () => ({ SavePresetDialog: () => null }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("says the start failed instead of loading forever", async () => {
  mockWindows("main");
  mockIPC(() => undefined);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<App />));
  // What failed in the app's words, then the error's own text as a detail, never in the title (Alerts).
  expect(host.querySelector('[role="alert"] p')!.textContent).toBe("dummyPlane could not start");
  expect(host.textContent).toContain("local server refused");
  // No dead end: the screen offers to try again, the logs and the troubleshooting dialog.
  for (const action of ["Try again", "Open the logs folder", "Troubleshooting…"]) {
    expect([...host.querySelectorAll("button")].some((b) => b.textContent === action)).toBe(true);
  }
  expect(host.textContent).not.toContain("Chargement…");
  await act(async () => root.unmount());
});

it("draws the floating Settings page on Home as well as in a project: Ctrl+, has a page to open", async () => {
  mockWindows("main");
  mockIPC(() => undefined);
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<App />));
  await act(async () => projectsStore.setState({ view: "home", error: undefined }));
  expect(host.querySelector("[data-settings-host]")).not.toBeNull();
  await act(async () => projectsStore.setState({ view: "project" }));
  // In a project the page is ProjectView's own (mocked out here): App draws no second one.
  expect(host.querySelector("[data-settings-host]")).toBeNull();
  await act(async () => root.unmount());
});
