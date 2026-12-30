// @vitest-environment happy-dom
import { modelRouterStore } from "@/app/modelRouterSetting";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { openWorkWindows } from "@/agents/panelFold";
import { gitWindowStore } from "@/git/gitWindowStore";
import type { Workspace } from "@/ipc/db";
import { reviewStore } from "@/review/reviewStore";
import { closeLibrary, libraryPageStore } from "@/libraryPage/libraryPageStore";
import { projectsStore } from "@/store/projects";
import { useWorkspaces, workspacesStore } from "@/store/workspaces";
import { readSource } from "@/theme/cssBlocks";
import { SETTINGS_SECTIONS, settingsSection } from "./sections";
import { SettingsHost, SettingsWorkspace } from "./SettingsPage";
import {
  closeSettings,
  openSettings,
  openSettingsAt,
  settingsOpen,
  settingsPageStore,
  settingsTabOnScreen,
  stopWaitingForSettings,
} from "./settingsStore";

vi.mock("@excalidraw/excalidraw", () => ({}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let host: HTMLDivElement;
let root: Root;

/** What the project view draws for the active workspace: the Settings tab when it is the one on screen, and the floating page's host. */
function View() {
  const kind = useWorkspaces((s) => s.workspaces.find((w) => w.id === s.activeId)?.kind);
  return (
    <>
      {kind === "settings" && <SettingsWorkspace />}
      <SettingsHost />
    </>
  );
}

beforeEach(() => {
  mockIPC((cmd) => (cmd === "get_setting" ? null : cmd === "list_agents" || cmd === "list_shells" ? [] : undefined));
  settingsPageStore.setState({ open: false, section: null });
  workspacesStore.setState(workspacesStore.getInitialState(), true);
  gitWindowStore.setState({ path: null });
  reviewStore.setState({ nodeId: null });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  // A request still waiting for the page to be drawn must not reach into the next test.
  stopWaitingForSettings();
  await act(async () => root.unmount());
  host.remove();
  clearMocks();
});

const page = () => document.querySelector<HTMLElement>("[data-settings-page]");
const rows = () => [...document.querySelectorAll<HTMLElement>('[data-settings-page] [role="tab"]')];
const chosen = () => document.querySelector<HTMLElement>('[data-settings-page] [role="tab"][aria-selected="true"]');

describe("the section registry", () => {
  it("lists each section once, by an id, a name and a component", () => {
    const ids = SETTINGS_SECTIONS.map((section) => section.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(["general", "themes", "chat", "agents", "worktrees", "web-access", "menus", "archive"]);
  });

  it("reads an unknown section as the first", () => {
    expect(settingsSection(null).id).toBe("general");
    expect(settingsSection("gone" as never).id).toBe("general");
  });
});

describe("the floating page, with no project open", () => {
  beforeEach(async () => {
    projectsStore.setState({ view: "home" });
    await act(async () => root.render(<SettingsHost />));
  });

  describe("the Settings page", () => {
    it("opens on the first section, its list's row chosen and given the keyboard", async () => {
      await act(async () => openSettings());
      expect(page()).not.toBeNull();
      expect(page()!.hasAttribute("data-floating")).toBe(true);
      expect(rows().map((row) => row.textContent)).toEqual(["General", "Themes", "Chat", "Agents", "Worktrees", "Web access", "Menus", "Archive"]);
      expect(chosen()?.dataset.section).toBe("general");
      expect(document.activeElement).toBe(chosen());
      expect(page()!.querySelector("h3")?.textContent).toBe("General");
    });

    it("gives Tab one stop in the list, on the chosen row, and none on the list itself", async () => {
      await act(async () => openSettings("themes"));
      expect(document.querySelector<HTMLElement>('[data-settings-page] [role="tablist"]')!.tabIndex).toBe(-1);
      expect(rows().filter((row) => row.tabIndex === 0)).toEqual([chosen()]);
    });

    it("searches every section: Enter goes to the row and marks it, Escape clears", async () => {
      await act(async () => openSettings());
      const field = document.querySelector<HTMLInputElement>("[data-settings-search]")!;
      const type = (words: string) =>
        act(async () => {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, words);
          field.dispatchEvent(new Event("input", { bubbles: true }));
        });
      const press = (key: string) =>
        act(async () => {
          field.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
          // The row is looked for after the next frame.
          await new Promise((resolve) => setTimeout(resolve, 50));
        });
      await type("stop finished");
      expect(rows()).toEqual([]);
      expect(document.querySelector("[data-settings-found]")!.textContent).toBe("Stop finished agentsAgents");
      await press("Enter");
      expect(settingsPageStore.getState().section).toBe("agents");
      expect([...document.querySelectorAll("[data-found]")].map((marked) => marked.getAttribute("data-setting"))).toEqual(["stop-finished"]);
      expect(document.querySelector("[data-settings-search]")).toBe(field);
      await press("Escape");
      expect(field.value).toBe("");
      expect(document.querySelector("[data-found]")).toBeNull();
      expect(chosen()?.dataset.section).toBe("agents");
      expect(page()).not.toBeNull();
    });

    it("says so when no setting matches", async () => {
      await act(async () => openSettings());
      const field = document.querySelector<HTMLInputElement>("[data-settings-search]")!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, "zebra");
        field.dispatchEvent(new Event("input", { bubbles: true }));
      });
      expect(document.querySelector("[data-settings-nothing]")!.textContent).toBe("No setting matches “zebra”");
    });

    it("opens on the section asked for", async () => {
      await act(async () => openSettings("themes"));
      expect(chosen()?.dataset.section).toBe("themes");
    });

    it("leads to the Library from under its list, and goes: nobody meets two editors for one thing", async () => {
      await act(async () => openSettings());
      const way = document.querySelector<HTMLButtonElement>("[data-to-library]")!;
      expect(way.textContent).toContain("Library");
      await act(async () => way.click());
      expect(page()).toBeNull();
      expect(libraryPageStore.getState().open).toBe(true);
      closeLibrary();
    });

    it("opens again on the section shown last", async () => {
      await act(async () => openSettings("agents"));
      await act(async () => closeSettings());
      expect(page()).toBeNull();
      await act(async () => openSettings());
      expect(chosen()?.dataset.section).toBe("agents");
    });

    it("moves through the sections with the arrows, each shown as it is reached", async () => {
      await act(async () => openSettings("general"));
      /** A key on the row that has the keyboard; Radix moves the focus on the next task. */
      const press = async (key: string) => {
        await act(async () => {
          document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));
          await new Promise((resolve) => setTimeout(resolve, 0));
        });
      };
      await press("ArrowDown");
      expect(chosen()?.dataset.section).toBe("themes");
      expect(document.activeElement).toBe(chosen());
      expect(document.querySelector('[data-section-content="themes"]')).not.toBeNull();
      await press("End");
      expect(chosen()?.dataset.section).toBe("archive");
      await press("ArrowUp");
      expect(chosen()?.dataset.section).toBe("menus");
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
      // A CLI whose models are typed: its ladder holds the fields.
      await act(async () => modelRouterStore.setState({ levels: { gemini: { faible: { agent: "gemini" } } } }));
      const field = document.querySelector<HTMLInputElement>('[data-tool-models="gemini"] input')!;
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

    it("leaves the workspaces alone: no tab is made for it", async () => {
      const create = vi.fn();
      mockIPC((cmd) => (cmd === "create_workspace" ? create() : cmd === "get_setting" ? null : cmd === "list_agents" || cmd === "list_shells" ? [] : undefined));
      await act(async () => openSettings());
      expect(settingsPageStore.getState().open).toBe(true);
      expect(create).not.toHaveBeenCalled();
      expect(workspacesStore.getState().workspaces).toEqual([]);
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

    it("stands where the docked frame does, on the work windows' layer, and hides the canvas's floating bars, kept mounted", () => {
      const source = readSource("settings/SettingsPage.tsx");
      expect(source).toContain("absolute z-20");
      expect(source).toContain("style={{ top: DOCK_TOP, bottom: 0, left: 0, right: home ? 0 : DOCK_RIGHT + laneInDock(place) }}");
      const view = readSource("shell/ProjectView.tsx");
      // `covered`: this page, or the chat view.
      expect(view).toContain("const covered = settingsOpen || chat.open;");
      expect(view).toContain("{canvas && !covered && <ToolRail />}");
      // The command bar keeps a draft being written: hidden, not unmounted, as are the git chip and the zoom.
      expect(view.match(/hidden=\{covered\}/g)).toHaveLength(3);
      expect(view).toMatch(/hidden=\{covered\} data-bottom-band/);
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
});

describe("the project's Settings tab", () => {
  const canvas: Workspace = { id: "c1", projectId: "p1", name: "Workspace 1", position: 0, pantheon: null, kind: "canvas", folder: null };
  const tab = (args: Record<string, unknown>): Workspace => ({
    id: "s1",
    projectId: "p1",
    name: args.name as string,
    position: 1,
    pantheon: null,
    kind: args.kind as Workspace["kind"],
    folder: null,
  });
  /** The `create_workspace` calls the backend got, and what it answers to the next one. */
  let created: Record<string, unknown>[];
  let answer: (args: Record<string, unknown>) => unknown;

  const active = () => workspacesStore.getState().workspaces.find((w) => w.id === workspacesStore.getState().activeId);
  const settled = (ms = 50) => act(async () => void (await new Promise((resolve) => setTimeout(resolve, ms))));
  /** Waits, in `act`, for what the tab does once it is drawn: the keyboard it takes, the scroll it makes. */
  const drawn = (check: () => void) => act(async () => void (await vi.waitFor(check)));

  /** A project with its canvas on screen, and the backend ready to create the Settings tab. */
  async function inProject(workspaces: Workspace[] = [canvas], activeId = "c1") {
    projectsStore.setState({ view: "project", activeId: "p1" });
    workspacesStore.setState({ projectId: "p1", workspaces, activeId, status: "ready" });
    await act(async () => root.render(<View />));
  }

  beforeEach(() => {
    created = [];
    answer = (args) => tab(args);
    mockIPC((cmd, raw) => {
      if (cmd === "get_setting") return null;
      if (cmd !== "create_workspace") return undefined;
      created.push(raw as Record<string, unknown>);
      return answer(raw as Record<string, unknown>);
    });
  });

  it("is drawn by the project view for the settings workspace, as the harness here draws it", () => {
    const view = readSource("shell/ProjectView.tsx");
    expect(view).toMatch(/<DockFrame name="data-settings-frame" open=\{kind === "settings"\}>[\s\S]{0,200}<SettingsWorkspace \/>/);
  });

  it("opens as a workspace of its own, created once, named Settings and selected, the floating page closed", async () => {
    await inProject();
    await act(async () => openSettings());
    expect(created).toEqual([{ projectId: "p1", name: "Settings", kind: "settings" }]);
    expect(workspacesStore.getState().workspaces.map((w) => w.kind)).toEqual(["canvas", "settings"]);
    expect(active()).toMatchObject({ kind: "settings", name: "Settings" });
    expect(settingsPageStore.getState().open).toBe(false);
    expect(page()).not.toBeNull();
    expect(page()!.closest("[data-settings-workspace]")).not.toBeNull();
    expect(page()!.hasAttribute("data-floating")).toBe(false);
    expect(rows().map((row) => row.textContent)).toEqual(["General", "Themes", "Chat", "Agents", "Worktrees", "Web access", "Menus", "Archive"]);
  });

  it("gives the chosen section's row the keyboard once it is drawn", async () => {
    await inProject();
    await act(async () => openSettings("agents"));
    await drawn(() => expect(document.activeElement).toBe(chosen()));
    expect(chosen()?.dataset.section).toBe("agents");
  });

  it("takes the keyboard from what opened it, the gear or the menu's item", async () => {
    await inProject();
    const gear = document.createElement("button");
    document.body.append(gear);
    gear.focus();
    await act(async () => openSettings());
    await drawn(() => expect(document.activeElement).toBe(chosen()));
    gear.remove();
  });

  it("opened again from another tab, creates nothing, selects the same tab and shows the section asked for", async () => {
    await inProject();
    await act(async () => openSettings());
    await act(async () => workspacesStore.getState().select("c1"));
    expect(page()).toBeNull();
    await act(async () => openSettings("agents"));
    expect(created).toHaveLength(1);
    expect(workspacesStore.getState().workspaces.filter((w) => w.kind === "settings")).toHaveLength(1);
    expect(workspacesStore.getState().activeId).toBe("s1");
    expect(chosen()?.dataset.section).toBe("agents");
    expect(settingsPageStore.getState().open).toBe(false);
    await drawn(() => expect(document.activeElement).toBe(chosen()));
  });

  it("opens on the section shown last", async () => {
    await inProject();
    await act(async () => openSettings("agents"));
    await act(async () => workspacesStore.getState().select("c1"));
    await act(async () => openSettings());
    expect(chosen()?.dataset.section).toBe("agents");
  });

  it("leaves the keyboard where it was when it is shown from the tab strip", async () => {
    await inProject([canvas, tab({ name: "Settings", kind: "settings" })]);
    expect(page()).toBeNull();
    const button = document.createElement("button");
    document.body.append(button);
    button.focus();
    await act(async () => workspacesStore.getState().select("s1"));
    expect(page()).not.toBeNull();
    // Long enough for a grab at the next frame, or from an observer, to have happened.
    await settled();
    expect(document.activeElement).toBe(button);
    expect(created).toEqual([]);
    button.remove();
  });

  it("leaves the keyboard to what took it while the tab was being created", async () => {
    await inProject();
    let reply!: () => void;
    answer = (args) => new Promise((resolve) => (reply = () => resolve(tab(args))));
    let opening!: Promise<void>;
    await act(async () => void (opening = openSettings()));
    expect(page()).toBeNull();
    const field = document.createElement("input");
    document.body.append(field);
    field.focus();
    await act(async () => {
      reply();
      await opening;
    });
    expect(page()).not.toBeNull();
    await settled();
    expect(document.activeElement).toBe(field);
    expect(settingsPageStore.getState().open).toBe(false);
    field.remove();
  });

  it("has no Close button, and stays on screen on Escape", async () => {
    await inProject();
    await act(async () => openSettings());
    await drawn(() => expect(document.activeElement).toBe(chosen()));
    expect(page()!.querySelector("header")).not.toBeNull();
    expect(page()!.querySelector("header button")).toBeNull();
    expect(page()!.querySelector('button[aria-label="Close settings"]')).toBeNull();
    await act(async () => void document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(page()).not.toBeNull();
    expect(active()?.kind).toBe("settings");
    expect(document.activeElement).toBe(chosen());
  });

  it("is a work window while it is the active workspace, and no longer once another tab is selected", async () => {
    await inProject();
    expect(openWorkWindows().settings).toBe(false);
    expect(settingsOpen()).toBe(false);
    expect(settingsTabOnScreen()).toBe(false);
    await act(async () => openSettings());
    expect(openWorkWindows().settings).toBe(true);
    expect(settingsOpen()).toBe(true);
    expect(settingsTabOnScreen()).toBe(true);
    expect(settingsPageStore.getState().open).toBe(false);
    await act(async () => workspacesStore.getState().select("c1"));
    expect(openWorkWindows().settings).toBe(false);
    expect(settingsOpen()).toBe(false);
    expect(settingsTabOnScreen()).toBe(false);
  });

  describe("brought into view", () => {
    const original = Element.prototype.scrollIntoView;
    const scroll = vi.fn();
    beforeEach(() => {
      scroll.mockClear();
      Element.prototype.scrollIntoView = scroll;
    });
    afterEach(() => {
      Element.prototype.scrollIntoView = original;
    });

    it("scrolls what a deep link names to the top once the tab has drawn it", async () => {
      await inProject();
      await act(async () => openSettingsAt("agents", "[data-model-levels]"));
      await drawn(() => expect(scroll).toHaveBeenCalled());
      expect(chosen()?.dataset.section).toBe("agents");
      expect(scroll).toHaveBeenCalledTimes(1);
      expect(scroll).toHaveBeenCalledWith({ block: "start" });
      expect(scroll.mock.contexts).toEqual([document.querySelector("[data-model-levels]")]);
      expect(document.querySelector("[data-model-levels]")).not.toBeNull();
    });

    it("waits for the tab when the backend answers late, and scrolls once it is there", async () => {
      await inProject();
      let reply!: () => void;
      answer = (args) => new Promise((resolve) => (reply = () => resolve(tab(args))));
      let opening!: Promise<void>;
      await act(async () => void (opening = openSettingsAt("agents", "[data-model-levels]")));
      await settled();
      expect(page()).toBeNull();
      expect(scroll).not.toHaveBeenCalled();
      await act(async () => {
        reply();
        await opening;
      });
      await drawn(() => expect(scroll).toHaveBeenCalled());
      expect(scroll).toHaveBeenCalledTimes(1);
      expect(scroll.mock.contexts).toEqual([document.querySelector("[data-model-levels]")]);
      expect(page()!.closest("[data-settings-workspace]")).not.toBeNull();
    });

    it("scrolls nothing for a plain opening", async () => {
      await inProject();
      await act(async () => openSettings("agents"));
      await settled();
      expect(scroll).not.toHaveBeenCalled();
    });
  });

  describe("when the tab cannot be created", () => {
    it("opens the floating page instead, over the canvas", async () => {
      await inProject();
      answer = () => {
        throw { kind: "db", message: "database is locked" };
      };
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      await act(async () => openSettings("agents"));
      expect(created).toHaveLength(1);
      expect(settingsPageStore.getState().open).toBe(true);
      expect(page()!.hasAttribute("data-floating")).toBe(true);
      expect(page()!.closest("[data-settings-workspace]")).toBeNull();
      expect(chosen()?.dataset.section).toBe("agents");
      expect(workspacesStore.getState().workspaces.map((w) => w.kind)).toEqual(["canvas"]);
      expect(active()?.kind).toBe("canvas");
      // The failure is told in the log, not thrown at whoever asked: nothing is left unhandled.
      expect(warn.mock.calls.filter(([said]) => String(said).includes("settings tab not opened"))).toHaveLength(1);
      expect(document.activeElement).toBe(chosen());
      warn.mockRestore();
    });

    it("opens the floating page, to the section's scroll, for a deep link too", async () => {
      await inProject();
      answer = () => {
        throw { kind: "db", message: "database is locked" };
      };
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const scroll = vi.fn();
      const original = Element.prototype.scrollIntoView;
      Element.prototype.scrollIntoView = scroll;
      try {
        await act(async () => openSettingsAt("agents", "[data-model-levels]"));
        await drawn(() => expect(scroll).toHaveBeenCalled());
        expect(settingsPageStore.getState().open).toBe(true);
        expect(scroll.mock.contexts).toEqual([document.querySelector("[data-model-levels]")]);
      } finally {
        Element.prototype.scrollIntoView = original;
        warn.mockRestore();
      }
    });
  });

  it("opens the floating page, with no tab asked of the backend, when no project is open", async () => {
    await inProject();
    projectsStore.setState({ view: "home", activeId: null });
    await act(async () => openSettings());
    expect(created).toEqual([]);
    expect(settingsPageStore.getState().open).toBe(true);
    expect(page()!.hasAttribute("data-floating")).toBe(true);
  });
});
