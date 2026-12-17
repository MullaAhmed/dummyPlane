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
import { modelLabel } from "@/mission/router";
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
import { presetsKey, type AgentPreset } from "./types";

/**
 * The right rail's Presets pop-up (`PresetsPanel.tsx`): its rows (what a preset is for, what it loads), starting an agent
 * from one, dragging it out, the empty state, the foot (the two defaults, "New preset…", "Edit presets") and the proposals line.
 */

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
/** The keys the faked backend was asked to save, in order (Settings opening saves the workspace it shows: only the presets' key is the pop-up's to write). */
let written: string[];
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
/** The times the project's presets were saved. */
const presetsWritten = () => written.filter((key) => key === presetsKey(PROJECT));
const savedPresets = () => settings.get(presetsKey(PROJECT)) as { presets: AgentPreset[]; defaultId: string | null; subagentDefaultId: string | null };

beforeEach(() => {
  settings = new Map();
  written = [];
  installedAgents = [{ id: "claude", available: true }];
  missingHere = [];
  agentsStore.setState({ agents: [], shells: [], loaded: false });
  mockIPC((cmd, args) => {
    const a = (args ?? {}) as Record<string, unknown>;
    if (cmd === "get_setting") return settings.get(a.key as string) ?? null;
    if (cmd === "set_setting") {
      written.push(a.key as string);
      settings.set(a.key as string, structuredClone(a.value));
      return null;
    }
    // In a project Settings opens as a workspace tab of its own: the backend creates it, as it does for Notes.
    if (cmd === "agent_preset_missing") return missingHere;
    if (cmd === "list_agents") return installedAgents;
    if (cmd === "list_shells") return [];
    // A project has one tab of each single kind: the backend hands back the one it has, so the same id each time.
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
/** The name of a row, on its first line. */
const rowName = (row: Element) => row.querySelector("span[title]")?.textContent;
const purposeOf = (id: string) => rowOf(id).querySelector<HTMLElement>("[data-preset-purpose]");
/** What a row's second facts line says, its no-break spaces as plain ones. */
const summaryOf = (id: string) => rowOf(id).querySelector("[data-preset-summary]")!.textContent!.replace(/\u00a0/g, " ");
const toggle = () => host.querySelector<HTMLButtonElement>("button[data-presets-toggle]")!;
const render = () => act(async () => root.render(<PresetsButton />));
const show = async () => {
  await render();
  await act(async () => toggle().click());
};
const press = (element: Element) => act(async () => void (element as HTMLElement).click());
/** The foot's way to a new preset, or the empty state's. */
const bodyNew = () => panel()!.querySelector<HTMLButtonElement>("[data-presets-footer] button[data-new-preset], [data-presets-empty] button[data-new-preset]")!;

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
    expect(summaryOf("b")).toBe("2 skills");
    expect(panel()?.textContent).toContain("Click to start an agent, or drag it onto the canvas");
    expect(document.body.querySelector("[data-presets-empty]")).toBeNull();
  });

  describe("what a preset is for", () => {
    it("shows its description under its name, else the first line of its instructions with a heading or bullet mark taken off, and nothing with neither", async () => {
      hold([
        preset("a", "Alpha", { description: "Reviews pages at three sizes", instructions: "# Ignored while it has a description" }),
        preset("b", "Beta", { instructions: "\n## Fixes one bug,   test first\nThen the smallest change." }),
        preset("c", "Gamma", { instructions: "- Triages the backlog" }),
        preset("d", "Delta"),
      ]);
      await show();
      expect(purposeOf("a")?.textContent).toBe("Reviews pages at three sizes");
      expect(purposeOf("b")?.textContent).toBe("Fixes one bug, test first");
      expect(purposeOf("c")?.textContent).toBe("Triages the backlog");
      // Neither: no empty line is left between the name and the facts.
      expect(purposeOf("d")).toBeNull();
    });

    it("stands between the name and the facts, and is cut to two lines, never one", async () => {
      hold([preset("a", "Alpha", { description: "Reviews pages", skills: ["lint"] })], "a");
      await show();
      const name = rowOf("a").querySelector("[title]")!;
      const purpose = purposeOf("a")!;
      const summary = rowOf("a").querySelector("[data-preset-summary]")!;
      expect(name.compareDocumentPosition(purpose) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(purpose.compareDocumentPosition(summary) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
      expect(purpose.className).toContain("line-clamp-2");
      // Two lines at most, not one cut at the edge, and the name is not the line that is cut.
      expect(purpose.className).not.toContain("truncate");
      expect(purpose.className).not.toContain("line-clamp-1");
    });

    it("shows a long description whole in the row's text, the cut left to its two lines", async () => {
      const long = "Reviews every page of the app at three window sizes, then reports each difference it sees in full";
      hold([preset("a", "Alpha", { description: long })]);
      await show();
      expect(purposeOf("a")?.textContent).toBe(long);
    });

    it("is a preset's own when it has one: the description beats the instructions' first line", async () => {
      hold([preset("a", "Alpha", { description: "  Spaced out  ", instructions: "Something else entirely" })]);
      await show();
      expect(purposeOf("a")?.textContent).toBe("Spaced out");
      expect(rowOf("a").textContent).not.toContain("Something else entirely");
    });
  });

  describe("what a preset loads", () => {
    it("starts with the model when it names one, then the counts, with no word for the router", async () => {
      hold([
        preset("a", "Alpha", { model: "opus", skills: ["s1", "s2"], plugins: ["p@m"] }),
        preset("b", "Beta", { skills: ["x"] }),
        preset("c", "Gamma", { mcpServers: ["m"], carriedMcpServers: [{ name: "web", command: "npx", args: [], env: {} }], subagents: ["Explore"] }),
        preset("d", "Delta"),
      ]);
      await show();
      expect(summaryOf("a")).toBe(`${modelLabel("opus")} · 2 skills · 1 plugin`);
      expect(summaryOf("b")).toBe("1 skill");
      expect(summaryOf("c")).toBe("2 MCP servers · 1 subagent");
      expect(summaryOf("d")).toBe("");
      expect(panel()!.textContent).not.toMatch(/router/i);
    });

    it("holds each fact together with no-break spaces, so a narrow row wraps between facts, not inside one", async () => {
      hold([preset("a", "Alpha", { model: "opus", skills: ["s1", "s2"], plugins: ["p@m"] })]);
      await show();
      const raw = rowOf("a").querySelector("[data-preset-summary]")!.textContent!;
      expect(raw).toContain("2\u00a0skills");
      expect(raw).toContain("1\u00a0plugin");
      // The only plain spaces are the ones around the dots.
      expect(raw.replace(/ · /g, "")).not.toContain(" ");
    });

    it("wraps its line rather than cutting it: the facts are not truncated", async () => {
      hold([preset("a", "Alpha", { model: "opus", skills: ["s1"] })]);
      await show();
      const line = rowOf("a").querySelector("[data-preset-summary]")!.parentElement!;
      expect(line.className).toContain("flex-wrap");
      expect(rowOf("a").querySelector("[data-preset-summary]")!.className).not.toContain("truncate");
    });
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
    settings.set(presetsKey(PROJECT), { presets: [preset("a", "Alpha", { description: "Says hello" })], defaultId: null, subagentDefaultId: null });
    await show();
    await vi.waitFor(() => expect(rows().map(rowName)).toEqual(["Alpha"]));
    expect(purposeOf("a")?.textContent).toBe("Says hello");
  });

  it("says to open a project when none is", async () => {
    await render();
    await act(async () => toggle().click());
    await act(async () => projectsStore.setState({ activeId: null }));
    expect(panel()?.textContent).toContain("Open a project to see its agent presets");
    expect(rows()).toEqual([]);
    // Presets are made from the foot: with no project there is none.
    expect(panel()!.querySelector("button[data-new-preset]")).toBeNull();
    expect(panel()!.querySelector("[data-default-pickers]")).toBeNull();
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


describe("a preset whose CLI is not on this PC", () => {
  beforeEach(() => {
    installedAgents = [
      { id: "claude", available: true },
      { id: "codex", available: false },
    ];
  });

  it("says which CLI is missing in place of its facts, drops its purpose line, and keeps the rows of CLIs that are here whole", async () => {
    hold([
      preset("a", "Alpha", { description: "Reviews pages", model: "opus", skills: ["lint"] }),
      preset("x", "Codexy", { agent: "codex", description: "Writes the migration", skills: ["lint"] }),
    ]);
    await show();
    await vi.waitFor(() => expect(rowOf("x").getAttribute("aria-disabled")).toBe("true"));
    // Its row: the CLI missing, no purpose and no facts, as nothing it names can load.
    expect(summaryOf("x")).toBe("Codex not installed");
    expect(purposeOf("x")).toBeNull();
    expect(rowOf("x").textContent).not.toContain("Writes the migration");
    expect(rowOf("x").textContent).not.toContain("1 skill");
    // The row of an installed one is whole.
    expect(rowOf("a").getAttribute("aria-disabled")).toBe("false");
    expect(purposeOf("a")?.textContent).toBe("Reviews pages");
    expect(summaryOf("a")).toBe(`${modelLabel("opus")} · 1 skill`);
  });

  it("has an Install of its own beside the greyed row only, naming the CLI", async () => {
    hold([preset("a", "Alpha"), preset("x", "Codexy", { agent: "codex" })]);
    await show();
    const install = await vi.waitFor(() => {
      const found = document.body.querySelector<HTMLButtonElement>('[data-install-agent="codex"]');
      expect(found).not.toBeNull();
      return found!;
    });
    expect(install.textContent).toBe("Install");
    expect(install.getAttribute("aria-label")).toBe("Install Codex");
    // Beside the row, not in it: a button cannot hold one.
    expect(rowOf("x").contains(install)).toBe(false);
    expect(document.body.querySelectorAll("[data-install-agent]")).toHaveLength(1);
    await press(install);
    expect(pendingUiRequest()).toEqual({ kind: "agentMenu", view: { install: "codex" } });
  });

  it("keeps the row's marks and shows no missing-kit count: nothing can be launched from it", async () => {
    missingHere = [{ kind: "plugin", name: "figma@claude", reason: "notInstalled" }];
    hold([preset("x", "Codexy", { agent: "codex", plugins: ["figma@claude"] })], "x");
    await show();
    await vi.waitFor(() => expect(rowOf("x").getAttribute("aria-disabled")).toBe("true"));
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))));
    expect(rowOf("x").querySelector("[data-preset-missing]")).toBeNull();
    expect([...rowOf("x").querySelectorAll("[data-mark]")].map((m) => m.textContent)).toEqual(["Default"]);
  });

  it("starts the preset of the CLI that is here, and not the one that is not", async () => {
    hold([preset("a", "Alpha"), preset("x", "Codexy", { agent: "codex" })]);
    await show();
    await vi.waitFor(() => expect(rowOf("x").getAttribute("aria-disabled")).toBe("true"));
    await act(async () => rowOf("x").click());
    expect(launchAgent).not.toHaveBeenCalled();
    await act(async () => rowOf("a").click());
    await vi.waitFor(() => expect(launchAgent).toHaveBeenCalledWith("claude", expect.any(Object), expect.any(Object), "a"));
  });
});

describe("with no preset", () => {
  it("says what presets are in one line, and offers New preset… and Edit presets, nothing more", async () => {
    hold([]);
    await show();
    const empty = document.body.querySelector<HTMLElement>("[data-presets-empty]")!;
    expect(empty.querySelector("p")?.textContent).toBe("Model, skills, plugins, servers and instructions for one kind of agent");
    expect(rows()).toEqual([]);
    expect([...empty.querySelectorAll("button")].map((b) => b.textContent?.trim())).toEqual(["New preset…", "Edit presets"]);
    expect(empty.querySelector("button[data-new-preset]")).not.toBeNull();
    expect(empty.querySelector("button[data-edit-presets]")).not.toBeNull();
    // No template menu: the templates are in the dialog New preset… opens.
    expect(panel()!.querySelector("[data-template-menu]")).toBeNull();
    expect(panel()!.textContent).not.toContain("New from template");
    // The foot and the defaults wait for a first preset.
    expect(panel()!.querySelector("[data-presets-footer]")).toBeNull();
    expect(panel()!.querySelector("[data-default-pickers]")).toBeNull();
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

  it("opens Settings on the New preset dialog from its New preset…, adds no preset itself, and the pop-up goes", async () => {
    hold([]);
    await show();
    await press(document.body.querySelector("[data-presets-empty] button[data-new-preset]")!);
    await vi.waitFor(() => expect(activeKind()).toBe("settings"));
    expect(settingsPageStore.getState()).toMatchObject({ open: false, section: "agent-presets" });
    expect(presetsIntentStore.getState().intent).toEqual({ kind: "new", projectId: PROJECT });
    // The dialog makes the preset, once it is confirmed there: the pop-up made none and saved nothing.
    expect(agentPresetsStore.getState().list(PROJECT)).toEqual([]);
    expect(presetsWritten()).toEqual([]);
    expect(panel()).toBeNull();
  });
});

describe("under a list", () => {
  const footer = () => panel()!.querySelector<HTMLElement>("[data-presets-footer]")!;

  it("keeps its way to Settings, which closes the pop-up", async () => {
    hold([preset("a", "Alpha")]);
    await show();
    const edit = footer().querySelector<HTMLButtonElement>("button[data-edit-presets]")!;
    expect(edit.textContent).toBe("Edit presets");
    await press(edit);
    await vi.waitFor(() => expect(activeKind()).toBe("settings"));
    expect(settingsPageStore.getState()).toMatchObject({ open: false, section: "agent-presets" });
    expect(presetsIntentStore.getState().intent).toBeNull();
    expect(panel()).toBeNull();
  });

  it("offers New preset… and Edit presets in its foot only: its header has the one Close, and there is no template menu", async () => {
    hold([preset("a", "Alpha")]);
    await show();
    expect([...footer().querySelectorAll("button[data-new-preset], button[data-edit-presets]")].map((b) => b.textContent?.trim())).toEqual(["New preset…", "Edit presets"]);
    const header = [...panel()!.querySelectorAll<HTMLButtonElement>("header button")];
    expect(header.map((b) => b.getAttribute("aria-label"))).toEqual(["Close presets"]);
    expect(panel()!.querySelectorAll("button[data-new-preset]")).toHaveLength(1);
    expect(panel()!.querySelector("[data-template-menu]")).toBeNull();
    expect(panel()!.textContent).not.toContain("New from template");
  });
});

describe("New preset…", () => {
  it("opens Settings on the New preset dialog and goes, with the pop-up making no preset and saving nothing", async () => {
    hold([preset("a", "Alpha")]);
    await show();
    await press(bodyNew());
    await vi.waitFor(() => expect(activeKind()).toBe("settings"));
    expect(settingsPageStore.getState()).toMatchObject({ open: false, section: "agent-presets" });
    expect(presetsIntentStore.getState().intent).toEqual({ kind: "new", projectId: PROJECT });
    expect(agentPresetsStore.getState().list(PROJECT).map((p) => p.name)).toEqual(["Alpha"]);
    expect(savedPresets().presets.map((p) => p.name)).toEqual(["Alpha"]);
    expect(presetsWritten()).toEqual([]);
    expect(panel()).toBeNull();
  });

  it("opens Settings once, however often it is pressed: one tab, one dialog asked for, and no preset added", async () => {
    hold([preset("a", "Alpha")]);
    await show();
    const plus = bodyNew();
    await act(async () => {
      plus.click();
      plus.click();
    });
    await vi.waitFor(() => expect(activeKind()).toBe("settings"));
    expect(presetsIntentStore.getState().intent).toEqual({ kind: "new", projectId: PROJECT });
    expect(agentPresetsStore.getState().list(PROJECT)).toHaveLength(1);
    expect(presetsWritten()).toEqual([]);
    // Settings is one tab of the project, not one for each press (the backend hands back the tab it has, as it does here).
    expect(workspacesStore.getState().workspaces.filter((w) => w.kind === "settings")).toHaveLength(1);
  });

  it("needs no write: with the disk refusing one it still opens the dialog, and says nothing of a failure", async () => {
    hold([preset("a", "Alpha")]);
    await show();
    mockIPC((cmd) => {
      if (cmd === "set_setting") throw new Error("disk full");
      if (cmd === "create_workspace") return { id: "s1", projectId: PROJECT, name: "Settings", position: 1, pantheon: null, kind: "settings", folder: null };
      return undefined;
    });
    await press(bodyNew());
    await vi.waitFor(() => expect(activeKind()).toBe("settings"));
    expect(presetsIntentStore.getState().intent).toEqual({ kind: "new", projectId: PROJECT });
    expect(toastError).not.toHaveBeenCalled();
    expect(panel()).toBeNull();
  });

  it("takes the keyboard with it: the pop-up leaves by a choice, not back to its button", async () => {
    hold([preset("a", "Alpha")]);
    await show();
    await press(bodyNew());
    await vi.waitFor(() => expect(panel()).toBeNull());
    expect(document.activeElement).not.toBe(toggle());
  });
});

describe("the panel's defaults and proposals", () => {
  beforeEach(() => resetProposals());
  const footer = () => panel()!.querySelector<HTMLElement>("[data-presets-footer]")!;
  const pickerOf = (which: "default" | "subagent") => panel()!.querySelector<HTMLElement>(`[data-default-picker="${which}"] [role="combobox"]`)!;
  const pick = async (which: "default" | "subagent", option: string) => {
    const scrollIntoView = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = () => undefined;
    try {
      await act(async () => {
        pickerOf(which).focus();
        pickerOf(which).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      });
      const found = [...document.body.querySelectorAll<HTMLElement>("[role='option']")].find((o) => o.textContent === option)!;
      await act(async () => {
        found.dispatchEvent(new PointerEvent("pointerup", { bubbles: true, cancelable: true, pointerType: "mouse", button: 0 }));
        found.click();
      });
    } finally {
      Element.prototype.scrollIntoView = scrollIntoView;
    }
  };

  it("shows the two pickers at its foot, under the list and over the actions, each with the default it holds", async () => {
    hold([preset("a", "Alpha"), preset("b", "Beta")], "a", null);
    await show();
    const pickers = footer().querySelector<HTMLElement>("[data-default-pickers]")!;
    expect(pickers).not.toBeNull();
    // Only there: none stands over the list any more.
    expect(panel()!.querySelectorAll("[data-default-pickers]")).toHaveLength(1);
    const list = panel()!.querySelector("ul")!;
    expect(pickers.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
    expect(pickers.compareDocumentPosition(bodyNew()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(pickers.compareDocumentPosition(footer().querySelector("button[data-edit-presets]")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(pickerOf("default").textContent).toBe("Alpha");
    expect(pickerOf("subagent").textContent).toBe("No preset");
    // The keyboard still starts on the first preset.
    expect(document.activeElement).toBe(rowOf("a"));
  });

  it("names them in plain words, as rows with the name at the left and the picker at the right", async () => {
    hold([preset("a", "Alpha")]);
    await show();
    const pickers = footer().querySelector<HTMLElement>("[data-default-pickers]")!;
    expect(pickers.getAttribute("role")).toBe("group");
    expect(pickers.getAttribute("aria-label")).toBe("Defaults of this repo");
    const labels = [...pickers.querySelectorAll("label")];
    expect(labels.map((l) => l.textContent)).toEqual(["New terminals start from", "Sub-agents given no kit get"]);
    // Each name is the label of its own picker.
    expect(labels.map((l) => document.getElementById(l.htmlFor))).toEqual([pickerOf("default"), pickerOf("subagent")]);
    // Stacked rows in the pop-up, the name before its picker.
    expect(pickers.className).toContain("flex-col");
    for (const which of ["default", "subagent"] as const) {
      const row = pickers.querySelector<HTMLElement>(`[data-default-picker="${which}"]`)!;
      expect(row.className).toContain("justify-between");
      expect(row.querySelector("label")!.compareDocumentPosition(pickerOf(which)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it("sets a default from the foot, saves it, and the rows' marks follow; No preset clears it", async () => {
    hold([preset("a", "Alpha"), preset("b", "Beta")]);
    await show();
    expect(pickerOf("default").textContent).toBe("No preset");
    await pick("default", "Beta");
    await vi.waitFor(() => expect(savedPresets().defaultId).toBe("b"));
    await vi.waitFor(() => expect([...rowOf("b").querySelectorAll("[data-mark]")].map((m) => m.textContent)).toEqual(["Default"]));
    expect(panel()).not.toBeNull();
    await pick("subagent", "Alpha");
    await vi.waitFor(() => expect(savedPresets().subagentDefaultId).toBe("a"));
    await vi.waitFor(() => expect([...rowOf("a").querySelectorAll("[data-mark]")].map((m) => m.textContent)).toEqual(["Sub-agents"]));
    await pick("default", "No preset");
    await vi.waitFor(() => expect(savedPresets().defaultId).toBeNull());
    expect(rowOf("b").querySelector("[data-mark]")).toBeNull();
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

  it("counts several proposals in its line, over the list and under the header", async () => {
    hold([preset("a", "Alpha"), preset("b", "Beta")]);
    await show();
    await act(async () => {
      propose({ projectId: PROJECT, agentId: "rowan", agentName: "Rowan", kind: "update", presetId: "a", presetName: "Alpha", change: { effort: "high" }, reason: "More care.", sources: [] });
      propose({ projectId: PROJECT, agentId: "rowan", agentName: "Rowan", kind: "update", presetId: "b", presetName: "Beta", change: { effort: "low" }, reason: "Less.", sources: [] });
    });
    const line = panel()!.querySelector<HTMLElement>("[data-presets-proposals]")!;
    expect(line.textContent).toContain("Agents propose 2 preset changes");
    const header = panel()!.querySelector("header")!;
    expect(header.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(line.compareDocumentPosition(rowOf("a")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});
