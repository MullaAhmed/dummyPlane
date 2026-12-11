// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { agentsPanelStore } from "@/agents/agentsPanelState";
import { agentsStore } from "@/agents/agentsStore";
import { pendingUiRequest } from "@/commands/uiRequests";
import { launchAgent } from "@/agents/launchAgent";
import { toastError } from "@/lib/errorToast";
import { settingsPageStore, stopWaitingForSettings } from "@/settings/settingsStore";
import { laneStore } from "@/shell/lane";
import { projectsStore } from "@/store/projects";
import { workspacesStore, type Workspace } from "@/store/workspaces";
import { launchPresetAt } from "./launchPreset";
import { endPresetDrag, PRESET_DRAG_MIME } from "./presetDrag";
import { PresetsButton } from "./PresetsPanel";
import { presetsIntentStore } from "./presetsIntentStore";
import { propose, resetProposals } from "./proposals";
import { agentPresetsStore } from "./store";
import { agentPresetsMessages } from "./messages";
import { AGENT_PRESET_TEMPLATES, type AgentPresetTemplate } from "./templates";
import { presetsKey, type AgentPreset } from "./types";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/lib/errorToast", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/errorToast")>()), toastError: vi.fn() }));
vi.mock("@/agents/launchAgent", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/agents/launchAgent")>()),
  launchAgent: vi.fn(async () => "node1"),
}));
// What a launch's arrival does on the canvas is the canvas's own; here only that the node it made arrives.
const { arriveLaunched } = vi.hoisted(() => ({ arriveLaunched: vi.fn() }));
vi.mock("@/agents/arrivals", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/agents/arrivals")>()), arriveLaunched }));

// A tab that is no canvas brings the last canvas back before a start: here that is selecting it, its scene drawn.
const { bringCanvas } = vi.hoisted(() => ({ bringCanvas: vi.fn() }));
vi.mock("@/canvas/canvasOnScreen", () => ({ canvasOnScreen: bringCanvas }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const PROJECT = "proj1";
const FOLDER = "D:/repo";

let host: HTMLDivElement;
let root: Root;
/** The database's settings, as the faked backend keeps them. */
let settings: Map<string, unknown>;
/** What `list_agents` finds on this PC: Claude, by default. */
let installedAgents: { id: string; available: boolean }[];
/** What a start from a preset here would go without: the backend's answer to `agent_preset_missing`. */
let missingHere: unknown[] = [];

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
const hold = (presets: AgentPreset[], defaultId: string | null = null, subagentDefaultId: string | null = null) => {
  settings.set(presetsKey(PROJECT), { presets, defaultId, subagentDefaultId });
  agentPresetsStore.setState({ byProject: { [PROJECT]: { presets, defaultId, subagentDefaultId } }, status: { [PROJECT]: "ready" } });
};

const playwright: AgentPresetTemplate = {
  id: "playwright",
  description: () => "Drives a browser to check a page",
  preset: { name: "Playwright", mcpServers: ["playwright"], instructions: "Shoot each page" },
};

beforeEach(() => {
  settings = new Map();
  installedAgents = [{ id: "claude", available: true }];
  missingHere = [];
  agentsStore.setState({ agents: [], shells: [], loaded: false });
  mockIPC((cmd, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    if (cmd === "get_setting") return settings.get(a.key as string) ?? null;
    if (cmd === "set_setting") {
      settings.set(a.key as string, structuredClone(a.value));
      return null;
    }
    // In a project Settings opens as a workspace tab of its own: the backend creates it, as it does for Notes.
    if (cmd === "agent_preset_missing") return missingHere;
    if (cmd === "list_agents") return installedAgents;
    if (cmd === "list_shells") return [];
    if (cmd === "create_workspace") return { id: "s1", projectId: PROJECT, name: a.name, position: 1, pantheon: null, kind: a.kind, folder: null };
    return undefined;
  });
  vi.mocked(launchAgent).mockClear();
  bringCanvas.mockReset();
  bringCanvas.mockResolvedValue(null);
  vi.mocked(toastError).mockClear();
  arriveLaunched.mockClear();
  projectsStore.setState({
    projects: [{ id: PROJECT, name: "Repo", path: FOLDER, position: 0, lastOpenedAt: 0, workspaceCount: 1, missing: false, liveAgents: 0 }],
    activeId: PROJECT,
    view: "project",
  });
  workspacesStore.setState({ projectId: PROJECT, workspaces: [workspace("canvas")], activeId: "w1" });
  agentPresetsStore.setState({ byProject: {}, status: {}, deleted: {}, version: 0 });
  agentsPanelStore.setState({ open: true, filter: "all", held: false });
  settingsPageStore.setState({ open: false, section: null });
  presetsIntentStore.setState({ intent: null });
  laneStore.setState({ occupants: [] });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  // A Settings tab asked for waits for its page to be drawn: no page is here, and the wait must not reach the next test.
  stopWaitingForSettings();
  endPresetDrag();
  await act(async () => root.unmount());
  host.remove();
  document.body.innerHTML = "";
  clearMocks();
});

const panel = () => document.body.querySelector<HTMLElement>("[data-presets-panel]");
/** The kind of the workspace on screen: "settings" once Settings has opened as the project's tab. */
const activeKind = () => workspacesStore.getState().workspaces.find((w) => w.id === workspacesStore.getState().activeId)?.kind;
const rows = () => [...document.body.querySelectorAll<HTMLButtonElement>("button[data-panel-preset]")];
const rowOf = (id: string) => document.body.querySelector<HTMLButtonElement>(`button[data-panel-preset="${id}"]`)!;
const rowName = (row: Element) => row.querySelector("span > span")?.textContent;
const toggle = () => host.querySelector<HTMLButtonElement>("button[data-presets-toggle]")!;
const render = (templates: readonly AgentPresetTemplate[] = [playwright]) => act(async () => root.render(<PresetsButton templates={templates} />));
const show = async (templates?: readonly AgentPresetTemplate[]) => {
  await render(templates);
  await act(async () => toggle().click());
};
const press = (element: Element) => act(async () => void (element as HTMLElement).click());
const bodyNew = () => panel()!.querySelector<HTMLButtonElement>("[data-presets-footer] button[data-new-preset], [data-presets-empty] button[data-new-preset]")!;
const templateTrigger = () => panel()!.querySelector<HTMLButtonElement>("button[data-template-menu]")!;
const openTemplates = async () =>
  act(async () => void templateTrigger().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true, cancelable: true, button: 0, pointerType: "mouse" })));
const pickTemplate = async (id: string) => {
  await openTemplates();
  await act(async () => void document.querySelector<HTMLElement>(`[data-template="${id}"]`)!.click());
};

/** A drag event as the webview sends it: the dataTransfer the app reads and sets. */
function dragEvent(type: string, init: { types?: string[]; dropEffect?: string; x?: number; y?: number } = {}) {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: init.x ?? 0, clientY: init.y ?? 0 });
  const data = { types: init.types ?? [], dropEffect: init.dropEffect ?? "none", effectAllowed: "", setData: vi.fn() };
  Object.defineProperty(event, "dataTransfer", { value: data });
  return { event, data };
}

describe("the pop-up", () => {
  it("opens from the rail's button beside it, to its left, marked for the toasts to lift clear of, under <body>", async () => {
    hold([preset("a", "Alpha")]);
    await render();
    expect(panel()).toBeNull();
    expect(toggle().getAttribute("aria-label")).toBe("Presets");
    await act(async () => toggle().click());
    expect(panel()).not.toBeNull();
    expect(panel()!.getAttribute("aria-label")).toBe("Presets");
    expect(panel()!.getAttribute("data-side")).toBe("left");
    expect(panel()!.hasAttribute("data-rail-overlay")).toBe(true);
    // shell/toastLift.ts watches <body>'s children: the portal it opens in is one.
    let portal: HTMLElement = panel()!;
    while (portal.parentElement && portal.parentElement !== document.body) portal = portal.parentElement;
    expect(portal.parentElement).toBe(document.body);
    expect(toggle().getAttribute("aria-expanded")).toBe("true");
  });

  it("closes from its Close, from Escape and from its button again", async () => {
    hold([preset("a", "Alpha")]);
    await show();
    await press(panel()!.querySelector('button[aria-label="Close presets"]')!);
    expect(panel()).toBeNull();
    await act(async () => toggle().click());
    expect(panel()).not.toBeNull();
    await act(async () => void panel()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })));
    expect(panel()).toBeNull();
    await act(async () => toggle().click());
    await act(async () => toggle().click());
    expect(panel()).toBeNull();
  });

  it("holds no lane and folds nothing: the Agents panel stays as it was, open or not", async () => {
    hold([preset("a", "Alpha")]);
    await show();
    expect(laneStore.getState().occupants).toEqual([]);
    expect(agentsPanelStore.getState()).toMatchObject({ open: true, held: false });
    await press(panel()!.querySelector('button[aria-label="Close presets"]')!);
    expect(agentsPanelStore.getState()).toMatchObject({ open: true, held: false });
    agentsPanelStore.setState({ open: false });
    await act(async () => toggle().click());
    expect(agentsPanelStore.getState()).toMatchObject({ open: false, held: false });
  });

  it("is off in no project: its button is greyed", async () => {
    projectsStore.setState({ activeId: null });
    await render();
    expect(toggle().disabled).toBe(true);
  });

  it("takes the keyboard to the first preset when it opens", async () => {
    hold([preset("a", "Alpha"), preset("b", "Beta")]);
    await show();
    expect(document.activeElement).toBe(rowOf("a"));
  });

  it("reads the repo's presets before it first opens, so the keyboard lands on the first one, not on Close", async () => {
    // Saved, not yet read: the button reads them as it mounts, ahead of the first click.
    settings.set(presetsKey(PROJECT), { presets: [preset("a", "Alpha"), preset("b", "Beta")], defaultId: null, subagentDefaultId: null });
    await render();
    await vi.waitFor(() => expect(agentPresetsStore.getState().status[PROJECT]).toBe("ready"));
    await act(async () => toggle().click());
    expect(document.activeElement).toBe(rowOf("a"));
  });
});

describe("the panel's list", () => {
  it("lists the repo's presets in their order, each named for what a click does, with its marks as words", async () => {
    hold([preset("a", "Alpha"), preset("b", "Beta", { skills: ["lint", "review"] }), preset("c", "Gamma")], "a", "b");
    await show();
    expect(rows().map((r) => r.dataset.panelPreset)).toEqual(["a", "b", "c"]);
    expect(rows().map(rowName)).toEqual(["Alpha", "Beta", "Gamma"]);
    expect(rows().map((r) => r.getAttribute("aria-label"))).toEqual(["Start an agent from Alpha", "Start an agent from Beta", "Start an agent from Gamma"]);
    const marks = (id: string) => [...rowOf(id).querySelectorAll<HTMLElement>("[data-mark]")].map((m) => [m.dataset.mark, m.textContent]);
    expect(marks("a")).toEqual([["default", "Default"]]);
    expect(marks("b")).toEqual([["subagent", "Sub-agents"]]);
    expect(marks("c")).toEqual([]);
    // They stand after the facts, on the line under the name: the name keeps its line whole.
    const mark = rowOf("a").querySelector("[data-mark]")!;
    expect(mark.parentElement!.parentElement!.firstElementChild?.hasAttribute("data-preset-summary")).toBe(true);
    expect(rowOf("a").querySelector("[title]")!.contains(mark)).toBe(false);
    expect(rowOf("b").textContent).toContain("2 skills");
    expect(panel()?.textContent).toContain("Click to start an agent, or drag it onto the canvas");
    expect(document.body.querySelector("[data-presets-empty]")).toBeNull();
  });

  it("marks a preset a start here would go without a plugin for, and none that is whole", async () => {
    missingHere = [{ kind: "plugin", name: "figma@claude", reason: "notInstalled" }];
    hold([preset("a", "Alpha", { plugins: ["figma@claude"] })]);
    await show();
    await vi.waitFor(() => expect(rowOf("a").querySelector("[data-preset-missing]")?.textContent).toBe("1 missing"));
    expect(rowOf("a").querySelector("[data-preset-missing]")?.getAttribute("title")).toBe("figma@claude");
  });

  it("marks nothing on a preset that is whole", async () => {
    hold([preset("a", "Alpha")]);
    await show();
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));
    expect(rowOf("a").querySelector("[data-preset-missing]")).toBeNull();
  });

  it("reads the project's presets from the database when they are not read yet", async () => {
    settings.set(presetsKey(PROJECT), { presets: [preset("a", "Alpha")], defaultId: null, subagentDefaultId: null });
    await show();
    await vi.waitFor(() => expect(rows().map(rowName)).toEqual(["Alpha"]));
  });

  it("says to open a project when none is", async () => {
    await render();
    await act(async () => toggle().click());
    await act(async () => projectsStore.setState({ activeId: null }));
    expect(panel()?.textContent).toContain("Open a project to see its agent presets");
    expect(rows()).toEqual([]);
    // Presets are made from the foot: with no project there is none.
    expect(panel()!.querySelector("button[data-new-preset]")).toBeNull();
  });
});

describe("starting an agent from a preset", () => {
  it("launches Claude from the preset's id on a click, lets the new node arrive, and goes", async () => {
    hold([preset("a", "Alpha"), preset("b", "Beta")]);
    await show();
    await act(async () => rowOf("b").click());
    await vi.waitFor(() => expect(launchAgent).toHaveBeenCalledTimes(1));
    expect(launchAgent).toHaveBeenCalledWith("claude", expect.any(Object), expect.objectContaining({ x: expect.any(Number), y: expect.any(Number) }), "b");
    await vi.waitFor(() => expect(arriveLaunched).toHaveBeenCalledWith("node1"));
    await vi.waitFor(() => expect(panel()).toBeNull());
  });

  it("starts each preset from its own row, one at a time", async () => {
    hold([preset("a", "Alpha"), preset("b", "Beta")]);
    await show();
    await act(async () => rowOf("a").click());
    await vi.waitFor(() => expect(panel()).toBeNull());
    await act(async () => toggle().click());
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

  it("starts on the last canvas from a tab that is none, bringing it back: the row says so and takes no drag", async () => {
    const canvas = { ...workspace("canvas"), id: "w2", name: "Canvas" };
    workspacesStore.setState({ workspaces: [{ ...workspace("settings"), name: "Settings" }, canvas], activeId: "w1" });
    bringCanvas.mockImplementation(async () => {
      workspacesStore.setState({ activeId: "w2" });
      return {} as never;
    });
    hold([preset("a", "Alpha")]);
    await show();
    expect(rowOf("a").getAttribute("aria-disabled")).toBe("false");
    expect(rowOf("a").getAttribute("draggable")).toBe("false");
    expect(panel()?.textContent).toContain("Starts on your last canvas");
    expect(panel()?.textContent).not.toContain("Open a canvas");
    await act(async () => rowOf("a").click());
    await vi.waitFor(() => expect(launchAgent).toHaveBeenCalledWith("claude", expect.any(Object), expect.any(Object), "a"));
    expect(bringCanvas).toHaveBeenCalledTimes(1);
    expect(workspacesStore.getState().activeId).toBe("w2");
    await vi.waitFor(() => expect(panel()).toBeNull());
  });

  it("launches nothing without a canvas, and stays: the rows are greyed and say why", async () => {
    workspacesStore.setState({ workspaces: [workspace("code")], activeId: "w1" });
    hold([preset("a", "Alpha")]);
    await show();
    expect(rowOf("a").getAttribute("aria-disabled")).toBe("true");
    expect(rowOf("a").getAttribute("draggable")).toBe("false");
    expect(panel()?.textContent).toContain("Open a canvas to start an agent from a preset");
    await act(async () => rowOf("a").click());
    expect(launchAgent).not.toHaveBeenCalled();
    expect(panel()).not.toBeNull();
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

  it("shows the CLI each preset runs on, by its mark", async () => {
    hold([preset("a", "Alpha")]);
    await show();
    expect(rowOf("a").querySelector('[data-preset-agent="claude"]')).not.toBeNull();
  });

  describe("on a PC without its CLI", () => {
    beforeEach(() => {
      installedAgents = [{ id: "claude", available: false }];
    });

    it("greys the row with \"Claude not installed\" and an Install beside it, and starts nothing on a click", async () => {
      hold([preset("a", "Alpha")]);
      await show();
      await vi.waitFor(() => expect(rowOf("a").getAttribute("aria-disabled")).toBe("true"));
      expect(rowOf("a").getAttribute("draggable")).toBe("false");
      expect(rowOf("a").querySelector("[data-preset-summary]")!.textContent).toBe("Claude not installed");
      await act(async () => rowOf("a").click());
      expect(launchAgent).not.toHaveBeenCalled();
      expect(panel()).not.toBeNull();
    });

    it("opens the ＋ menu's install step from its Install, and the pop-up goes", async () => {
      hold([preset("a", "Alpha")]);
      await show();
      const install = await vi.waitFor(() => {
        const button = document.body.querySelector<HTMLButtonElement>('[data-install-agent="claude"]');
        expect(button).not.toBeNull();
        return button!;
      });
      expect(install.getAttribute("aria-label")).toBe("Install Claude");
      await press(install);
      expect(pendingUiRequest()).toEqual({ kind: "agentMenu", view: { install: "claude" } });
      await vi.waitFor(() => expect(panel()).toBeNull());
    });

    it("starts no other CLI for a drop either: it says what is missing", async () => {
      hold([preset("a", "Alpha")]);
      await expect(launchPresetAt("a", { x: 400, y: 300 })).resolves.toBeNull();
      expect(launchAgent).not.toHaveBeenCalled();
      expect(toastError).toHaveBeenCalledWith("Claude is not installed", { next: "Install it from the ＋ menu, then start the preset again" });
    });
  });

  it("drops an agent where the preset was dropped", async () => {
    await launchPresetAt("a", { x: 400, y: 300 });
    expect(launchAgent).toHaveBeenCalledWith("claude", expect.any(Object), expect.objectContaining({ x: expect.any(Number), y: expect.any(Number) }), "a");
  });
});

describe("dragging a preset out of the pop-up", () => {
  /** A frame later: the pop-up goes inert after the dragstart, never in it. */
  const tick = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 5))));
  const canvasOf = () => {
    const canvas = document.createElement("div");
    canvas.className = "excalidraw";
    document.body.append(canvas);
    return canvas;
  };

  it("stays mounted at the drag's start, carrying the preset, then lets the pointer through and shows nothing", async () => {
    hold([preset("a", "Alpha")]);
    await show();
    const source = rowOf("a");
    const { event, data } = dragEvent("dragstart");
    // Not inside an act, which could outwait the frame: what the dragstart itself leaves is read as it returns.
    source.dispatchEvent(event);
    expect(data.setData).toHaveBeenCalledWith(PRESET_DRAG_MIME, "a");
    // Its source stays where it is, and nothing changes in the start itself: a drag whose source changes there is cancelled.
    expect(panel()).not.toBeNull();
    expect(source.isConnected).toBe(true);
    expect(panel()!.hasAttribute("data-dragging")).toBe(false);
    await tick();
    // A drop on the strip it covers then reaches the canvas under it.
    expect(panel()!.hasAttribute("data-dragging")).toBe(true);
    expect(panel()!.className).toContain("pointer-events-none");
    expect(panel()!.className).toContain("opacity-0");
    expect(source.isConnected).toBe(true);
    // A modal popover would put `pointer-events: none` on the page: the canvas would never hear the drop.
    expect(document.body.style.pointerEvents).not.toBe("none");
  });

  it("shows again, as it was, when the drag ends with no drop taken", async () => {
    hold([preset("a", "Alpha")]);
    await show();
    await act(async () => void rowOf("a").dispatchEvent(dragEvent("dragstart").event));
    await tick();
    await act(async () => void rowOf("a").dispatchEvent(dragEvent("dragend").event));
    expect(panel()).not.toBeNull();
    expect(panel()!.hasAttribute("data-dragging")).toBe(false);
    expect(panel()!.className).not.toContain("pointer-events-none");
  });

  it("never goes inert for a drag that ended before the frame", async () => {
    hold([preset("a", "Alpha")]);
    await show();
    await act(async () => {
      rowOf("a").dispatchEvent(dragEvent("dragstart").event);
      rowOf("a").dispatchEvent(dragEvent("dragend").event);
    });
    await tick();
    expect(panel()!.hasAttribute("data-dragging")).toBe(false);
  });

  it("shows again at a press, whatever ended the drag", async () => {
    hold([preset("a", "Alpha")]);
    await show();
    await act(async () => void rowOf("a").dispatchEvent(dragEvent("dragstart").event));
    await tick();
    expect(panel()!.hasAttribute("data-dragging")).toBe(true);
    await act(async () => void document.body.dispatchEvent(new Event("pointerdown", { bubbles: true })));
    if (!panel()) await act(async () => toggle().click());
    expect(panel()!.hasAttribute("data-dragging")).toBe(false);
  });

  it("starts the agent where the drop lands on the canvas, and the pop-up goes at once, shown whole when it opens again", async () => {
    hold([preset("a", "Alpha")]);
    await show();
    const canvas = canvasOf();
    await act(async () => void rowOf("a").dispatchEvent(dragEvent("dragstart").event));
    await tick();
    const over = dragEvent("dragover", { types: [PRESET_DRAG_MIME], x: 400, y: 300 });
    canvas.dispatchEvent(over.event);
    // The canvas takes the drag: the drop is allowed there.
    expect(over.event.defaultPrevented).toBe(true);
    expect(over.data.dropEffect).toBe("copy");
    await act(async () => void canvas.dispatchEvent(dragEvent("drop", { types: [PRESET_DRAG_MIME], x: 400, y: 300 }).event));
    // Its source went with it: no dragend comes, and the pop-up does not wait for one.
    expect(panel()).toBeNull();
    await vi.waitFor(() => expect(launchAgent).toHaveBeenCalledWith("claude", expect.any(Object), expect.objectContaining({ x: expect.any(Number), y: expect.any(Number) }), "a"));
    await act(async () => toggle().click());
    expect(panel()).not.toBeNull();
    expect(panel()!.hasAttribute("data-dragging")).toBe(false);
  });

  it("starts nothing for a drop on the pop-up itself: it is not the canvas, and it stays", async () => {
    hold([preset("a", "Alpha")]);
    await show();
    await act(async () => void rowOf("a").dispatchEvent(dragEvent("dragstart").event));
    const over = dragEvent("dragover", { types: [PRESET_DRAG_MIME] });
    rowOf("a").dispatchEvent(over.event);
    expect(over.event.defaultPrevented).toBe(false);
    await act(async () => void rowOf("a").dispatchEvent(dragEvent("drop", { types: [PRESET_DRAG_MIME] }).event));
    expect(launchAgent).not.toHaveBeenCalled();
    expect(panel()).not.toBeNull();
  });
});

describe("with no preset", () => {
  it("says what presets are in one line, and offers New preset, New from template and Edit presets", async () => {
    hold([]);
    await show();
    const empty = document.body.querySelector<HTMLElement>("[data-presets-empty]")!;
    expect(empty.querySelector("p")?.textContent).toBe("Model, skills, plugins, servers and instructions for one kind of agent");
    expect(rows()).toEqual([]);
    expect(empty.querySelector("button[data-new-preset]")?.textContent).toBe("New preset");
    expect(empty.querySelector("button[data-template-menu]")?.textContent).toBe("New from template");
    expect(empty.querySelector("button[data-edit-presets]")?.textContent).toBe("Edit presets");
    expect(panel()!.querySelector("[data-presets-footer]")).toBeNull();
  });

  it("opens Settings on Agent presets from Edit presets, and the pop-up goes", async () => {
    hold([]);
    await show();
    await press(document.body.querySelector("[data-presets-empty] button[data-edit-presets]")!);
    await vi.waitFor(() => expect(activeKind()).toBe("settings"));
    expect(settingsPageStore.getState()).toMatchObject({ open: false, section: "agent-presets" });
    expect(presetsIntentStore.getState().intent).toBeNull();
    expect(panel()).toBeNull();
  });

  it("makes a blank preset from its New preset, the way the section does", async () => {
    hold([]);
    await show();
    await press(document.body.querySelector("[data-presets-empty] button[data-new-preset]")!);
    await vi.waitFor(() => expect(activeKind()).toBe("settings"));
    expect(settingsPageStore.getState()).toMatchObject({ open: false, section: "agent-presets" });
    expect(agentPresetsStore.getState().list(PROJECT).map((p) => p.name)).toEqual(["New preset"]);
  });
});

describe("under a list", () => {
  it("keeps its way to Settings, which closes the pop-up", async () => {
    hold([preset("a", "Alpha")]);
    await show();
    const edit = panel()!.querySelector<HTMLButtonElement>("[data-presets-footer] button[data-edit-presets]")!;
    expect(edit.textContent).toBe("Edit presets");
    await press(edit);
    await vi.waitFor(() => expect(activeKind()).toBe("settings"));
    expect(settingsPageStore.getState()).toMatchObject({ open: false, section: "agent-presets" });
    expect(presetsIntentStore.getState().intent).toBeNull();
    expect(panel()).toBeNull();
  });

  it("offers New preset and New from template beside it, in its foot only: its header has the one Close", async () => {
    hold([preset("a", "Alpha")]);
    await show();
    const footer = panel()!.querySelector<HTMLElement>("[data-presets-footer]")!;
    expect([...footer.querySelectorAll("button")].map((b) => b.textContent?.trim())).toEqual(["New preset", "New from template", "Edit presets"]);
    const header = [...panel()!.querySelectorAll<HTMLButtonElement>("header button")];
    expect(header.map((b) => b.getAttribute("aria-label"))).toEqual(["Close presets"]);
    expect(panel()!.querySelectorAll("button[data-new-preset]")).toHaveLength(1);
  });
});

describe("New preset", () => {
  it("makes a blank preset under a free name, opens Settings on it ready to type, and goes", async () => {
    hold([preset("a", "New preset")]);
    await show();
    await press(bodyNew());
    await vi.waitFor(() => expect(activeKind()).toBe("settings"));
    expect(settingsPageStore.getState()).toMatchObject({ open: false, section: "agent-presets" });
    const made = agentPresetsStore.getState().list(PROJECT).find((p) => p.name === "New preset (2)")!;
    expect(made).toBeDefined();
    expect(presetsIntentStore.getState().intent).toEqual({ kind: "fresh", projectId: PROJECT, presetId: made.id });
    expect(panel()).toBeNull();
    // It was saved, not only drawn.
    expect((settings.get(presetsKey(PROJECT)) as { presets: AgentPreset[] }).presets.map((p) => p.name)).toEqual(["New preset", "New preset (2)"]);
  });

  it("makes one preset from two quick presses", async () => {
    hold([preset("a", "Alpha")]);
    await show();
    const plus = bodyNew();
    await act(async () => {
      plus.click();
      plus.click();
    });
    await vi.waitFor(() => expect(activeKind()).toBe("settings"));
    expect(agentPresetsStore.getState().list(PROJECT)).toHaveLength(2);
  });

  it("stays, with Settings shut, when the preset could not be saved", async () => {
    hold([preset("a", "Alpha")]);
    await show();
    mockIPC((cmd) => {
      if (cmd === "set_setting") throw new Error("disk full");
      return undefined;
    });
    await press(bodyNew());
    await vi.waitFor(() => expect(toastError).toHaveBeenCalledWith("Could not save the preset", expect.anything()));
    expect(settingsPageStore.getState().open).toBe(false);
    expect(activeKind()).toBe("canvas");
    expect(presetsIntentStore.getState().intent).toBeNull();
    expect(panel()).not.toBeNull();
  });
});

describe("New from template", () => {
  it("lists the registry's templates in a menu, each with its line", async () => {
    hold([preset("a", "Alpha")]);
    await show();
    await openTemplates();
    const item = document.querySelector<HTMLElement>('[data-template="playwright"]')!;
    expect(item.textContent).toContain("Playwright");
    expect(item.textContent).toContain("Drives a browser to check a page");
  });

  it("opens Settings on Agent presets with its template picked, adds nothing, and the pop-up goes", async () => {
    hold([preset("a", "Alpha")]);
    await show();
    await pickTemplate("playwright");
    await vi.waitFor(() => expect(activeKind()).toBe("settings"));
    expect(settingsPageStore.getState()).toMatchObject({ open: false, section: "agent-presets" });
    expect(presetsIntentStore.getState().intent).toEqual({ kind: "template", projectId: PROJECT, templateId: "playwright" });
    expect(agentPresetsStore.getState().list(PROJECT).map((p) => p.name)).toEqual(["Alpha"]);
    expect(panel()).toBeNull();
  });

  it("is offered with no preset too", async () => {
    hold([]);
    await show();
    await pickTemplate("playwright");
    expect(presetsIntentStore.getState().intent).toEqual({ kind: "template", projectId: PROJECT, templateId: "playwright" });
  });

  it("shows one line per row, the name then a few words, under General and Fleet roles, the full line left to the dialog", async () => {
    hold([preset("a", "Alpha")]);
    const reviewer = AGENT_PRESET_TEMPLATES[0];
    const fixer = AGENT_PRESET_TEMPLATES.find((template) => template.id === "fixer")!;
    await show([reviewer, fixer]);
    await openTemplates();
    const menu = document.querySelector<HTMLElement>('[role="menu"]')!;
    expect([...menu.querySelectorAll('[data-slot="dropdown-menu-label"]')].map((l) => l.textContent)).toEqual(["General", "Fleet roles"]);
    const items = [...menu.querySelectorAll<HTMLElement>("[data-template]")];
    expect(items.map((item) => item.dataset.template)).toEqual([reviewer.id, "fixer"]);
    // One line: the name and its short line side by side, not stacked, and not the dialog's long one.
    const fixerRow = items[1];
    expect(fixerRow.textContent).toBe("Fixerfixes one bug, test first");
    expect(fixerRow.className).not.toContain("flex-col");
    expect(fixerRow.textContent).not.toContain(fixer.description(agentPresetsMessages).slice(0, 20));
  });

  it("shows no heading when every template is of one kind", async () => {
    hold([preset("a", "Alpha")]);
    await show();
    await openTemplates();
    expect(document.querySelector('[role="menu"] [data-slot="dropdown-menu-label"]')).toBeNull();
  });

  it('says "No templates yet", greyed and never picked, while there are none', async () => {
    hold([preset("a", "Alpha")]);
    await show([]);
    await openTemplates();
    const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find((i) => i.textContent === "No templates yet")!;
    expect(item.getAttribute("aria-disabled")).toBe("true");
    await act(async () => void item.click());
    expect(presetsIntentStore.getState().intent).toBeNull();
    expect(settingsPageStore.getState().open).toBe(false);
    expect(activeKind()).toBe("canvas");
  });
});

describe("the panel's defaults and proposals", () => {
  beforeEach(() => resetProposals());
  const pickerOf = (which: "default" | "subagent") => panel()!.querySelector<HTMLElement>(`[data-default-picker="${which}"] [role="combobox"], [data-default-picker="${which}"] button`)!;

  it("shows the section's two pickers over the list, each with the default it holds", async () => {
    hold([preset("a", "Alpha"), preset("b", "Beta")], "a", null);
    await show();
    const pickers = panel()!.querySelector<HTMLElement>("[data-default-pickers]")!;
    expect(pickers).not.toBeNull();
    expect(pickers.compareDocumentPosition(rowOf("a")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(pickerOf("default").textContent).toBe("Alpha");
    expect(pickerOf("subagent").textContent).toBe("None");
    // The keyboard still starts on the first preset.
    expect(document.activeElement).toBe(rowOf("a"));
  });

  it("has no pickers with no presets", async () => {
    hold([]);
    await show();
    expect(panel()!.querySelector("[data-default-pickers]")).toBeNull();
  });

  it("says when agents' proposals wait, and Review opens Settings on the first", async () => {
    hold([preset("a", "Alpha")]);
    await show();
    expect(panel()!.querySelector("[data-presets-proposals]")).toBeNull();
    let id = "";
    await act(async () => {
      const made = propose({ projectId: PROJECT, agentId: "rowan", agentName: "Rowan", kind: "update", presetId: "a", presetName: "Alpha", change: { effort: "high" }, reason: "More care.", sources: [] });
      if ("proposal" in made) id = made.proposal.id;
    });
    const line = panel()!.querySelector<HTMLElement>("[data-presets-proposals]")!;
    expect(line.textContent).toContain("An agent proposes a preset change");
    await press(line.querySelector("button")!);
    expect(presetsIntentStore.getState().intent).toEqual({ kind: "proposal", projectId: PROJECT, proposalId: id });
    expect(settingsPageStore.getState()).toMatchObject({ section: "agent-presets" });
  });
});
