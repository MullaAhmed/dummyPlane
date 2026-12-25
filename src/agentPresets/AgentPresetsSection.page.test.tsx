// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { ConfirmDialog } from "@/components/ConfirmDialog";
import { answerConfirm, usePendingConfirm } from "@/components/confirm";
import { gitWindowStore } from "@/git/gitWindowStore";
import { reviewStore } from "@/review/reviewStore";
import { SettingsHost, SettingsWorkspace } from "@/settings/SettingsPage";
import { closeSettings, openSettings, settingsPageStore, stopWaitingForSettings } from "@/settings/settingsStore";
import { projectsStore } from "@/store/projects";
import { useWorkspaces, workspacesStore, type Workspace } from "@/store/workspaces";
import { showFreshPreset, showNewPreset, showPreset, showTemplate } from "./presetsIntentStore";
import { agentPresetsStore } from "./store";
import { AGENT_PRESET_TEMPLATES } from "./templates";
import { presetsKey, type AgentPreset } from "./types";

/*
 * The section inside the real Settings page: an Escape its own dialogs, lists or fields use is theirs, and the page
 * stays; a new preset's name field takes the keyboard once; what the Presets pop-up and a terminal's Edit ask for is
 * shown, in the floating page and in the project's Settings tab.
 */

vi.mock("@excalidraw/excalidraw", () => ({}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PROJECT = "proj1";

const preset = (id: string, name: string): AgentPreset => ({
  id,
  name,
  agent: "claude",
  model: null,
  effort: null,
  permission: null,
  skills: [],
  plugins: [],
  mcpServers: [],
  subagents: [],
  carriedMcpServers: [],
  instructions: "",
});

let host: HTMLDivElement;
let root: Root;
let pending: () => unknown = () => null;
/** What `claude_extensions` lists: nine skills, so a kit's list has its search. */
const SKILLS = Array.from({ length: 9 }, (_, i) => ({ id: `skill${i}`, name: `skill${i}`, source: "user", enabled: true }));

/** What the confirm dialog asks now, read through its hook. */
function PendingProbe() {
  const asked = usePendingConfirm();
  pending = () => asked;
  return null;
}

beforeEach(async () => {
  const settings = new Map<string, unknown>([[presetsKey(PROJECT), { presets: [preset("p1", "Frontend")], defaultId: null, subagentDefaultId: null }]]);
  mockIPC((cmd, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    if (cmd === "get_setting") return settings.get(a.key as string) ?? null;
    if (cmd === "set_setting") return void settings.set(a.key as string, structuredClone(a.value));
    if (cmd === "claude_extensions") return { skills: SKILLS, plugins: [], mcp: [], agents: [] };
    if (cmd === "agent_preset_missing") return [];
    // The project's Settings tab, once a project is open (the tab's tests below): the backend creates it, as for Notes.
    if (cmd === "create_workspace") return { id: "s1", projectId: PROJECT, name: a.name, position: 1, pantheon: null, kind: a.kind, folder: null };
    return undefined;
  });
  projectsStore.setState({
    projects: [{ id: PROJECT, name: "Repo", path: "D:/repo", position: 0, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 }],
    activeId: PROJECT,
    // The floating page, Settings with no project open: its Escape is the one a section's own dialog or field must keep.
    view: "home",
  });
  workspacesStore.setState({ workspaces: [], activeId: null });
  agentPresetsStore.setState({ byProject: {}, status: {}, deleted: {}, version: 0 });
  settingsPageStore.setState({ open: false, section: null });
  gitWindowStore.setState({ path: null });
  reviewStore.setState({ nodeId: null });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root.render(
      <>
        <SettingsHost />
        <ConfirmDialog />
        <PendingProbe />
      </>,
    ),
  );
  await act(async () => openSettings("agent-presets"));
  await vi.waitFor(() => expect(document.querySelector("[data-preset-editor]")).not.toBeNull());
});
afterEach(async () => {
  stopWaitingForSettings();
  answerConfirm(false);
  await act(async () => root.unmount());
  host.remove();
  document.body.innerHTML = "";
  clearMocks();
});

const escape = (target: Element) => act(async () => void target.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
const button = (label: string) => document.querySelector<HTMLButtonElement>(`[data-settings-page] button[aria-label="${label}"]`)!;
const nameField = () => document.querySelector<HTMLInputElement>('[data-preset-name] input[aria-label="Name"]')!;
const descriptionField = () => document.querySelector<HTMLInputElement>('[data-preset-description] input[aria-label="What it is for"]')!;
const dialog = () => document.querySelector<HTMLElement>("[data-new-preset-dialog]");
const previewOf = () => dialog()?.querySelector<HTMLElement>("[data-template-preview]")?.dataset.templatePreview;
const fill = (field: HTMLInputElement, text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
const openNewPreset = async () => {
  await act(async () => document.querySelector<HTMLButtonElement>("[data-settings-page] [data-new-preset]")!.click());
  await vi.waitFor(() => expect(dialog()).not.toBeNull());
};

describe("the Agent presets section in the Settings page", () => {
  it("answers an Escape in its delete question there, the page staying open", async () => {
    await act(async () => button("Delete").click());
    await vi.waitFor(() => expect(pending()).not.toBeNull());
    await escape(document.activeElement ?? document.body);
    await vi.waitFor(() => expect(pending()).toBeNull());
    expect(settingsPageStore.getState().open).toBe(true);
    expect(agentPresetsStore.getState().list(PROJECT).map((p) => p.name)).toEqual(["Frontend"]);
  });

  it("leaves an Escape in the name field to the field, the page staying open", async () => {
    const field = nameField();
    await act(async () => field.focus());
    await escape(field);
    expect(settingsPageStore.getState().open).toBe(true);
  });

  it("leaves an Escape in the description field to the field: the page stays, the stored text comes back", async () => {
    const field = descriptionField();
    await act(async () => field.focus());
    await fill(field, "Something typed");
    await escape(field);
    expect(settingsPageStore.getState().open).toBe(true);
    expect(descriptionField().value).toBe("");
    expect(agentPresetsStore.getState().get(PROJECT, "p1")?.description).toBeUndefined();
  });

  it("leaves an Escape in an open kit list to the list: it closes, the page stays", async () => {
    await act(async () => document.querySelector<HTMLElement>('[data-settings-page] [data-kit-edit="skills"]')!.click());
    await vi.waitFor(() => expect(document.querySelector('[data-kit-picker="skills"] li[data-extension]')).not.toBeNull());
    const box = document.querySelector<HTMLElement>('[data-kit-picker="skills"] li[data-extension="skill0"] [role="switch"]')!;
    await act(async () => box.focus());
    await escape(box);
    expect(document.querySelector('[data-kit-picker="skills"]')).toBeNull();
    expect(settingsPageStore.getState().open).toBe(true);
  });

  it("leaves an Escape in a kit list's search to the search: it clears, the list and the page stay", async () => {
    await act(async () => document.querySelector<HTMLElement>('[data-settings-page] [data-kit-edit="skills"]')!.click());
    await vi.waitFor(() => expect(document.querySelector('[data-kit-picker="skills"] input[aria-label="Search skills"]')).not.toBeNull());
    const search = document.querySelector<HTMLInputElement>('[data-kit-picker="skills"] input[aria-label="Search skills"]')!;
    await act(async () => search.focus());
    await fill(search, "skill1");
    await escape(search);
    expect(search.value).toBe("");
    expect(document.querySelector('[data-kit-picker="skills"]')).not.toBeNull();
    expect(settingsPageStore.getState().open).toBe(true);
  });

  it("leaves an Escape in the New preset dialog to the dialog: it closes, adding nothing, the page staying open", async () => {
    await openNewPreset();
    await escape(document.activeElement ?? document.body);
    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(settingsPageStore.getState().open).toBe(true);
    expect(agentPresetsStore.getState().list(PROJECT).map((p) => p.name)).toEqual(["Frontend"]);
  });

  it("leaves an Escape in the New preset dialog's search to the dialog too", async () => {
    await openNewPreset();
    const search = dialog()!.querySelector<HTMLInputElement>('input[aria-label="Search templates"]')!;
    await act(async () => search.focus());
    await escape(search);
    await vi.waitFor(() => expect(dialog()).toBeNull());
    expect(settingsPageStore.getState().open).toBe(true);
  });

  it("draws the page without tabs: the name, the kit, the launch fields and the instructions in one scroller", async () => {
    const page = document.querySelector<HTMLElement>("[data-settings-page]")!;
    // The page's own menu of sections has its tabs; the section has none of its own.
    expect(page.querySelector("[data-agent-presets]")).not.toBeNull();
    expect(page.querySelector("[data-agent-presets] [role=tab], [data-agent-presets] [role=tablist], [data-preset-tab], [data-section-tab]")).toBeNull();
    expect(page.querySelectorAll("[data-preset-scroll]")).toHaveLength(1);
    expect(page.querySelector("[data-preset-scroll] [data-preset-kit]")).not.toBeNull();
    expect(page.querySelector("[data-preset-scroll] [data-preset-instructions]")).not.toBeNull();
  });

  it("gives a new preset's name the keyboard once: its rename does not take it back", async () => {
    await openNewPreset();
    await act(async () => void dialog()!.querySelector<HTMLButtonElement>("[data-template-add]")!.click());
    await vi.waitFor(() => expect(nameField().value).toBe("New preset"));
    expect(document.activeElement).toBe(nameField());
    const field = nameField();
    await fill(field, "Reviewer");
    // Tab moves on: the field is left, the rename saved, the field drawn again under its new name.
    await act(async () => field.blur());
    await vi.waitFor(() => expect(nameField().value).toBe("Reviewer"));
    expect(document.activeElement).not.toBe(nameField());
  });

  it("opens on a preset the Presets pop-up made, its name field ready to type", async () => {
    await act(async () => closeSettings());
    await vi.waitFor(() => expect(document.querySelector("[data-preset-editor]")).toBeNull());
    const made = await agentPresetsStore.getState().create(PROJECT, { name: "New preset" });
    await act(async () => showFreshPreset(PROJECT, made.id));
    await vi.waitFor(() => expect(nameField()?.value).toBe("New preset"));
    expect(settingsPageStore.getState()).toMatchObject({ open: true, section: "agent-presets" });
    expect(document.activeElement).toBe(nameField());
  });

  it("opens on the preset a terminal's Edit named", async () => {
    const other = await agentPresetsStore.getState().create(PROJECT, { name: "Backend" });
    await act(async () => closeSettings());
    await vi.waitFor(() => expect(document.querySelector("[data-preset-editor]")).toBeNull());
    await act(async () => showPreset(PROJECT, other.id));
    await vi.waitFor(() => expect(document.querySelector("[data-preset-editor]")?.getAttribute("data-preset-editor")).toBe(other.id));
    expect(settingsPageStore.getState()).toMatchObject({ open: true, section: "agent-presets" });
  });

  it("opens on the New preset dialog, on its blank preset, when the Presets pop-up's New preset… asked for it", async () => {
    await act(async () => closeSettings());
    await vi.waitFor(() => expect(document.querySelector("[data-preset-editor]")).toBeNull());
    await act(async () => showNewPreset(PROJECT));
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    expect(previewOf()).toBe("blank");
    expect(settingsPageStore.getState()).toMatchObject({ open: true, section: "agent-presets" });
    expect(agentPresetsStore.getState().list(PROJECT).map((p) => p.name)).toEqual(["Frontend"]);
  });

  it("opens on the New preset dialog of a template the Presets pop-up picked", async () => {
    await act(async () => closeSettings());
    await vi.waitFor(() => expect(document.querySelector("[data-preset-editor]")).toBeNull());
    await act(async () => showTemplate(PROJECT, AGENT_PRESET_TEMPLATES[0].id));
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    expect(previewOf()).toBe(AGENT_PRESET_TEMPLATES[0].id);
    expect(agentPresetsStore.getState().list(PROJECT).map((p) => p.name)).toEqual(["Frontend"]);
  });

  // Chrome 158 (and its WebView2) answers `scrollIntoView` with a Promise: an effect that returns it hands React a
  // cleanup that is no function, and the form's unmount takes the whole section down.
  it.each(["Cancel", "Escape", "Save"])("stands after a carried server's form closes on %s, scrollIntoView answering a Promise", async (way) => {
    const scroll = vi.fn(() => Promise.resolve());
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scroll;
    const pageButton = (text: string) => [...document.querySelectorAll<HTMLButtonElement>("[data-settings-page] button")].find((b) => b.textContent?.trim() === text)!;
    const form = () => document.querySelector<HTMLFormElement>("[data-server-form]");
    try {
      // The servers a preset carries stand in the kit's MCP block: no tab to open first.
      await act(async () => pageButton("Add an MCP server").click());
      // The form brought itself into view, through the mock (by its attribute: happy-dom hands a form out as a proxy).
      expect(scroll.mock.contexts.map((element) => (element as unknown as Element).matches("[data-server-form]"))).toContain(true);

      if (way === "Escape") {
        await escape(form()!.querySelector("input")!);
      } else {
        if (way === "Save") {
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
          const [name, command] = form()!.querySelectorAll("input");
          await act(async () => {
            for (const [field, text] of [[name, "playwright"], [command, "npx"]] as const) {
              setter.call(field, text);
              field.dispatchEvent(new Event("input", { bubbles: true }));
            }
          });
        }
        await act(async () => pageButton(way).click());
      }
      await vi.waitFor(() => expect(form()).toBeNull());
      // The unmounted form's effects are cleaned up before the section is looked at.
      await act(async () => {});

      expect(document.querySelector("[data-settings-page] [data-carried-servers]")).not.toBeNull();
      expect(document.querySelector('[data-carried-server="playwright"]') !== null).toBe(way === "Save");
      // The page itself did not take the Escape the form used.
      expect(settingsPageStore.getState().open).toBe(true);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });
});

describe("the Agent presets section in the project's Settings tab", () => {
  const CANVAS: Workspace = { id: "w1", projectId: PROJECT, name: "Main", position: 0, pantheon: null, kind: "canvas", folder: null };
  const activeKind = () => workspacesStore.getState().workspaces.find((w) => w.id === workspacesStore.getState().activeId)?.kind;
  /** The project view's part here: the Settings tab while it is the workspace on screen. */
  function View() {
    const settings = useWorkspaces((s) => s.workspaces.find((w) => w.id === s.activeId)?.kind === "settings");
    return settings ? <SettingsWorkspace /> : null;
  }

  // The project opens, on its canvas; the floating page the file's set-up opened goes.
  beforeEach(async () => {
    await act(async () => closeSettings());
    projectsStore.setState({ view: "project" });
    workspacesStore.setState({ projectId: PROJECT, workspaces: [CANVAS], activeId: "w1", status: "ready" });
    await act(async () => root.render(<View />));
    // What the pop-up's button had is gone with it: nothing holds the keyboard.
    (document.activeElement as HTMLElement | null)?.blur();
  });

  it("opens on a preset the Presets pop-up made, its name field ready to type, the tab leaving it there once drawn", async () => {
    const made = await agentPresetsStore.getState().create(PROJECT, { name: "New preset" });
    await act(async () => showFreshPreset(PROJECT, made.id));
    await vi.waitFor(() => expect(nameField()?.value).toBe("New preset"));
    expect(activeKind()).toBe("settings");
    expect(settingsPageStore.getState()).toMatchObject({ open: false, section: "agent-presets" });
    expect(document.querySelector("[data-settings-workspace] [data-preset-editor]")).not.toBeNull();
    // A few frames on: the tab, drawn, gives its section's row the keyboard only when nothing took it.
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 100))));
    expect(document.activeElement).toBe(nameField());
  });

  it("opens on the New preset dialog of a template the Presets pop-up picked, the dialog keeping the keyboard", async () => {
    await act(async () => showTemplate(PROJECT, AGENT_PRESET_TEMPLATES[0].id));
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    expect(activeKind()).toBe("settings");
    expect(previewOf()).toBe(AGENT_PRESET_TEMPLATES[0].id);
    expect(agentPresetsStore.getState().list(PROJECT).map((p) => p.name)).toEqual(["Frontend"]);
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 100))));
    expect(dialog()?.contains(document.activeElement)).toBe(true);
  });

  it("opens on the New preset dialog, on its blank preset, when the Presets pop-up's New preset… asked for it", async () => {
    await act(async () => showNewPreset(PROJECT));
    await vi.waitFor(() => expect(dialog()).not.toBeNull());
    expect(activeKind()).toBe("settings");
    expect(previewOf()).toBe("blank");
    expect(agentPresetsStore.getState().list(PROJECT).map((p) => p.name)).toEqual(["Frontend"]);
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 100))));
    expect(dialog()?.contains(document.activeElement)).toBe(true);
  });

  it("opens on the preset a terminal's Edit named", async () => {
    const other = await agentPresetsStore.getState().create(PROJECT, { name: "Backend" });
    await act(async () => showPreset(PROJECT, other.id));
    await vi.waitFor(() => expect(document.querySelector("[data-settings-workspace] [data-preset-editor]")?.getAttribute("data-preset-editor")).toBe(other.id));
    expect(activeKind()).toBe("settings");
  });
});
