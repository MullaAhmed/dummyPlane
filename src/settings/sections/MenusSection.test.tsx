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
vi.mock("sonner", async (importOriginal) => ({ ...(await importOriginal<typeof import("sonner")>()), toast: Object.assign(vi.fn(), { success: vi.fn() }) }));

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
  // The list menus' cases start from the terminal's ⋯; the rings' pick their own.
  await act(async () => host.querySelector<HTMLButtonElement>('[data-menu-pick="menu.terminal"]')!.click());
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearMocks();
  vi.mocked(toast.success).mockClear();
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
  it("heads what a list menu holds once, a hairline where the menu draws one between its sections (COPY-01)", async () => {
    const headings = () => [...host.querySelectorAll("[data-menu-editor] h4")].map((h) => h.textContent);
    // The terminal's ⋯ has seven sections: one heading, six hairlines, never "In the menu" seven times.
    expect(headings()).toEqual(["In the menu"]);
    expect(host.querySelectorAll("[data-menu-editor] [data-menu-rule]")).toHaveLength(6);
    await pick("menu.gear");
    expect(headings()).toEqual(["In the gear menu"]);
    expect(host.querySelectorAll("[data-menu-editor] [data-menu-rule]")).toHaveLength(2);
  });

  it("lists the five rings and the five list menus, in two groups, and shows the terminal's ⋯ rows in the default order", () => {
    expect([...host.querySelectorAll("[data-menu-pick]")].map((b) => b.textContent)).toEqual(["Canvas ring", "Terminal ring", "Group ring", "Fleet ring", "Selection ring", "Terminal ⋯ menu", "Fleet ⋯ menu", "Group menu", "Add to canvas ＋ menu", "Gear menu"]);
    // Neither group is "Menus" again under the section's own name, and no row is a bare "Canvas" or "Fleet" (NAV-05).
    expect([...host.querySelectorAll("nav h4")].map((h) => h.textContent)).toEqual(["Rings", "Lists"]);
    expect(names()).toEqual(["chat.find", "terminal.review", "terminal.note", "terminal.minimize", "terminal.rename", "terminal.duplicate", "chat.newOnBranch", "chat.inList", "terminal.copyLink", "terminal.copyDummyPlaneLink", "terminal.link", "terminal.leaveGroup", "terminal.restart", "terminal.continueAsChat", "terminal.terminalView", "terminal.terminalViewRemote", "chat.redraw", "router.follow", "terminal.model", "terminal.stop", "terminal.close"]);
    expect(row("terminal.review").textContent).toContain("Review changes");
  });

  it("lists Manager among the ＋ menu's rows", async () => {
    await pick("menu.add");
    expect(row("agent.manager").textContent).toContain("Manager");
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
    expect(names().indexOf("terminal.note")).toBe(2);
  });

  it("keeps the keyboard in the list when a row is hidden: on the row beside it", async () => {
    await opensMenu("terminal.note");
    const next = names()[names().indexOf("terminal.note") + 1]!;
    await choose("Hide");
    await act(async () => new Promise((done) => setTimeout(done, 0)));
    expect(document.activeElement?.closest("[data-menu-row]")?.getAttribute("data-menu-row")).toBe(next);
  });

  it("pins a row to the top and moves one up or down, by its buttons and by Alt+Down", async () => {
    await opensMenu("terminal.copyLink");
    await choose("Pin to the top");
    expect(names()[0]).toBe("terminal.copyLink");
    await act(async () => row("terminal.review").querySelector<HTMLButtonElement>('button[aria-label^="Move down"]')!.click());
    expect(names().slice(0, 4)).toEqual(["terminal.copyLink", "chat.find", "terminal.note", "terminal.review"]);
    await act(async () => void row("terminal.review").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true, cancelable: true })));
    expect(names().slice(0, 5)).toEqual(["terminal.copyLink", "chat.find", "terminal.note", "terminal.minimize", "terminal.review"]);
  });

  it("gives a locked row its reason as text and no Hide", async () => {
    expect(row("terminal.stop").querySelector("[data-lock]")!.textContent).toBe("Always here: the one row that stops its process");
    await opensMenu("terminal.stop");
    expect([...document.querySelectorAll('[role="menuitem"]')].map((i) => i.textContent)).toEqual(["Pin to the top"]);
  });

  it("resets one menu at once with an Undo, and asks before resetting them all", async () => {
    // Nothing changed yet: neither reset has anything to do, and neither is offered (STATE-04).
    const resetAll = () => host.querySelector<HTMLButtonElement>("[data-reset-all]")!;
    expect(resetAll().disabled).toBe(true);
    expect(resetAll().className).not.toContain("text-dp-danger");
    await opensMenu("terminal.note");
    await choose("Hide");
    const reset = [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Reset this menu")!;
    await act(async () => reset.click());
    expect(names()).toContain("terminal.note");
    expect(menuLayoutStore.getState().layouts).toEqual({});
    const [text, options] = vi.mocked(toast.success).mock.calls[0] as [string, { action: { label: string; onClick: () => void } }];
    expect(text).toBe("Terminal ⋯ menu reset");
    expect(resetAll().disabled).toBe(true);
    await act(async () => options.action.onClick());
    expect(menuLayoutStore.getState().layouts["menu.terminal"]).toBeDefined();
    // Reset all asks first: No keeps everything, Yes clears.
    const all = [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Reset all menus")!;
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

describe("Settings > Menus, the rings", () => {
  const preview = () => [...host.querySelectorAll<HTMLElement>("[data-ring-preview] [data-preview-chip]")].map((chip) => chip.textContent);
  const ringRows = () => [...host.querySelectorAll<HTMLElement>("[data-menu-row]")].map((r) => r.dataset.menuRow);
  const refusal = () => host.querySelector("[data-ring-refused]")?.textContent ?? null;

  it("opens a ring with its preview drawn by the real dial, then its chips on the ring, in More and hidden", async () => {
    await pick("ring.terminal");
    expect(preview()).toEqual(["Review", "Paste", "Rename", "Restart", "Close", "Note", "Pause", "More"]);
    expect(host.querySelector("[data-ring-preview] [data-radial-dial]")).not.toBeNull();
    expect(groupOf("terminal.review")).toBe("On the ring (8 of 8)");
    expect(groupOf("terminal.copy")).toBe("In More");
    expect(groupOf("terminal.minimize")).toBe("Hidden");
    expect(ringRows().slice(0, 7)).toEqual(["terminal.review", "terminal.paste", "terminal.rename", "terminal.relaunch", "terminal.close", "terminal.note", "terminal.pauseResume"]);
  });

  it("hides a chip from its ⋯: the layout is written and the preview redraws at once, the others spreading again", async () => {
    await pick("ring.terminal");
    await opensMenu("terminal.paste");
    await choose("Hide");
    expect(writes[writes.length - 1]).toMatchObject({ version: 1, menus: { "ring.terminal": { hidden: expect.arrayContaining(["terminal.paste"]) } } });
    expect(preview()).toEqual(["Review", "Rename", "Restart", "Close", "Note", "Pause", "More"]);
    expect(groupOf("terminal.paste")).toBe("Hidden");
    // Six chips and More: seven places of eight.
    expect(groupOf("terminal.review")).toBe("On the ring (7 of 8)");
    expect(host.querySelector('[data-menu-pick="ring.terminal"]')!.textContent).toContain("Changed");
  });

  it("refuses to pin a chip of More onto a full ring, in words, and pins it once there is room", async () => {
    await pick("ring.terminal");
    await opensMenu("terminal.copy");
    await choose("Pin to the ring");
    expect(refusal()).toBe("The ring holds 7 and More. Move one to More first.");
    expect(groupOf("terminal.copy")).toBe("In More");
    expect(writes.length).toBe(0);
    // Move one to More: room.
    await opensMenu("terminal.note");
    await choose("Move to More");
    expect(groupOf("terminal.note")).toBe("In More");
    await opensMenu("terminal.copy");
    await choose("Pin to the ring");
    expect(refusal()).toBeNull();
    expect(groupOf("terminal.copy")).toBe("On the ring (8 of 8)");
    expect(preview()).toEqual(["Review", "Paste", "Rename", "Restart", "Close", "Pause", "Copy", "More"]);
  });

  it("offers the pool under Hidden: Show puts Console on the ring, or in More when the ring is full", async () => {
    await pick("ring.canvas");
    expect(groupOf("agent.console")).toBe("Hidden");
    expect(groupOf("agent.launch.claude")).toBe("Hidden");
    // The canvas ring has 8 chips and no More: a full ring sends it to More, and More takes a place, so the last chip goes there too.
    await opensMenu("agent.console");
    await choose("Show");
    expect(groupOf("agent.console")).toBe("In More");
    expect(groupOf("studio.kanban")).toBe("In More");
    expect(preview()).toEqual(["Claude", "Terminal", "In folder", "Fleet", "Paste", "Arrange", "Other agent", "More"]);
  });

  it("says, under the preview, which chip a step sent to More to make room, and Undo puts it back", async () => {
    await pick("ring.canvas");
    expect(host.querySelector("[data-ring-moved]")).toBeNull();
    // The chip that goes to More, by the name the editor gives it.
    const name = row("studio.kanban").querySelector("span span")!.textContent;
    await opensMenu("agent.console");
    await choose("Show");
    const line = host.querySelector("[data-ring-moved]")!;
    expect(line.getAttribute("role")).toBe("status");
    expect(line.textContent).toContain(`${name} moved to More`);
    expect(groupOf("studio.kanban")).toBe("In More");
    // Undo: the layout the step started from (none, here: the default).
    await act(async () => [...line.querySelectorAll("button")].find((b) => b.textContent === "Undo")!.click());
    expect(host.querySelector("[data-ring-moved]")).toBeNull();
    expect(menuLayoutStore.getState().layouts).toEqual({});
    expect(preview().length).toBe(8);
    expect(groupOf("studio.kanban")).toBe("On the ring (8 of 8)");
  });

  it("says nothing when a step made no room, and restores a saved layout on Undo", async () => {
    await pick("ring.terminal");
    // Hide a chip, then show it: the ring has room, nothing moved.
    await opensMenu("terminal.paste");
    await choose("Hide");
    await opensMenu("terminal.paste");
    await choose("Show");
    expect(host.querySelector("[data-ring-moved]")).toBeNull();
    // A full canvas ring, with a layout already saved: Undo goes back to that layout, not the default.
    await pick("ring.canvas");
    await opensMenu("launch.second");
    await choose("Hide");
    await opensMenu("agent.console");
    await choose("Show");
    // Room on the ring now (7 chips): Console joins it, nothing moved.
    expect(host.querySelector("[data-ring-moved]")).toBeNull();
    const before = menuLayoutStore.getState().layouts["ring.canvas"];
    expect(before).toBeDefined();
    await opensMenu("canvas.overview");
    await choose("Show");
    expect(host.querySelector("[data-ring-moved]")).not.toBeNull();
    expect(menuLayoutStore.getState().layouts["ring.canvas"]).not.toEqual(before);
    await act(async () => [...host.querySelectorAll<HTMLButtonElement>("[data-ring-moved] button")].find((b) => b.textContent === "Undo")!.click());
    expect(menuLayoutStore.getState().layouts["ring.canvas"]).toEqual(before);
    expect(groupOf("canvas.overview")).toBe("Hidden");
  });

  it("says the rule of a chip whose command is the one of the moment, with where to change the default agent", async () => {
    await pick("ring.canvas");
    expect(row("launch.default").textContent).toContain("Default agent · Claude");
    expect(row("launch.default").textContent).toContain("Change in Settings > Agents");
    expect(row("launch.second").textContent).toContain("Terminal, or another agent when Terminal is the default");
    await pick("ring.terminal");
    expect(row("terminal.pauseResume").textContent).toContain("Pause, or Resume while it is paused");
  });

  it("moves a chip along the ring by its buttons and by Alt+Down, and the preview follows", async () => {
    await pick("ring.terminal");
    const review = row("terminal.review");
    await act(async () => row("terminal.review").querySelector<HTMLButtonElement>('button[aria-label^="Move down"]')!.click());
    expect(preview().slice(0, 2)).toEqual(["Paste", "Review"]);
    // The row is moved, not built anew: the keyboard keeps its place on it.
    expect(row("terminal.review")).toBe(review);
    await act(async () => void row("terminal.review").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", altKey: true, bubbles: true, cancelable: true })));
    expect(preview().slice(0, 3)).toEqual(["Paste", "Rename", "Review"]);
  });

  it("resets a ring at once with its Undo: the preview is the default again", async () => {
    await pick("ring.terminal");
    await opensMenu("terminal.paste");
    await choose("Hide");
    const reset = [...host.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Reset this menu")!;
    await act(async () => reset.click());
    expect(preview()).toEqual(["Review", "Paste", "Rename", "Restart", "Close", "Note", "Pause", "More"]);
    expect(menuLayoutStore.getState().layouts).toEqual({});
    const [text] = vi.mocked(toast.success).mock.calls[0] as [string];
    expect(text).toBe("Terminal ring reset");
  });
});

it("says a chip's ring word only where its name does not already end on it (COPY-03)", async () => {
  await pick("ring.canvas");
  const words = [...host.querySelectorAll("[data-menu-row] [data-ring-word]")].map((word) => word.textContent);
  // "Start another agent Other agent" and "New terminal in a folder In folder" said the name twice.
  expect(words).not.toContain("Other agent");
  expect(words).not.toContain("In folder");
  expect(words).not.toContain("Console");
});
