// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { toast } from "sonner";
import { agentsStore } from "@/agents/agentsStore";
import { answerConfirm, usePendingConfirm } from "@/components/confirm";
import { menuLayoutStore } from "@/menus/menuLayout";
import MenusSection from "./MenusSection";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("sonner", async (importOriginal) => ({ ...(await importOriginal<typeof import("sonner")>()), toast: vi.fn() }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;
let writes: unknown[];

function Question() {
  const pending = usePendingConfirm();
  return pending ? <p data-asked>{`${pending.title}|${pending.confirm}`}</p> : null;
}

beforeEach(async () => {
  writes = [];
  mockIPC((cmd, args) => {
    if (cmd === "set_setting") writes.push((args as { value: unknown }).value);
  });
  agentsStore.setState({ agents: [{ id: "claude", available: true }], loaded: true } as never);
  menuLayoutStore.setState({ layouts: {}, loaded: true });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <>
        <MenusSection />
        <Question />
      </>,
    ),
  );
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearMocks();
  vi.mocked(toast).mockClear();
});

const row = (key: string) => host.querySelector<HTMLElement>(`[data-menu-row="${key}"]`)!;
/** The group (its heading) a row stands under. */
const groupOf = (key: string) => row(key).closest("section")!.querySelector("h4")!.textContent;
const names = () => [...host.querySelectorAll("[data-menu-row]")].map((r) => (r as HTMLElement).dataset.menuRow);
const pick = (menu: string) => act(async () => host.querySelector<HTMLButtonElement>(`[data-menu-pick="${menu}"]`)!.click());
const opensMenu = (key: string) =>
  act(async () => row(key).querySelector<HTMLButtonElement>("button[aria-haspopup]")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
const choose = (text: string) => act(async () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent === text)!.click());

describe("Settings > Menus", () => {
  it("lists the five list menus and opens the terminal's ⋯ first, its rows in the default order", () => {
    expect([...host.querySelectorAll("[data-menu-pick]")].map((b) => b.textContent)).toEqual(["Terminal ⋯", "Fleet ⋯", "Group menu", "Add to canvas ＋", "Gear"]);
    expect(names()).toEqual(["terminal.review", "terminal.minimize", "terminal.duplicate", "terminal.note", "terminal.copyLink", "terminal.leaveGroup", "terminal.restart", "router.follow", "terminal.model", "terminal.stop"]);
    expect(row("terminal.review").textContent).toContain("Review changes");
  });

  it("hides a row from its ⋯, writes the layout, and offers Show for it under Hidden", async () => {
    await opensMenu("terminal.note");
    await choose("Hide");
    expect(groupOf("terminal.note")).toBe("Hidden");
    expect(writes[writes.length - 1]).toMatchObject({ version: 1, menus: { "menu.terminal": { hidden: expect.arrayContaining(["terminal.note"]) } } });
    expect(host.querySelector('[data-menu-pick="menu.terminal"]')!.textContent).toContain("Changed");
    // It is under Hidden now, and Show brings it back to its place.
    await opensMenu("terminal.note");
    await choose("Show");
    expect(groupOf("terminal.note")).toBe("In the menu");
    expect(names().indexOf("terminal.note")).toBe(3);
  });

  it("pins a row to the top and moves one up or down, by its buttons and by Alt+Down", async () => {
    await opensMenu("terminal.copyLink");
    await choose("Pin to the top");
    expect(names()[0]).toBe("terminal.copyLink");
    await act(async () => row("terminal.review").querySelector<HTMLButtonElement>('button[aria-label^="Move down"]')!.click());
    expect(names().slice(0, 4)).toEqual(["terminal.copyLink", "terminal.minimize", "terminal.review", "terminal.duplicate"]);
    await act(async () => void row("terminal.review").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true, cancelable: true })));
    expect(names().slice(0, 4)).toEqual(["terminal.copyLink", "terminal.minimize", "terminal.duplicate", "terminal.review"]);
  });

  it("gives a locked row its reason as text and no Hide", async () => {
    expect(row("terminal.stop").querySelector("[data-lock]")!.textContent).toBe("Always here: the one row that stops its process");
    await opensMenu("terminal.stop");
    expect([...document.querySelectorAll('[role="menuitem"]')].map((i) => i.textContent)).toEqual(["Pin to the top"]);
  });

  it("resets one menu at once with an Undo, and asks before resetting them all", async () => {
    await opensMenu("terminal.note");
    await choose("Hide");
    const reset = [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Reset this menu")!;
    await act(async () => reset.click());
    expect(names()).toContain("terminal.note");
    expect(menuLayoutStore.getState().layouts).toEqual({});
    const [text, options] = vi.mocked(toast).mock.calls[0] as [string, { action: { label: string; onClick: () => void } }];
    expect(text).toBe("Terminal ⋯ is back to its default");
    await act(async () => options.action.onClick());
    expect(menuLayoutStore.getState().layouts["menu.terminal"]).toBeDefined();
    // Reset all asks first: No keeps everything, Yes clears.
    const all = [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Reset all menus…")!;
    await act(async () => all.click());
    expect(host.querySelector("[data-asked]")!.textContent).toBe("Reset every menu?|Reset all");
    await act(async () => answerConfirm(false));
    expect(menuLayoutStore.getState().layouts["menu.terminal"]).toBeDefined();
    await act(async () => all.click());
    await act(async () => answerConfirm(true));
    expect(menuLayoutStore.getState().layouts).toEqual({});
  });

  it("edits the gear's menu with its own headings", async () => {
    await pick("menu.gear");
    expect(host.querySelector("[data-menu-editor]")!.textContent).toContain("In the gear menu");
    expect(names()).toEqual(["gear.theme", "gear.autoArrange", "gear.followWaiting", "gear.nativeNotifications", "gear.modelRouter", "gear.allSettings"]);
  });
});
