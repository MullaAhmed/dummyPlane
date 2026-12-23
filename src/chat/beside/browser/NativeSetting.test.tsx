// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const world = vi.hoisted(() => ({
  setting: true,
  written: [] as boolean[],
  refreshed: 0,
  failWrite: false,
}));

vi.mock("@/ipc/nativeBrowser", () => ({
  nativeBrowserSetting: async () => world.setting,
  setNativeBrowserSetting: async (on: boolean) => {
    if (world.failWrite) throw new Error("no");
    world.written.push(on);
  },
}));
vi.mock("@/engine/browser/backend", () => ({
  onWindows: () => true,
  refreshBackend: async () => void (world.refreshed += 1),
}));

import { TooltipProvider } from "@/components/ui/tooltip";
import { NativeBrowserRow } from "./NativeSetting";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let host: HTMLDivElement;
const draw = (windows = true) =>
  act(async () =>
    root.render(
      <TooltipProvider>
        <NativeBrowserRow windows={windows} />
      </TooltipProvider>,
    ),
  );
const box = () => host.querySelector<HTMLElement>("[data-setting='native-browser'] [role=checkbox], [data-setting='native-browser'] button[role=switch]")!;

beforeEach(() => {
  world.setting = true;
  world.written = [];
  world.refreshed = 0;
  world.failWrite = false;
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

describe("the built-in browser's switch", () => {
  it("is named, and shows what the app says", async () => {
    await draw();
    expect(host.querySelector("[data-setting='native-browser']")?.textContent).toContain("Built-in browser (Windows)");
    expect(box().getAttribute("aria-checked") ?? box().getAttribute("data-state")).toMatch(/true|checked/);
  });

  it("is not there off Windows", async () => {
    await draw(false);
    expect(host.querySelector("[data-setting='native-browser']")).toBeNull();
  });

  it("writes the setting and has the browser's choice read again", async () => {
    await draw();
    await act(async () => box().click());
    expect(world.written).toEqual([false]);
    expect(world.refreshed).toBe(1);
  });

  it("goes back and says so when the app cannot write it", async () => {
    world.failWrite = true;
    await draw();
    await act(async () => box().click());
    expect(world.refreshed).toBe(0);
    expect(host.textContent).toContain("Could not change the setting");
    expect(box().getAttribute("aria-checked") ?? box().getAttribute("data-state")).toMatch(/true|checked/);
  });
});
