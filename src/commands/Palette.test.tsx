// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { toast } from "sonner";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { canvasStore } from "@/canvas/canvasStore";
import { agentsPanelStore } from "@/agents/agentsPanelState";
import { agentsStore } from "@/agents/agentsStore";
import { nodesStore } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { workspacesStore } from "@/store/workspaces";
import type { CommandContext } from "./command";
import { goTo } from "./goToRun";
import { openPalette, paletteStore, setPaletteQuery } from "./paletteState";
import { Palette, STATUS_SETTLE_MS } from "./Palette";
import { recentStore } from "./recent";
import { pendingUiRequest } from "./uiRequests";
import { fleetTypesStore } from "@/fleetTypes/store";
import { GENERIC_SWITCHES } from "@/fleetTypes/types";
import { presetsStore } from "@/presets/store";
import { openInCodeStudio } from "@/studio/navigate";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/nodes/terminal/registry", () => ({ focusTerminal: vi.fn(), terminalSelection: vi.fn(() => "") }));
vi.mock("./goToRun", () => ({ goTo: vi.fn() }));
vi.mock("@/studio/navigate", () => ({ openInCodeStudio: vi.fn(async () => undefined), openCodeWorkspace: vi.fn(async () => undefined) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const home: CommandContext = { project: false, workspaceId: null, terminalCount: 0, terminalId: null };
const busy: CommandContext = { project: true, workspaceId: "w1", terminalCount: 1, terminalId: "batman" };
let host: HTMLDivElement;
let root: Root;

const projects = [
  { id: "p1", name: "mk-webapp", path: "C:/code/mk-webapp", lastOpenedAt: 1, missing: false },
  { id: "p2", name: "api", path: "C:/code/api", lastOpenedAt: 5, missing: false },
];

beforeEach(async () => {
  mockIPC(() => undefined);
  vi.mocked(goTo).mockClear();
  agentsStore.setState({ agents: [], loaded: true, load: () => Promise.resolve() });
  projectsStore.setState({ view: "home", projects, activeId: null } as never);
  paletteStore.setState({ open: false, query: "", context: null, returnFocus: null });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () => root.render(<Palette />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  document.body.replaceChildren();
  clearMocks();
  vi.restoreAllMocks();
});

const items = () => [...document.querySelectorAll<HTMLElement>("[cmdk-item]")];
const selected = () => document.querySelector<HTMLElement>('[cmdk-item][data-selected="true"]');
const input = () => document.querySelector<HTMLInputElement>("[cmdk-input]")!;
const press = (key: string) => input().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }));

describe("the palette", () => {
  it("opens on Go to, the first line chosen; at home, the projects, most recent first", async () => {
    await act(async () => openPalette("goTo", home));
    expect(input().placeholder).toBe("Go to an agent, a tab, a file (file:line)… (> for actions)");
    expect(items().map((i) => i.textContent)).toEqual(["apiC:/code/api", "mk-webappC:/code/mk-webapp"]);
    expect(selected()).toBe(items()[0]);
    expect(document.body.textContent).toContain("↑↓ navigate · Enter open · Esc close");
  });

  it("draws no ring round its field, which has the keyboard for as long as it is open", async () => {
    await act(async () => openPalette("goTo", home));
    expect(document.activeElement).toBe(input());
    expect(input().className).not.toMatch(/ring-/);
    expect(input().className).toContain("border-b");
  });

  it("chooses the first line again after each keystroke, and Entrée closes before going there", async () => {
    await act(async () => openPalette("goTo", home));
    await act(async () => setPaletteQuery("mk"));
    expect(selected()!.textContent).toContain("mk-webapp");
    await act(async () => press("Enter"));
    expect(paletteStore.getState().open).toBe(false);
    expect(goTo).toHaveBeenCalledWith(expect.objectContaining({ kind: "project", projectId: "p1" }));
  });

  it("ends a search in a project on the way to past conversations, and never at home", async () => {
    await act(async () => openPalette("goTo", home));
    await act(async () => setPaletteQuery("invoice"));
    expect(items()).toHaveLength(0);
    projectsStore.setState({ view: "project", activeId: "p1" });
    await act(async () => openPalette("goTo", busy));
    await act(async () => setPaletteQuery("invoice"));
    expect(items().at(-1)!.textContent).toBe("Search past conversations for “invoice”");
    await act(async () => press("Enter"));
    expect(pendingUiRequest()).toEqual({ kind: "openConversation", words: "invoice" });
  });

  it("Escape closes and gives the keyboard back where it was", async () => {
    const xterm = document.createElement("textarea");
    document.body.append(xterm);
    xterm.focus();
    await act(async () => openPalette("goTo", home));
    expect(document.activeElement).toBe(input());
    await act(async () => press("Escape"));
    expect(paletteStore.getState().open).toBe(false);
    expect(document.activeElement).toBe(xterm);
  });

  it("closes on a click outside, with no veil on the app", async () => {
    await act(async () => openPalette("goTo", home));
    const backdrop = document.querySelector<HTMLElement>("[data-palette-backdrop]")!;
    expect(backdrop.className).not.toMatch(/bg-/);
    await act(async () => backdrop.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })));
    expect(paletteStore.getState().open).toBe(false);
  });

  it("lists the functions available at that moment, with their shortcut, under > ", async () => {
    await act(async () => openPalette("functions", busy));
    expect(input().value).toBe("> ");
    const rows = items().map((i) => i.textContent);
    expect(rows).toContain("Next agentCtrl+Tab");
    expect(rows).toContain("Find an agent, tab or fileCtrl+P");
    expect(rows.some((r) => r?.startsWith("Rechercher une fonction"))).toBe(false);
  });

  it("keeps Tab in the field: the keyboard never leaves an open palette", async () => {
    await act(async () => openPalette("goTo", home));
    const tab = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
    await act(async () => input().dispatchEvent(tab));
    expect(tab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(input());
  });

  it("reopens on Go to with the keyboard in its field when chosen from the functions", async () => {
    const xterm = document.createElement("textarea");
    document.body.append(xterm);
    xterm.focus();
    await act(async () => openPalette("functions", busy));
    await act(async () => setPaletteQuery("> find an agent"));
    await act(async () => press("Enter"));
    expect(paletteStore.getState()).toMatchObject({ open: true, query: "" });
    expect(document.activeElement).toBe(input());
  });

  it("lists every project at home, the one just left included", async () => {
    // All projects keeps the last project's id: it is no longer open.
    projectsStore.setState({ view: "home", activeId: "p1" } as never);
    await act(async () => openPalette("goTo", home));
    expect(items().map((i) => i.textContent)).toEqual(["apiC:/code/api", "mk-webappC:/code/mk-webapp"]);
  });

  it("lists the readable workspaces when one is unreadable", async () => {
    const error = vi.spyOn(toast, "error").mockImplementation(() => "");
    mockIPC((cmd, args) => {
      if (cmd === "load_workspace" && (args as { id: string }).id === "w2") throw new Error("corrompu");
      return undefined;
    });
    await nodesStore.getState().create("batman", {
      workspaceId: "w1",
      kind: "terminal",
      payload: { title: "Batman", name: "Batman", agent: "claude", cwd: "C:/code", shell: "default", command: "" },
    });
    const batman = { id: "batman", type: "embeddable", customData: { kind: "terminal" }, x: 0, y: 0, width: 300, height: 200, isDeleted: false, frameId: null };
    canvasStore.setState({ api: { getSceneElements: () => [batman], getAppState: () => ({ selectedElementIds: {} }) } as unknown as ExcalidrawImperativeAPI });
    projectsStore.setState({ view: "project", activeId: "p1" } as never);
    workspacesStore.setState({
      workspaces: [
        { id: "w1", projectId: "p1", name: "Workspace 1", position: 0, pantheon: null },
        { id: "w2", projectId: "p1", name: "Backend", position: 1, pantheon: null },
      ],
      activeId: "w1",
    } as never);
    await act(async () => openPalette("goTo", busy));
    await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)));
    expect(error).toHaveBeenCalledWith("Tab Backend is unreadable", expect.objectContaining({ description: undefined }));
    expect(items()[0].textContent).toContain("Batman");
    expect(document.body.textContent).not.toContain("Loading…");
  });

  it("greys what cannot be installed, with why, and never chooses it", async () => {
    agentsStore.setState({ agents: [{ id: "shell", available: false }], loaded: true } as never);
    await act(async () => openPalette("functions", busy));
    await act(async () => setPaletteQuery("> launch terminal"));
    const line = items().find((i) => i.textContent?.startsWith("Start Terminal"))!;
    expect(line.getAttribute("data-disabled")).toBe("true");
    expect(line.textContent).toContain("was not found on this PC");
    expect(selected()).not.toBe(line);
  });

  it("offers to install a missing agent", async () => {
    agentsStore.setState({ agents: [{ id: "claude", available: false }], loaded: true } as never);
    await act(async () => openPalette("functions", busy));
    await act(async () => setPaletteQuery("> install claude"));
    const line = items().find((i) => i.textContent?.startsWith("Install Claude"))!;
    expect(line.getAttribute("data-disabled")).not.toBe("true");
  });

  it("offers the last function again first: Ctrl+Shift+P then Entrée repeats it", async () => {
    recentStore.setState({ ids: [] });
    agentsPanelStore.setState({ open: false });
    await act(async () => openPalette("functions", busy));
    await act(async () => setPaletteQuery("> agents panel"));
    await act(async () => press("Enter"));
    expect(agentsPanelStore.getState().open).toBe(true);
    await act(async () => openPalette("functions", busy));
    const first = items()[0];
    expect(first.closest("[cmdk-group]")!.textContent).toContain("Recent");
    expect(first.textContent).toContain("Hide the Agents panel");
    expect(first.textContent).toContain("Navigation");
    expect(selected()).toBe(first);
  });

  it("lists the project's files while searching; `App.tsx:42` opens the file at line 42 in the Code Studio", async () => {
    mockIPC((cmd) => (cmd === "studio_tree" ? [{ path: "src", kind: "dir" }, { path: "src/App.tsx", kind: "file" }, { path: "src/app/AppShell.tsx", kind: "file" }] : undefined));
    canvasStore.setState({ api: { getSceneElements: () => [], getAppState: () => ({ selectedElementIds: {} }) } as unknown as ExcalidrawImperativeAPI });
    projectsStore.setState({ view: "project", activeId: "p1" } as never);
    workspacesStore.setState({ workspaces: [{ id: "w1", projectId: "p1", name: "Workspace 1", position: 0, pantheon: null }], activeId: "w1" } as never);
    await act(async () => openPalette("goTo", busy));
    await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)));
    expect(document.body.textContent).not.toContain("Files");
    await act(async () => setPaletteQuery("App.tsx:42"));
    expect(document.body.textContent).toContain("Files");
    expect(selected()!.textContent).toBe("App.tsxsrcline 42");
    await act(async () => press("Enter"));
    expect(paletteStore.getState().open).toBe(false);
    expect(openInCodeStudio).toHaveBeenCalledWith("src/App.tsx", 42, undefined);
  });

  it("says so when the file cannot be opened in the Code Studio, where its rejection was lost", async () => {
    const error = vi.spyOn(toast, "error").mockImplementation(() => "");
    vi.mocked(openInCodeStudio).mockRejectedValueOnce(new Error("no such file"));
    mockIPC((cmd) => (cmd === "studio_tree" ? [{ path: "src/App.tsx", kind: "file" }] : undefined));
    canvasStore.setState({ api: { getSceneElements: () => [], getAppState: () => ({ selectedElementIds: {} }) } as unknown as ExcalidrawImperativeAPI });
    projectsStore.setState({ view: "project", activeId: "p1" } as never);
    workspacesStore.setState({ workspaces: [{ id: "w1", projectId: "p1", name: "Workspace 1", position: 0, pantheon: null }], activeId: "w1" } as never);
    await act(async () => openPalette("goTo", busy));
    await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)));
    await act(async () => setPaletteQuery("App.tsx"));
    await act(async () => press("Enter"));
    await act(async () => new Promise<void>((resolve) => setTimeout(resolve, 0)));
    expect(error.mock.calls[0]?.[0]).toBe("Could not open the file");
  });
});

describe("Escape and held keys", () => {
  it("Échap closes the palette without reaching the window listeners of placement and link modes", async () => {
    const heard = vi.fn();
    window.addEventListener("keydown", heard);
    await act(async () => openPalette("goTo", home));
    await act(async () => void press("Escape"));
    window.removeEventListener("keydown", heard);
    expect(paletteStore.getState().open).toBe(false);
    expect(heard).not.toHaveBeenCalled();
  });
});

describe("agents in the functions list", () => {
  it("looks for the agents when the functions open, and lists the agents already found", async () => {
    const load = vi.spyOn(agentsStore.getState(), "load").mockResolvedValue();
    await act(async () => openPalette("functions", busy));
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("does not grey an agent before the first look has run", async () => {
    agentsStore.setState({ agents: [], loaded: false });
    await act(async () => openPalette("functions", busy));
    await act(async () => setPaletteQuery("> launch terminal"));
    const line = items().find((i) => i.textContent?.includes("Start Terminal"));
    expect(line?.getAttribute("data-disabled")).not.toBe("true");
    expect(line?.textContent).not.toContain("introuvable");
  });
});

describe("what a screen reader hears (WCAG 4.1.3, P2-11)", () => {
  const status = () => document.querySelector<HTMLElement>('[role="status"]');
  const settle = () => act(async () => vi.advanceTimersByTime(STATUS_SETTLE_MS));

  it("reads out the count once the list settles, then No results, from one polite status outside the listbox", async () => {
    vi.useFakeTimers();
    try {
      await act(async () => openPalette("goTo", home));
      expect(status()!.getAttribute("aria-live")).toBe("polite");
      expect(status()!.closest('[role="listbox"]'), "a status is not an option").toBeNull();
      expect(status()!.className).toContain("sr-only");
      await settle();
      expect(status()!.textContent).toBe("2 results");
      await act(async () => setPaletteQuery("mk"));
      // Not at every keystroke: only once the list has rested.
      expect(status()!.textContent).toBe("2 results");
      await settle();
      expect(status()!.textContent).toBe("1 result");
      await act(async () => setPaletteQuery("zzzz"));
      await settle();
      expect(status()!.textContent).toBe("No results");
    } finally {
      vi.useRealTimers();
    }
  });

  it("says Loading while the scenes are read, never No results", async () => {
    mockIPC(() => new Promise(() => undefined));
    workspacesStore.setState({ workspaces: [{ id: "w9", name: "Slow", projectId: "p1", position: 0 }], activeId: "w1" } as never);
    projectsStore.setState({ view: "project", activeId: "p1" } as never);
    vi.useFakeTimers();
    try {
      await act(async () => openPalette("goTo", busy));
      await act(async () => setPaletteQuery("zzzz"));
      await settle();
      expect(status()!.textContent).toBe("Loading…");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("while scenes are read", () => {
  it("does not say No results next to Loading…", async () => {
    mockIPC(() => new Promise(() => undefined));
    workspacesStore.setState({ workspaces: [{ id: "w9", name: "Slow", projectId: "p1", position: 0 }], activeId: "w1" } as never);
    projectsStore.setState({ view: "project", activeId: "p1" } as never);
    await act(async () => openPalette("goTo", busy));
    await act(async () => setPaletteQuery("zzzz"));
    const text = document.body.textContent ?? "";
    expect(text).toContain("Loading…");
    expect(text).not.toContain("No results");
  });
});

describe("the team presets in the functions list", () => {
  it("lists the saved presets under Teams, and reads them when the functions open", async () => {
    presetsStore.setState({
      presets: [{ id: "1", name: "Dev HQ", savedAt: 1, groups: [{ name: "G", role: "docs", agents: ["claude", "codex"], x: 0, y: 0 }], fleets: [] }],
      loaded: true,
    });
    await act(async () => openPalette("functions", busy));
    await act(async () => setPaletteQuery("> dev hq"));
    expect(items().map((i) => i.textContent).sort()).toEqual(["Delete saved team: Dev HQ", "Deploy team: Dev HQ (2 agents)"]);
    expect(document.body.textContent).toContain("Teams");
  });
});

describe("the fleet types in the functions list", () => {
  const type = (id: string, name: string) => ({ id, name, description: "", playbook: "", roles: [], phases: [], switches: { ...GENERIC_SWITCHES }, maxActive: null, reportsFolder: "", scratchFolder: "", templateId: null });
  const inProject = () => {
    workspacesStore.setState({ projectId: "p1", workspaces: [{ id: "w1", projectId: "p1", name: "w1", position: 0, pantheon: null, kind: "canvas", folder: null }], activeId: "w1", status: "ready" } as never);
    projectsStore.setState({ view: "project", activeId: "p1" } as never);
  };
  // A Fleet needs an installed CLI that runs one: the lines are greyed without.
  beforeEach(() => agentsStore.setState({ agents: [{ id: "claude", available: true }], loaded: true } as never));
  afterEach(() => {
    fleetTypesStore.setState({ byProject: {}, status: {} });
    workspacesStore.setState({ projectId: null, workspaces: [], activeId: null });
  });

  it("lists a line per type beside the plain Fleet, which stays Generic's", async () => {
    inProject();
    fleetTypesStore.setState({ byProject: { p1: { types: [type("t1", "Design audit"), type("t2", "Bug sweep")] } }, status: { p1: "ready" } });
    await act(async () => openPalette("functions", busy));
    await act(async () => setPaletteQuery("> fleet"));
    const lines = items().map((i) => i.textContent);
    expect(lines).toEqual(expect.arrayContaining(["Fleet", "Fleet: Design audit", "Fleet: Bug sweep"]));
    expect(lines.indexOf("Fleet: Design audit")).toBe(lines.indexOf("Fleet") + 1);
  });

  it("lists only the plain Fleet when the repo has no fleet type", async () => {
    inProject();
    fleetTypesStore.setState({ byProject: { p1: { types: [] } }, status: { p1: "ready" } });
    await act(async () => openPalette("functions", busy));
    await act(async () => setPaletteQuery("> fleet"));
    await act(async () => undefined);
    const lines = items().map((i) => i.textContent ?? "");
    expect(lines).toContain("Fleet");
    expect(lines.filter((l) => /^(Fleet|Link a Fleet): /.test(l))).toEqual([]);
  });
});

describe("the loops in the functions list", () => {
  it("lists Manage loops in a project, under Loops", async () => {
    await act(async () => openPalette("functions", busy));
    await act(async () => setPaletteQuery("> loops"));
    expect(items().map((i) => i.textContent)).toContain("Manage loops");
    expect(document.body.textContent).toContain("Loops");
  });
});

it("opens under the title bar's button that opened it, else in the middle", async () => {
  const button = document.createElement("button");
  document.body.append(button);
  button.getBoundingClientRect = () => new DOMRect(900, 16, 100, 30);
  const panel = () => document.querySelector<HTMLElement>("[data-palette-backdrop] > div")!;
  button.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
  await act(async () => openPalette("goTo", home));
  // Its 560 px under the button's middle, kept 12 px inside a 1024 px window.
  expect(panel().style.left).toBe(`${window.innerWidth - 560 - 12}px`);
  await act(async () => press("Escape"));
  // The keys that close it are no press of a button: opened again by a shortcut, it is centred.
  await act(async () => openPalette("goTo", home));
  expect(panel().style.left).toBe("50%");
});
