// @vitest-environment happy-dom
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { showAbout } from "@/app/about";
import { arrive } from "@/canvas/arrive";
import { canvasStore } from "@/canvas/canvasStore";
import { createNodeElement } from "@/canvas/nodeElement";
import { fitScene, zoomTo } from "@/canvas/viewActions";
import { agentsPanelStore } from "@/agents/agentsPanelState";
import { currentWaitingAgents } from "@/agents/waitingAgents";
import { addProject } from "@/home/addProject";
import { focusCommandBar } from "@/shell/commandBarFocus";
import { closeWindow, minimizeWindow, toggleMaximizeWindow, windowStore } from "@/shell/windowState";
import { settingsPageStore, stopWaitingForSettings } from "@/settings/settingsStore";
import { closeTab, deleteCanvas, reopenLast } from "@/shell/workspaceActions";
import { projectsStore } from "@/store/projects";
import { workspacesStore } from "@/store/workspaces";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { answerFleetAgent, fleetAgentStore } from "@/fleet/fleetAgent";
import { labelOf, sectionOf, type Command, type CommandContext } from "../command";
import { goToNextWaiting } from "../goToRun";
import { pendingUiRequest } from "../uiRequests";
import { freshStore } from "@/worktrees/fresh/freshStore";
import { SETTINGS_SECTIONS } from "@/settings/sections";
import { APP } from "./app";
import { NAVIGATION } from "./navigation";
import { WORKSPACES } from "./workspaces";
import { gitWindowStore } from "@/git/gitWindowStore";
import { startHarnessReview } from "@/suggestions/analyst";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/canvas/arrive", () => ({ arrive: vi.fn(), showNode: vi.fn(), arrivingNode: vi.fn(() => null) }));
vi.mock("@/canvas/viewActions", () => ({ fitScene: vi.fn(), zoomTo: vi.fn() }));
vi.mock("@/agents/waitingAgents", () => ({ currentWaitingAgents: vi.fn(() => []) }));
vi.mock("../goToRun", () => ({ goToNextWaiting: vi.fn() }));
vi.mock("@/shell/commandBarFocus", () => ({ focusCommandBar: vi.fn() }));
vi.mock("@/shell/workspaceActions", () => ({ closeTab: vi.fn(() => Promise.resolve()), deleteCanvas: vi.fn(() => Promise.resolve()), reopenLast: vi.fn(() => Promise.resolve()) }));
vi.mock("@/suggestions/analyst", () => ({ startHarnessReview: vi.fn(() => Promise.resolve()) }));
vi.mock("@/app/about", () => ({ showAbout: vi.fn(() => Promise.resolve()) }));
vi.mock("@/home/addProject", () => ({ addProject: vi.fn(() => Promise.resolve()) }));
vi.mock("@/shell/windowState", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/shell/windowState")>()),
  minimizeWindow: vi.fn(),
  toggleMaximizeWindow: vi.fn(),
  closeWindow: vi.fn(),
}));

const home: CommandContext = { project: false, workspaceId: null, terminalCount: 0, terminalId: null };
const busy: CommandContext = { project: true, workspaceId: "w1", terminalCount: 2, terminalId: "batman" };
const find = (list: readonly Command[], id: string) => list.find((c) => c.id === id)!;
const goHome = vi.fn();
const close = vi.fn(() => Promise.resolve());

beforeEach(() => {
  mockIPC(() => undefined);
  projectsStore.setState({ view: "project", goHome, close } as never);
  workspacesStore.setState({
    workspaces: [
      { id: "w1", projectId: "p1", name: "Workspace 1", position: 0, pantheon: null },
      { id: "w2", projectId: "p1", name: "Backend", position: 1, pantheon: null },
    ],
    activeId: "w1",
  } as never);
});
afterAll(() => clearMocks());

describe("Ctrl+Tab", () => {
  /** A group folded onto its label holding h1 and h2 (hidden), and two terminals standing loose, below. */
  const terminal = (id: string, x: number, y: number, frameId: string | null = null) => ({ ...createNodeElement("terminal", { x, y }), id, frameId }) as ExcalidrawElement;
  const group = (folded: boolean) =>
    ({
      id: "g",
      type: "frame",
      x: 0,
      y: 0,
      width: 2000,
      height: 600,
      isDeleted: false,
      frameId: null,
      groupIds: [],
      name: "Group",
      customData: { dummyplane: { kind: "group", role: "general", pantheon: "greek", ...(folded ? { folded: true } : {}) } },
    }) as unknown as ExcalidrawElement;
  const scene = (folded: boolean, loose = ["l1", "l2"]) => [
    terminal("h1", 400, 300, "g"),
    terminal("h2", 1200, 300, "g"),
    group(folded),
    ...loose.map((id, i) => terminal(id, 400 + 800 * i, 1400)),
  ];
  const press = (id: "terminal.next" | "terminal.previous", from: string | null) => find(NAVIGATION, id).run({ ...busy, terminalId: from });
  const withScene = (elements: ExcalidrawElement[]) => canvasStore.setState({ api: { getSceneElements: () => elements } as never });

  beforeEach(() => vi.mocked(arrive).mockClear());

  it("goes round the terminals on the screen, skipping those a folded group keeps off it", async () => {
    withScene(scene(true));
    await press("terminal.next", "l1");
    await press("terminal.next", "l2");
    await press("terminal.previous", "l1");
    expect(vi.mocked(arrive).mock.calls.map(([id]) => id)).toEqual(["l2", "l1", "l2"]);
  });

  it("starts from the first or the last when the terminal it leaves is hidden, and does nothing when all of them are", async () => {
    withScene(scene(true));
    await press("terminal.next", "h1");
    await press("terminal.previous", "h2");
    expect(vi.mocked(arrive).mock.calls.map(([id]) => id)).toEqual(["l1", "l2"]);
    vi.mocked(arrive).mockClear();
    withScene(scene(true, []));
    await press("terminal.next", "h1");
    await press("terminal.previous", null);
    expect(arrive).not.toHaveBeenCalled();
  });

  it("goes through an open group's terminals too", async () => {
    withScene(scene(false));
    await press("terminal.next", "h2");
    await press("terminal.next", "l2");
    expect(vi.mocked(arrive).mock.calls.map(([id]) => id)).toEqual(["l1", "h1"]);
  });
});

describe("Navigation", () => {
  it("lists the functions, in their fixed order", () => {
    agentsPanelStore.setState({ open: true });
    expect(NAVIGATION.filter((c) => c.id !== "palette.functions").map((c) => labelOf(c, busy))).toEqual([
      "Next agent",
      "Previous agent",
      "Go to the next waiting agent",
      "Go to…",
      "Overview",
      "Give control back to the canvas",
      "Fit to scene",
      "Zoom 100%",
      "Write an instruction",
      "Hide the Agents panel",
      "Memory",
      "Improve this project's setup",
      "Git window",
      "Home",
      "Close the project",
      "Go to line…",
    ]);
  });

  it("does what the buttons do", async () => {
    // From the palette, the keyboard: the fit lands at once.
    await find(NAVIGATION, "canvas.fit").run(busy);
    expect(fitScene).toHaveBeenCalledWith("keyboard");
    await find(NAVIGATION, "canvas.zoom100").run(busy);
    expect(zoomTo).toHaveBeenCalledWith(1);
    await find(NAVIGATION, "commandBar.focus").run(busy);
    expect(focusCommandBar).toHaveBeenCalled();
    await find(NAVIGATION, "project.home").run(busy);
    expect(goHome).toHaveBeenCalled();
    await find(NAVIGATION, "project.close").run(busy);
    expect(close).toHaveBeenCalled();
  });

  it("shows or hides the agents panel, named after its state", async () => {
    agentsPanelStore.setState({ open: false });
    const toggle = find(NAVIGATION, "agentsPanel.toggle");
    expect(labelOf(toggle, busy)).toBe("Show the Agents panel");
    await toggle.run(busy);
    expect(agentsPanelStore.getState().open).toBe(true);
    expect(labelOf(toggle, busy)).toBe("Hide the Agents panel");
  });

  it("offers the next waiting agent only while one waits, and starts from the current terminal", async () => {
    const next = find(NAVIGATION, "agent.nextWaiting");
    vi.mocked(currentWaitingAgents).mockReturnValue([]);
    expect(next.available(busy)).toBe(false);
    vi.mocked(currentWaitingAgents).mockReturnValue([{ id: "cyborg", kind: "terminal", name: "Cyborg", workspaceId: "w2", since: 0 }]);
    expect(next.available(busy)).toBe(true);
    await next.run(busy);
    expect(goToNextWaiting).toHaveBeenCalledWith("batman");
  });

  it("offers nothing but « Go to… » outside a project", () => {
    expect(NAVIGATION.filter((c) => c.available(home)).map((c) => c.id)).toEqual(["palette.goTo", "palette.functions"]);
  });
});

describe("Memory", () => {
  it("opens from the palette, in a project only", () => {
    const notes = find(NAVIGATION, "notes.open");
    // The tab holds the notes: "notes" still finds it.
    expect(labelOf(notes, busy)).toBe("Memory");
    expect(notes.keywords).toEqual(expect.arrayContaining(["notes", "instructions", "learned"]));
    expect(notes.available(home)).toBe(false);
    expect(notes.available(busy)).toBe(true);
    // In a workspace tab of their own, as the code is.
    const openNotes = vi.fn(async () => "n1");
    workspacesStore.setState({ openNotes } as never);
    void notes.run(busy);
    expect(openNotes).toHaveBeenCalled();
  });
});

describe("Improve the harness", () => {
  it("is offered in a project, and asks the analyst for the project the workspaces are in", () => {
    const improve = find(NAVIGATION, "harness.improve");
    expect(labelOf(improve, busy)).toBe("Improve this project's setup");
    expect(improve.keywords).toEqual(expect.arrayContaining(["suggestions", "preset", "skill"]));
    expect(improve.available(home)).toBe(false);
    expect(improve.available(busy)).toBe(true);
    workspacesStore.setState({ projectId: "p1" } as never);
    void improve.run(busy);
    expect(startHarnessReview).toHaveBeenCalledWith("p1");
  });

  it("does nothing while no project is open", () => {
    vi.mocked(startHarnessReview).mockClear();
    workspacesStore.setState({ projectId: null } as never);
    void find(NAVIGATION, "harness.improve").run(busy);
    expect(startHarnessReview).not.toHaveBeenCalled();
  });
});

describe("Git window", () => {
  const git = () => find(NAVIGATION, "git.window");

  it("is offered with Ctrl+Shift+B where the branch chip found a repository, and opens the window on it", async () => {
    gitWindowStore.setState({ repo: null, path: null });
    expect(labelOf(git(), busy)).toBe("Git window");
    expect(git().shortcut).toBe("Ctrl+Shift+B");
    expect(git().keywords).toContain("commit");
    expect(git().available(busy)).toBe(false);
    gitWindowStore.setState({ repo: "C:/code/api" });
    expect(git().available(home)).toBe(false);
    expect(git().available(busy)).toBe(true);
    await git().run(busy);
    expect(gitWindowStore.getState().path).toBe("C:/code/api");
    gitWindowStore.setState({ repo: null, path: null });
  });

  it("brings up the Code page's own changes there, where no canvas is on screen", async () => {
    const inPage = vi.fn();
    gitWindowStore.setState({ repo: null, path: null, inPage });
    expect(git().available(home)).toBe(true);
    await git().run(home);
    expect(inPage).toHaveBeenCalledOnce();
    expect(gitWindowStore.getState().path).toBeNull();
    gitWindowStore.setState({ inPage: null });
  });

  it("gives an open window the keyboard again, on its first changed file, rather than opening it twice", async () => {
    document.body.innerHTML = '<aside data-git-window><div role="tab" data-state="active" tabindex="0">Changes</div><button data-git-row tabindex="0">a.ts</button></aside><textarea></textarea>';
    document.querySelector("textarea")!.focus();
    gitWindowStore.setState({ repo: "C:/code/api", path: "C:/code/api" });
    await git().run(busy);
    expect(document.activeElement?.textContent).toBe("a.ts");
    gitWindowStore.setState({ repo: null, path: null });
    document.body.replaceChildren();
  });
});

describe("Workspaces", () => {
  it("creates, renames in the tab, deletes after the existing confirmation", async () => {
    const create = vi.fn(() => Promise.resolve());
    workspacesStore.setState({ create } as never);
    await find(WORKSPACES, "workspace.new").run(busy);
    expect(create).toHaveBeenCalled();
    await find(WORKSPACES, "workspace.rename").run(busy);
    expect(pendingUiRequest()).toEqual({ kind: "renameWorkspace", id: "w1" });
    await find(WORKSPACES, "workspace.delete").run(busy);
    expect(deleteCanvas).toHaveBeenCalledWith(expect.objectContaining({ id: "w1" }));
    await find(WORKSPACES, "workspace.close").run(busy);
    expect(closeTab).toHaveBeenCalledWith(expect.objectContaining({ id: "w1" }));
  });

  it("never deletes the last workspace", () => {
    expect(find(WORKSPACES, "workspace.delete").available(busy)).toBe(true);
    workspacesStore.setState({ workspaces: [{ id: "w1", projectId: "p1", name: "Workspace 1", position: 0, pantheon: null }] } as never);
    expect(find(WORKSPACES, "workspace.delete").available(busy)).toBe(false);
    expect(find(WORKSPACES, "workspace.close").available(busy)).toBe(false);
  });

  it("opens a closed canvas again, only while one is closed", async () => {
    workspacesStore.setState({ closed: [] });
    expect(find(WORKSPACES, "workspace.reopen").available(busy)).toBe(false);
    expect(find(WORKSPACES, "workspace.closed").available(busy)).toBe(false);
    workspacesStore.setState({ closed: [{ id: "w9" }] } as never);
    expect(find(WORKSPACES, "workspace.reopen").shortcut).toBe("Ctrl+Shift+T");
    await find(WORKSPACES, "workspace.reopen").run(busy);
    expect(reopenLast).toHaveBeenCalled();
    await find(WORKSPACES, "workspace.closed").run(busy);
    expect(pendingUiRequest()).toEqual({ kind: "closedCanvases" });
    workspacesStore.setState({ closed: [] });
  });
});

describe("Projets, Fenêtre, Aide", () => {
  it("adds a project at home only", async () => {
    const add = find(APP, "project.add");
    expect(add.available(busy)).toBe(false);
    projectsStore.setState({ view: "home" } as never);
    expect(add.available(home)).toBe(true);
    await add.run(home);
    expect(addProject).toHaveBeenCalled();
  });

  it("has a command for every section of Settings, found by the section's name", () => {
    for (const { id } of SETTINGS_SECTIONS) {
      const key = id.replace(/-(\w)/g, (_, letter: string) => letter.toUpperCase());
      expect(APP.map((each) => each.id), id).toContain(`app.settings.${key}`);
    }
    expect(labelOf(find(APP, "app.settings.themes"), busy)).toBe("Settings: Themes");
    expect(labelOf(find(APP, "app.settings.modelRouter"), busy)).toBe("Model router");
  });

  it("opens the window of a new chat in a worktree, in a project only", async () => {
    const make = find(APP, "project.worktreeChat");
    expect(make.available(home)).toBe(false);
    expect(labelOf(make, busy)).toBe("New chat in a worktree…");
    await make.run(busy);
    expect(freshStore.getState().shown).toBe(true);
    freshStore.setState({ state: null, shown: false });
  });

  it("drives the window and tells the version, everywhere", async () => {
    for (const id of ["window.minimize", "window.maximize", "window.close", "app.about"]) expect(find(APP, id).available(home)).toBe(true);
    await find(APP, "window.minimize").run(home);
    await find(APP, "window.maximize").run(home);
    await find(APP, "window.close").run(home);
    await find(APP, "app.about").run(home);
    expect([minimizeWindow, toggleMaximizeWindow, closeWindow, showAbout].every((f) => vi.mocked(f).mock.calls.length === 1)).toBe(true);
  });

  it("names the maximize command after the window's state", () => {
    windowStore.setState({ maximized: false });
    expect(labelOf(find(APP, "window.maximize"), home)).toBe("Maximize");
    windowStore.setState({ maximized: true });
    expect(labelOf(find(APP, "window.maximize"), home)).toBe("Restore");
  });
});

describe("Settings", () => {
  const w1 = { id: "w1", projectId: "p1", name: "Workspace 1", position: 0, pantheon: null };
  const w2 = { id: "w2", projectId: "p1", name: "Backend", position: 1, pantheon: null };
  const settingsTab = { id: "s1", projectId: "p1", name: "Settings", position: 2, pantheon: null, kind: "settings", folder: null };
  /** The `create_workspace` calls the backend got. */
  let created: unknown[];
  const kindOnScreen = () => {
    const { workspaces, activeId } = workspacesStore.getState();
    return workspaces.find((w) => w.id === activeId)?.kind;
  };

  beforeEach(() => {
    created = [];
    settingsPageStore.setState({ open: false, section: null });
    // In a project, Settings opens as a workspace tab of its own: the backend creates it, as it does for Notes.
    workspacesStore.setState({ projectId: "p1" });
    mockIPC((cmd, raw) => {
      if (cmd !== "create_workspace") return undefined;
      created.push(raw);
      const { name, kind } = raw as { name: string; kind: string };
      return { ...settingsTab, name, kind };
    });
  });
  afterEach(() => {
    stopWaitingForSettings();
    document.body.replaceChildren();
  });

  it("opens the Settings tab on Ctrl+, in a project, and its floating page on Home", async () => {
    const settings = find(APP, "app.settings");
    expect(settings.shortcut).toBe("Ctrl+,");
    expect(labelOf(settings, busy)).toBe("Open settings");
    expect(settings.keywords).toEqual(expect.arrayContaining(["settings", "preferences", "options", "config"]));
    // Home has no project, and Settings does not wait for one; a screen that is neither (still loading) has none to offer.
    projectsStore.setState({ view: "home" } as never);
    expect(settings.available(home)).toBe(true);
    projectsStore.setState({ view: "loading" } as never);
    expect(settings.available(home)).toBe(false);
    projectsStore.setState({ view: "project" } as never);
    expect(settings.available(busy)).toBe(true);
    await settings.run(busy);
    expect(created).toEqual([{ projectId: "p1", name: "Settings", kind: "settings" }]);
    expect(kindOnScreen()).toBe("settings");
    expect(settingsPageStore.getState()).toEqual({ open: false, section: null });
  });

  it("opens the tab on the section it showed last", async () => {
    settingsPageStore.setState({ open: false, section: "agents" });
    await find(APP, "app.settings").run(busy);
    expect(kindOnScreen()).toBe("settings");
    expect(settingsPageStore.getState()).toEqual({ open: false, section: "agents" });
  });

  it("goes back to the tab shown before it on Ctrl+, when the Settings tab is what shows", async () => {
    const settings = find(APP, "app.settings");
    workspacesStore.setState({ workspaces: [w1, w2, settingsTab] as never, activeId: "w2" });
    workspacesStore.setState({ activeId: "s1" });
    expect(labelOf(settings, busy)).toBe("Close settings");
    // Under the Settings tab the canvas is not live: the context says no project, and the command stays.
    expect(settings.available({ project: false, workspaceId: null, terminalCount: 0, terminalId: null })).toBe(true);
    await settings.run(busy);
    expect(workspacesStore.getState().activeId).toBe("w2");
    expect(created).toEqual([]);
    expect(labelOf(settings, busy)).toBe("Open settings");
  });

  it("closes the floating page on Ctrl+, when it is open", async () => {
    settingsPageStore.setState({ open: true, section: "general" });
    await find(APP, "app.settings").run(busy);
    expect(settingsPageStore.getState()).toEqual({ open: false, section: "general" });
    expect(created).toEqual([]);
  });

  it("app.settings.modelLevels goes straight to the Agents section, in the Settings tab, in a project only", async () => {
    const link = find(APP, "app.settings.modelLevels");
    expect(link.shortcut).toBeUndefined();
    expect(labelOf(link, busy)).toBe("Models by level");
    expect(link.keywords).toEqual(["model", "router", "level", "codex", "settings"]);
    expect(link.available(home)).toBe(false);
    expect(link.available(busy)).toBe(true);
    settingsPageStore.setState({ open: false, section: "general" });
    await link.run(busy);
    expect(created).toEqual([{ projectId: "p1", name: "Settings", kind: "settings" }]);
    expect(kindOnScreen()).toBe("settings");
    expect(settingsPageStore.getState()).toEqual({ open: false, section: "agents" });
  });

  describe("app.settings.fleetAgent opens the choice of the Fleet's CLI itself, not Settings", () => {
    beforeEach(() => fleetAgentStore.setState({ agent: null, asking: null, instant: false }));
    afterEach(() => answerFleetAgent(null));

    it("is « Fleet agent… » in the Help section with the other settings, in a project only", () => {
      const link = find(APP, "app.settings.fleetAgent");
      expect(link.shortcut).toBeUndefined();
      expect(labelOf(link, busy)).toBe("Fleet agent…");
      expect(sectionOf(link, busy)).toBe("Help");
      expect(link.keywords).toEqual(["fleet", "cli", "agent", "codex", "claude", "settings"]);
      expect(link.available(home)).toBe(false);
      expect(link.available(busy)).toBe(true);
    });

    it("asks the choice at once, as a command did, and leaves Settings where it was", async () => {
      settingsPageStore.setState({ open: false, section: "general" });
      await find(APP, "app.settings.fleetAgent").run(busy);
      expect(fleetAgentStore.getState().asking).not.toBeNull();
      expect(fleetAgentStore.getState().instant).toBe(true);
      expect(created).toEqual([]);
      expect(settingsPageStore.getState()).toEqual({ open: false, section: "general" });
    });
  });

  it("app.settings.modelLevels brings Models by level into view once the tab has drawn it", async () => {
    const scroll = vi.fn();
    const original = Element.prototype.scrollIntoView;
    Element.prototype.scrollIntoView = scroll;
    try {
      document.body.innerHTML = '<div data-settings-workspace><section data-settings-page><button role="tab" data-state="active"></button><div data-model-levels></div></section></div>';
      await find(APP, "app.settings.modelLevels").run(busy);
      await vi.waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
      expect(scroll).toHaveBeenCalledWith({ block: "start" });
      expect(scroll.mock.contexts).toEqual([document.querySelector("[data-model-levels]")]);
    } finally {
      Element.prototype.scrollIntoView = original;
    }
  });
});
