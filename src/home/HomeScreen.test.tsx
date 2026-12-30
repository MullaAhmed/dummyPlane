// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { clearMocks, mockIPC, mockWindows } from "@tauri-apps/api/mocks";
import { settingsPageStore } from "@/settings/settingsStore";
import { HomeScreen } from "./HomeScreen";

// Excalidraw does not load under Vitest (roughjs); the search field reaches it through the command registry.
vi.mock("@excalidraw/excalidraw", () => ({}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

beforeEach(() => {
  mockWindows("main");
  mockIPC(
    (cmd) => {
      if (cmd === "list_projects") return [];
      if (cmd === "list_agents" || cmd === "list_shells") return [];
      if (cmd === "plugin:window|is_maximized") return false;
    },
    { shouldMockEvents: true },
  );
});
afterEach(() => clearMocks());

it("puts the title bar on top and scrolls the projects under it, never into it, on one pane of their own over the untouched background", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<HomeScreen />));
  const bar = host.querySelector("[data-tauri-drag-region]")!;
  expect(bar.querySelector("svg rect")!.getAttribute("fill")).toBe("currentColor");
  expect(bar.textContent).toContain("dummyPlane");
  const header = host.querySelector("header")!;
  expect(header.textContent).toContain("Projects");
  // With no project, adding one is the page's main thing, not a button at the corner.
  expect(header.textContent).not.toContain("Add a project");
  expect(host.querySelector("[data-getting-started] [data-add-project]")!.textContent).toContain("Add a project");
  let scroller = header.parentElement;
  while (scroller && !scroller.className.includes("overflow-y-auto")) scroller = scroller.parentElement;
  expect(bar.compareDocumentPosition(scroller!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(scroller!.contains(bar)).toBe(false);
  expect(host.innerHTML).not.toContain("var(--dp-dot)");
  // One pane holds it all, no taller than the window leaves; no veil and no sheet over the background (the user, 2026-12-30).
  expect(scroller).toBe(host.querySelector("[data-home-page]"));
  expect(scroller!.className.split(" ")).toEqual(expect.arrayContaining(["dp-glass-strong", "max-h-full", "rounded-xl"]));
  expect(scroller!.querySelectorAll(".dp-glass-strong")).toHaveLength(0);
  expect(scroller!.parentElement!.className).not.toContain("dp-glass");
  // It stands at the top, the padding round it: centred up and down, it moved as Done today or the projects grew.
  expect(scroller!.parentElement!.className.split(" ")).toEqual(expect.arrayContaining(["flex-col", "items-center", "p-6"]));
  expect(scroller!.parentElement!.className.split(" ")).not.toContain("justify-center");
  expect(scroller!.textContent).toContain("Something wrong?");
  expect(host.querySelector("[data-home-veil]")).toBeNull();
  await act(async () => root.unmount());
  host.remove();
});

it("hides the projects while Settings stands over the home screen, so no cut sliver of them shows around the page (audit 3 F-69)", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<HomeScreen />));
  const scroller = () => {
    let at = host.querySelector("header")!.parentElement;
    while (at && !at.className.includes("overflow-y-auto")) at = at.parentElement;
    return at!;
  };
  expect(scroller().className).not.toContain("invisible");
  expect(scroller().hasAttribute("inert")).toBe(false);
  await act(async () => settingsPageStore.setState({ open: true }));
  expect(scroller().className).toContain("invisible");
  expect(scroller().hasAttribute("inert")).toBe(true);
  // The title bar stays: the page opens under it.
  expect(host.querySelector("[data-tauri-drag-region]")!.textContent).toContain("dummyPlane");
  await act(async () => settingsPageStore.setState({ open: false }));
  expect(scroller().className).not.toContain("invisible");
  await act(async () => root.unmount());
  host.remove();
});

it("opens Settings from a gear in its title bar, and closes it from there: Home has no rail (Settings audit NAV-01)", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<HomeScreen />));
  const gear = host.querySelector<HTMLButtonElement>("[data-settings-toggle]")!;
  expect(gear.getAttribute("aria-label")).toBe("Settings");
  expect(gear.getAttribute("aria-expanded")).toBe("false");
  await act(async () => gear.click());
  expect(settingsPageStore.getState().open).toBe(true);
  expect(gear.getAttribute("aria-expanded")).toBe("true");
  // The page stands under the title bar: the gear stays in reach, and closes it.
  await act(async () => gear.click());
  expect(settingsPageStore.getState().open).toBe(false);
  await act(async () => root.unmount());
  host.remove();
});
