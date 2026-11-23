// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { agentsPanelStore, setAgentsPanel } from "@/agents/agentsPanelState";
import { launchAgent } from "@/agents/launchAgent";
import { gitWindowStore } from "@/git/gitWindowStore";
import { reviewStore } from "@/review/reviewStore";
import { settingsPageStore, stopWaitingForSettings } from "@/settings/settingsStore";
import { laneStore } from "@/shell/lane";
import { projectsStore } from "@/store/projects";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import { launchPresetAt } from "./launchPreset";
import { PresetsPanel, PresetsPanelHost } from "./PresetsPanel";
import { closePresetsPanel, installPresetsPanelFold, openPresetsPanel, presetsPanelStore, togglePresetsPanel } from "./presetsPanelState";
import { agentPresetsStore } from "./store";
import type { AgentPreset } from "./types";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/agents/launchAgent", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/agents/launchAgent")>()),
  launchAgent: vi.fn(async () => "node1"),
}));
// What a launch's arrival does on the canvas is the canvas's own; here only that the node it made arrives.
const { arriveLaunched } = vi.hoisted(() => ({ arriveLaunched: vi.fn() }));
vi.mock("@/agents/arrivals", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/agents/arrivals")>()), arriveLaunched }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PROJECT = "proj1";
const FOLDER = "D:/repo";

let host: HTMLDivElement;
let root: Root;
let stopFold: (() => void) | undefined;

const preset = (id: string, name: string, patch: Partial<AgentPreset> = {}): AgentPreset => ({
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
  ...patch,
});

const workspace = (kind: Workspace["kind"]): Workspace => ({ id: "w1", projectId: PROJECT, name: "Main", position: 0, pantheon: null, kind, folder: null });

/** The project's presets as the store holds them once read. */
const hold = (presets: AgentPreset[], defaultId: string | null = null, subagentDefaultId: string | null = null) =>
  agentPresetsStore.setState({ byProject: { [PROJECT]: { presets, defaultId, subagentDefaultId } }, status: { [PROJECT]: "ready" } });

beforeEach(() => {
  mockIPC((cmd) => (cmd === "get_setting" ? null : undefined));
  vi.mocked(launchAgent).mockClear();
  arriveLaunched.mockClear();
  projectsStore.setState({
    projects: [{ id: PROJECT, name: "Repo", path: FOLDER, position: 0, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 }],
    activeId: PROJECT,
    view: "project",
  });
  workspacesStore.setState({ projectId: PROJECT, workspaces: [workspace("canvas")], activeId: "w1" });
  agentPresetsStore.setState({ byProject: {}, status: {}, deleted: {}, version: 0 });
  agentsPanelStore.setState({ open: true, filter: "all", held: false });
  presetsPanelStore.setState({ open: false, heldAgents: false });
  settingsPageStore.setState({ open: false, section: null });
  gitWindowStore.setState({ path: null });
  reviewStore.setState({ nodeId: null });
  laneStore.setState({ occupants: [] });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  stopFold?.();
  stopFold = undefined;
  await act(async () => root.unmount());
  host.remove();
  clearMocks();
});

const panel = () => host.querySelector<HTMLElement>("aside[data-presets-panel]");
const rows = () => [...host.querySelectorAll<HTMLButtonElement>("button[data-panel-preset]")];
const rowOf = (id: string) => host.querySelector<HTMLButtonElement>(`button[data-panel-preset="${id}"]`)!;
const rowName = (row: Element) => row.querySelector("span > span")?.textContent;
const show = () => act(async () => root.render(<PresetsPanel />));

describe("the panel's list", () => {
  it("lists the repo's presets in their order, each named for what a click does, with its marks as words", async () => {
    hold([preset("a", "Alpha"), preset("b", "Beta", { skills: ["lint", "review"] }), preset("c", "Gamma")], "a", "b");
    await show();
    expect(panel()?.getAttribute("aria-label")).toBe("Presets");
    expect(rows().map((r) => r.dataset.panelPreset)).toEqual(["a", "b", "c"]);
    expect(rows().map(rowName)).toEqual(["Alpha", "Beta", "Gamma"]);
    expect(rows().map((r) => r.getAttribute("aria-label"))).toEqual(["Start an agent from Alpha", "Start an agent from Beta", "Start an agent from Gamma"]);
    const marks = (id: string) => [...rowOf(id).querySelectorAll<HTMLElement>("[data-mark]")].map((m) => [m.dataset.mark, m.textContent]);
    expect(marks("a")).toEqual([["default", "Default"]]);
    expect(marks("b")).toEqual([["subagent", "Sub-agents"]]);
    expect(marks("c")).toEqual([]);
    expect(rowOf("b").textContent).toContain("2 skills");
    expect(panel()?.textContent).toContain("Click to start an agent, or drag it onto the canvas");
    expect(host.querySelector("[data-presets-empty]")).toBeNull();
  });

  it("reads the project's presets from the database when they are not read yet", async () => {
    mockIPC((cmd) => {
      if (cmd === "get_setting") return { presets: [preset("a", "Alpha")], defaultId: null, subagentDefaultId: null };
      return undefined;
    });
    await show();
    await vi.waitFor(() => expect(rows().map(rowName)).toEqual(["Alpha"]));
  });

  it("says to open a project when none is", async () => {
    projectsStore.setState({ activeId: null });
    await show();
    expect(panel()?.textContent).toContain("Open a project to see its agent presets");
    expect(rows()).toEqual([]);
  });

  it("holds the right lane while it is on screen, and gives it up when it goes", async () => {
    hold([preset("a", "Alpha")]);
    await show();
    expect(laneStore.getState().occupants).toContain("presets");
    await act(async () => root.render(null));
    expect(laneStore.getState().occupants).not.toContain("presets");
  });
});

describe("starting an agent from a preset", () => {
  it("launches Claude from the preset's id on a click, then lets the new node arrive", async () => {
    hold([preset("a", "Alpha"), preset("b", "Beta")]);
    await show();
    await act(async () => rowOf("b").click());
    await vi.waitFor(() => expect(launchAgent).toHaveBeenCalledTimes(1));
    expect(launchAgent).toHaveBeenCalledWith("claude", expect.any(Object), expect.objectContaining({ x: expect.any(Number), y: expect.any(Number) }), "b");
    await vi.waitFor(() => expect(arriveLaunched).toHaveBeenCalledWith("node1"));
  });

  it("starts each preset from its own row", async () => {
    hold([preset("a", "Alpha"), preset("b", "Beta")]);
    await show();
    await act(async () => rowOf("a").click());
    await act(async () => rowOf("b").click());
    await vi.waitFor(() => expect(launchAgent).toHaveBeenCalledTimes(2));
    expect(vi.mocked(launchAgent).mock.calls.map((call) => call[3])).toEqual(["a", "b"]);
  });

  it("can be dragged onto the canvas while one is shown", async () => {
    hold([preset("a", "Alpha")]);
    await show();
    expect(rowOf("a").getAttribute("draggable")).toBe("true");
    expect(rowOf("a").getAttribute("aria-disabled")).toBe("false");
  });

  it("launches nothing without a canvas: the rows are greyed and say why", async () => {
    workspacesStore.setState({ workspaces: [workspace("code")], activeId: "w1" });
    hold([preset("a", "Alpha")]);
    await show();
    expect(rowOf("a").getAttribute("aria-disabled")).toBe("true");
    expect(rowOf("a").getAttribute("draggable")).toBe("false");
    expect(panel()?.textContent).toContain("Show a canvas to start an agent from a preset");
    await act(async () => rowOf("a").click());
    expect(launchAgent).not.toHaveBeenCalled();
    expect(await launchPresetAt("a")).toBeNull();
    expect(launchAgent).not.toHaveBeenCalled();
  });

  it("launches nothing on the notes page or with no workspace on screen", async () => {
    hold([preset("a", "Alpha")]);
    await show();
    workspacesStore.setState({ workspaces: [workspace("notes")], activeId: "w1" });
    expect(await launchPresetAt("a")).toBeNull();
    workspacesStore.setState({ activeId: null });
    expect(await launchPresetAt("a")).toBeNull();
    expect(launchAgent).not.toHaveBeenCalled();
  });

  it("starts again once a canvas is on screen", async () => {
    workspacesStore.setState({ workspaces: [workspace("code")], activeId: "w1" });
    hold([preset("a", "Alpha")]);
    await show();
    await act(async () => workspacesStore.setState({ workspaces: [workspace("canvas")], activeId: "w1" }));
    expect(rowOf("a").getAttribute("aria-disabled")).toBe("false");
    await act(async () => rowOf("a").click());
    await vi.waitFor(() => expect(launchAgent).toHaveBeenCalledWith("claude", expect.any(Object), expect.any(Object), "a"));
  });

  it("drops an agent where the preset was dropped", async () => {
    await launchPresetAt("a", { x: 400, y: 300 });
    expect(launchAgent).toHaveBeenCalledWith("claude", expect.any(Object), expect.objectContaining({ x: expect.any(Number), y: expect.any(Number) }), "a");
  });
});

describe("with no preset", () => {
  // In a project Settings opens as a workspace tab of its own: the backend creates it, as it does for Notes.
  beforeEach(() =>
    mockIPC((cmd, raw) => {
      if (cmd === "get_setting") return null;
      if (cmd !== "create_workspace") return undefined;
      const { name, kind } = raw as { name: string; kind: Workspace["kind"] };
      return { id: "s1", projectId: PROJECT, name, position: 1, pantheon: null, kind, folder: null };
    }),
  );
  // A Settings tab asked for waits for its page to be drawn: no page is here, and the wait must not reach the next test.
  afterEach(() => stopWaitingForSettings());
  const activeKind = () => workspacesStore.getState().workspaces.find((w) => w.id === workspacesStore.getState().activeId)?.kind;

  it("says what presets are in one line, and its link opens Settings on Agent presets", async () => {
    hold([]);
    await show();
    const empty = host.querySelector<HTMLElement>("[data-presets-empty]")!;
    expect(empty.querySelector("p")?.textContent).toBe("A preset sets up an agent terminal in advance: its model, skills, plugins, MCP servers and instructions, for this repo");
    expect(rows()).toEqual([]);
    const edit = empty.querySelector<HTMLButtonElement>("button[data-edit-presets]")!;
    expect(edit.textContent).toBe("Edit presets");
    await act(async () => edit.click());
    expect(activeKind()).toBe("settings");
    expect(settingsPageStore.getState()).toMatchObject({ open: false, section: "agent-presets" });
  });

  it("keeps its way to Settings under a list too", async () => {
    hold([preset("a", "Alpha")]);
    await show();
    const edit = panel()!.querySelector<HTMLButtonElement>("button[data-edit-presets]")!;
    expect(edit.textContent).toBe("Edit presets");
    await act(async () => edit.click());
    expect(activeKind()).toBe("settings");
    expect(settingsPageStore.getState()).toMatchObject({ open: false, section: "agent-presets" });
  });
});

describe("among the right lane's panels", () => {
  it("folds an open Agents panel while it is open, and gives it back when it closes", () => {
    expect(agentsPanelStore.getState().open).toBe(true);
    openPresetsPanel();
    expect(presetsPanelStore.getState()).toEqual({ open: true, heldAgents: true });
    expect(agentsPanelStore.getState()).toMatchObject({ open: false, held: true });
    closePresetsPanel();
    expect(presetsPanelStore.getState()).toEqual({ open: false, heldAgents: false });
    expect(agentsPanelStore.getState()).toMatchObject({ open: true, held: false });
  });

  it("leaves an Agents panel that was closed closed", () => {
    agentsPanelStore.setState({ open: false, held: false });
    openPresetsPanel();
    expect(presetsPanelStore.getState().heldAgents).toBe(false);
    closePresetsPanel();
    expect(agentsPanelStore.getState()).toMatchObject({ open: false, held: false });
  });

  it("opens and closes from the rail's button again", () => {
    togglePresetsPanel();
    expect(presetsPanelStore.getState().open).toBe(true);
    togglePresetsPanel();
    expect(presetsPanelStore.getState().open).toBe(false);
    expect(agentsPanelStore.getState().open).toBe(true);
  });

  it("does not give the Agents panel back while a work window holds the place", () => {
    openPresetsPanel();
    gitWindowStore.setState({ path: "D:/repo" });
    closePresetsPanel();
    expect(agentsPanelStore.getState()).toMatchObject({ open: false, held: true });
  });

  it("closes when the Agents panel is opened, the Agents panel's choice winning", () => {
    stopFold = installPresetsPanelFold();
    openPresetsPanel();
    expect(presetsPanelStore.getState().open).toBe(true);
    setAgentsPanel(true);
    expect(presetsPanelStore.getState().open).toBe(false);
    expect(agentsPanelStore.getState()).toMatchObject({ open: true, held: false });
  });

  it("closes when a work window opens", () => {
    stopFold = installPresetsPanelFold();
    openPresetsPanel();
    settingsPageStore.setState({ open: true, section: null });
    expect(presetsPanelStore.getState().open).toBe(false);
  });

  it("gives way to the Agents panel only once its fold is installed", () => {
    openPresetsPanel();
    setAgentsPanel(true);
    expect(presetsPanelStore.getState().open).toBe(true);
  });

  it("is drawn by its host only while open, the host installing the fold", async () => {
    hold([preset("a", "Alpha")]);
    await act(async () => root.render(<PresetsPanelHost fallback={() => null} />));
    expect(panel()).toBeNull();
    await act(async () => openPresetsPanel());
    expect(panel()).not.toBeNull();
    await act(async () => setAgentsPanel(true));
    expect(panel()).toBeNull();
    expect(presetsPanelStore.getState().open).toBe(false);
  });

  it("closes from its Close button, the Agents panel it folded coming back", async () => {
    hold([preset("a", "Alpha")]);
    await act(async () => root.render(<PresetsPanelHost fallback={() => null} />));
    await act(async () => openPresetsPanel());
    expect(agentsPanelStore.getState().open).toBe(false);
    await act(async () => panel()!.querySelector<HTMLButtonElement>('button[aria-label="Close presets"]')!.click());
    expect(panel()).toBeNull();
    expect(agentsPanelStore.getState().open).toBe(true);
  });
});
