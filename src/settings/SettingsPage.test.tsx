// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { openWorkWindows } from "@/agents/panelFold";
import { gitWindowStore } from "@/git/gitWindowStore";
import { reviewStore } from "@/review/reviewStore";
import { workspacesStore } from "@/store/workspaces";
import { readSource } from "@/theme/cssBlocks";
import { SETTINGS_SECTIONS, settingsSection } from "./sections";
import { SettingsHost } from "./SettingsPage";
import { closeSettings, openSettings, settingsPageStore } from "./settingsStore";

vi.mock("@excalidraw/excalidraw", () => ({}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

beforeEach(async () => {
  mockIPC((cmd) => (cmd === "get_setting" ? null : undefined));
  settingsPageStore.setState({ open: false, section: null });
  gitWindowStore.setState({ path: null });
  reviewStore.setState({ nodeId: null });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<SettingsHost />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  clearMocks();
});

const page = () => document.querySelector<HTMLElement>("[data-settings-page]");
const rows = () => [...document.querySelectorAll<HTMLElement>('[data-settings-page] [role="tab"]')];
const chosen = () => document.querySelector<HTMLElement>('[data-settings-page] [role="tab"][aria-selected="true"]');

describe("the section registry", () => {
  it("lists each section once, by an id, a name and a component, Agent presets among them", () => {
    const ids = SETTINGS_SECTIONS.map((section) => section.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(["appearance", "agents", "agent-presets", "alerts", "canvas", "updates", "help"]);
    expect(settingsSection("agent-presets").layout).toBe("full");
  });

  it("reads an unknown section as the first", () => {
    expect(settingsSection(null).id).toBe("appearance");
    expect(settingsSection("gone" as never).id).toBe("appearance");
  });
});

describe("the Settings page", () => {
  it("opens on the first section, its list's row chosen and given the keyboard", async () => {
    await act(async () => openSettings());
    expect(page()).not.toBeNull();
    expect(rows().map((row) => row.textContent)).toEqual(["Appearance", "Agents", "Agent presets", "Alerts", "Canvas", "Updates", "Help"]);
    expect(chosen()?.dataset.section).toBe("appearance");
    expect(document.activeElement).toBe(chosen());
    expect(page()!.querySelector("h3")?.textContent).toBe("Appearance");
  });

  it("opens on the section asked for, a full one laid out by itself", async () => {
    await act(async () => openSettings("agent-presets"));
    await vi.waitFor(() => expect(document.querySelector("[data-agent-presets]")).not.toBeNull());
    expect(chosen()?.dataset.section).toBe("agent-presets");
  });

  it("opens again on the section shown last", async () => {
    await act(async () => openSettings("alerts"));
    await act(async () => closeSettings());
    expect(page()).toBeNull();
    await act(async () => openSettings());
    expect(chosen()?.dataset.section).toBe("alerts");
  });

  it("moves through the sections with the arrows, each shown as it is reached", async () => {
    await act(async () => openSettings("appearance"));
    /** A key on the row that has the keyboard; Radix moves the focus on the next task. */
    const press = async (key: string) => {
      await act(async () => {
        document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
    };
    await press("ArrowDown");
    expect(chosen()?.dataset.section).toBe("agents");
    expect(document.activeElement).toBe(chosen());
    expect(document.querySelector('[data-section-content="agents"]')).not.toBeNull();
    await press("End");
    expect(chosen()?.dataset.section).toBe("help");
    await press("ArrowUp");
    expect(chosen()?.dataset.section).toBe("updates");
  });

  it("closes on Escape, the keyboard back on what opened it", async () => {
    const opener = document.createElement("button");
    document.body.append(opener);
    opener.focus();
    await act(async () => openSettings());
    expect(document.activeElement).not.toBe(opener);
    await act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(page()).toBeNull();
    expect(settingsPageStore.getState().open).toBe(false);
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it("leaves an Escape a field used alone", async () => {
    await act(async () => openSettings("agents"));
    const field = document.querySelector<HTMLInputElement>("[data-model-levels] input")!;
    field.focus();
    await act(async () => void field.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(page()).not.toBeNull();
  });

  it("closes from its Close button", async () => {
    await act(async () => openSettings());
    const close = page()!.querySelector<HTMLButtonElement>('header button[aria-label="Close settings"]')!;
    await act(async () => close.click());
    expect(page()).toBeNull();
  });
});

describe("the page among the work windows", () => {
  it("is one of them: the Agents panel folds while it is open", async () => {
    expect(openWorkWindows().settings).toBe(false);
    await act(async () => openSettings());
    expect(openWorkWindows().settings).toBe(true);
  });

  it("shares their place with the git window and the review panel: the one opened last stays", async () => {
    await act(async () => gitWindowStore.getState().open("D:/repo"));
    await act(async () => openSettings());
    expect(gitWindowStore.getState().path).toBeNull();
    await act(async () => reviewStore.getState().open("node-1"));
    expect(settingsPageStore.getState().open).toBe(false);
    await act(async () => openSettings());
    expect(reviewStore.getState().nodeId).toBeNull();
    await act(async () => gitWindowStore.getState().open("D:/repo"));
    expect(settingsPageStore.getState().open).toBe(false);
  });

  it("closes when another workspace tab is shown, and when the project view goes", async () => {
    await act(async () => openSettings());
    await act(async () => workspacesStore.setState({ activeId: "another" }));
    expect(settingsPageStore.getState().open).toBe(false);
    await act(async () => openSettings());
    await act(async () => root.unmount());
    expect(settingsPageStore.getState().open).toBe(false);
    root = createRoot(host);
  });

  it("stands where the Notes page does, on the work windows' layer, and hides the canvas's floating bars, kept mounted", () => {
    const source = readSource("settings/SettingsPage.tsx");
    expect(source).toContain("absolute z-20");
    expect(source).toContain("style={{ top: LANE_TOP, bottom: FLOAT_INSET, left: FLOAT_INSET, right: place.right }}");
    const view = readSource("shell/ProjectView.tsx");
    expect(view).toContain("{canvas && !settingsOpen && <ToolRail />}");
    // The command bar keeps a draft being written: hidden, not unmounted, as are the git chip and the zoom.
    expect(view.match(/hidden=\{settingsOpen\}/g)).toHaveLength(3);
    expect(view).toMatch(/hidden=\{settingsOpen\} data-bottom-band/);
  });
});

describe("the canvas under the page", () => {
  let canvas: HTMLDivElement;
  beforeEach(() => {
    canvas = document.createElement("div");
    canvas.setAttribute("data-canvas-view", "");
    canvas.innerHTML = '<div class="excalidraw" tabindex="-1"><textarea data-terminal-input></textarea></div>';
    document.body.append(canvas);
  });
  afterEach(() => canvas.remove());

  it("closes the page when something gives a node the keyboard (Ctrl+Tab, Go to, a row of the Agents panel)", async () => {
    await act(async () => openSettings());
    await act(async () => canvas.querySelector("textarea")!.focus());
    expect(settingsPageStore.getState().open).toBe(false);
  });

  it("stays when Excalidraw focuses its own container, as it does by itself", async () => {
    await act(async () => openSettings());
    await act(async () => canvas.querySelector<HTMLElement>(".excalidraw")!.focus());
    expect(settingsPageStore.getState().open).toBe(true);
  });

  it("gives the keyboard back to a field that stood under it once it has gone", async () => {
    // The command bar's field is hidden while the page is open: it takes the keyboard back once the page closes.
    const bar = document.createElement("div");
    const unsub = settingsPageStore.subscribe((s) => (bar.hidden = s.open));
    const field = document.createElement("textarea");
    bar.append(field);
    document.body.append(bar);
    field.focus();
    await act(async () => openSettings());
    await act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(document.activeElement).toBe(field);
    unsub();
    bar.remove();
  });
});
