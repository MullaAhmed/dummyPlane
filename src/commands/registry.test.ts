// @vitest-environment happy-dom
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { toast } from "sonner";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { arrive } from "@/canvas/arrive";
import { canvasStore } from "@/canvas/canvasStore";
import { lastTerminalOf, terminalWithKeyboard } from "@/canvas/keyboardFocus";
import { nodesStore } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { workspacesStore } from "@/store/workspaces";
import { commandFor, runCommand, type Command, type CommandContext } from "./command";
import { paletteStore } from "./paletteState";
import { COMMANDS, commandContext } from "./registry";
import { errorToasts } from "@/lib/errorToast.testkit";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/canvas/arrive", () => ({ arrive: vi.fn(), arrivingNode: vi.fn(() => null) }));
vi.mock("@/canvas/keyboardFocus", () => ({ terminalWithKeyboard: vi.fn(() => null), lastTerminalOf: vi.fn(() => null) }));

const home: CommandContext = { project: false, workspaceId: null, terminalCount: 0, terminalId: null };
const empty: CommandContext = { project: true, workspaceId: "w1", terminalCount: 0, terminalId: null };
const busy: CommandContext = { project: true, workspaceId: "w1", terminalCount: 3, terminalId: "cyborg" };
const command = (id: string) => COMMANDS.find((c) => c.id === id)!;
const terminal = (id: string, x: number) =>
  ({ id, type: "embeddable", customData: { kind: "terminal" }, x, y: 100, width: 300, height: 200, isDeleted: false, frameId: null }) as unknown as ExcalidrawElement;

beforeAll(async () => {
  mockIPC(() => undefined);
  for (const id of ["batman", "cyborg", "flash"]) {
    await nodesStore.getState().create(id, {
      workspaceId: "w1",
      kind: "terminal",
      payload: { title: id, name: id, agent: "claude", cwd: "C:/code", shell: "default", command: "", sessionId: `s-${id}` },
    });
  }
});
beforeEach(() => {
  vi.mocked(arrive).mockClear();
  canvasStore.setState({
    api: {
      getSceneElements: () => [terminal("batman", 0), terminal("cyborg", 400), terminal("flash", 800)],
      getAppState: () => ({ selectedElementIds: {} }),
    } as unknown as ExcalidrawImperativeAPI,
    nodeIds: ["batman", "cyborg", "flash"],
  });
  projectsStore.setState({ view: "project" } as never);
  workspacesStore.setState({ status: "ready", activeId: "w1" } as never);
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => clearMocks());

describe("the registry", () => {
  it("names each command once and gives each shortcut to one command", () => {
    const ids = COMMANDS.map((c) => c.id);
    expect(new Set(ids).size).toBe(ids.length);
    const shortcuts = COMMANDS.flatMap((c) => (c.shortcut ? [c.shortcut] : []));
    expect(new Set(shortcuts).size).toBe(shortcuts.length);
    expect(new Set(shortcuts)).toEqual(new Set(["Ctrl+Tab", "Ctrl+Shift+Tab", "Ctrl+P", "Ctrl+Shift+P", "Shift+Escape", "Ctrl+Shift+A", "Ctrl+G", "Ctrl+Shift+G", "Ctrl+Shift+B", "Ctrl+Shift+M", "Ctrl+Shift+T", "Ctrl+,"]));
  });

  it("offers the terminal steps only with terminals, the palette everywhere", () => {
    const ids = (ctx: CommandContext) => COMMANDS.filter((c) => c.available(ctx)).map((c) => c.id);
    expect(ids(home)).toEqual(expect.arrayContaining(["palette.goTo", "palette.functions"]));
    expect(ids(home)).not.toContain("terminal.next");
    expect(ids(empty)).not.toContain("terminal.next");
    expect(ids(busy)).toEqual(expect.arrayContaining(["terminal.next", "terminal.previous", "canvas.release", "canvas.overview"]));
  });

  it("opens the palette from anywhere, in either mode", async () => {
    await command("palette.functions").run(home);
    expect(paletteStore.getState()).toMatchObject({ open: true, query: "> ", context: home });
    await command("palette.goTo").run(home);
    expect(paletteStore.getState().query).toBe("");
    paletteStore.setState({ open: false });
  });

  it("goes to the next and the previous terminal in reading order, from the current one", async () => {
    await command("terminal.next").run(busy);
    expect(arrive).toHaveBeenLastCalledWith("flash");
    await command("terminal.previous").run(busy);
    expect(arrive).toHaveBeenLastCalledWith("batman");
    await command("terminal.next").run({ ...busy, terminalId: null });
    expect(arrive).toHaveBeenLastCalledWith("batman");
    await command("terminal.previous").run({ ...busy, terminalId: null });
    expect(arrive).toHaveBeenLastCalledWith("flash");
  });

  it("finds the command of a shortcut only where it is available", () => {
    expect(commandFor(COMMANDS, "Ctrl+Tab", busy)?.id).toBe("terminal.next");
    expect(commandFor(COMMANDS, "Ctrl+Tab", empty)).toBeNull();
    expect(commandFor(COMMANDS, "Ctrl+P", home)?.id).toBe("palette.goTo");
    expect(commandFor(COMMANDS, "Ctrl+,", empty)?.id).toBe("app.settings");
    // Home has no project and Settings opens there as its floating page.
    projectsStore.setState({ view: "home" } as never);
    expect(commandFor(COMMANDS, "Ctrl+,", home)?.id).toBe("app.settings");
    projectsStore.setState({ view: "project" } as never);
  });

  it("says when a command fails", async () => {
    const error = vi.spyOn(toast, "error").mockImplementation(() => "");
    const failing: Command = { ...command("canvas.overview"), run: () => Promise.reject(new Error("canvas absent")) };
    runCommand(failing, busy);
    await vi.waitFor(() => expect(errorToasts(error)).toEqual([{ title: "Could not run “Overview”", description: "canvas absent" }]));
  });
});

describe("commandContext", () => {
  it("reads the open project, its workspace on screen and its terminals", () => {
    expect(commandContext()).toEqual({ project: true, workspaceId: "w1", terminalCount: 3, terminalId: null });
  });

  it("starts from the terminal that has the keyboard, else from the last one of the workspace", () => {
    vi.mocked(lastTerminalOf).mockReturnValue("flash");
    expect(commandContext().terminalId).toBe("flash");
    vi.mocked(terminalWithKeyboard).mockReturnValue("cyborg");
    expect(commandContext().terminalId).toBe("cyborg");
    vi.mocked(terminalWithKeyboard).mockReturnValue(null);
  });

  it("forgets a remembered terminal that left the canvas", () => {
    vi.mocked(lastTerminalOf).mockReturnValue("closed-meanwhile");
    expect(commandContext().terminalId).toBeNull();
  });

  it("knows the home screen", () => {
    projectsStore.setState({ view: "home" } as never);
    expect(commandContext()).toEqual({ project: false, workspaceId: null, terminalCount: 0, terminalId: null });
  });
});

describe("what each context lists", () => {
  const sectionsOf = (ctx: CommandContext) =>
    [...new Set(COMMANDS.filter((c) => c.available(ctx)).map((c) => (typeof c.section === "function" ? c.section(ctx) : c.section)))];
  const idsOf = (ctx: CommandContext) => COMMANDS.filter((c) => c.available(ctx)).map((c) => c.id);

  it("at home: navigation, window and help only (no workspaces, drawing or scene)", () => {
    expect(sectionsOf(home).sort()).toEqual(["Help", "Navigation", "Window"]);
    expect(idsOf(home)).toMatchInlineSnapshot(`
      [
        "palette.goTo",
        "palette.functions",
        "window.minimize",
        "window.maximize",
        "window.close",
        "app.shortcuts",
        "app.about",
        "app.updates",
        "app.logs",
        "app.troubleshoot",
      ]
    `);
  });

  it("in a project without a terminal: the workspaces, drawing and scene are there, no terminal or group line", () => {
    expect(sectionsOf(empty)).toMatchInlineSnapshot(`
      [
        "Navigation",
        "Tabs",
        "Agents",
        "Drawing",
        "Scene",
        "Projects",
        "Window",
        "Help",
      ]
    `);
    expect(idsOf(empty).filter((id) => id.startsWith("terminal.") || id.startsWith("group.") || id.startsWith("fleet."))).toEqual([]);
  });

  it("on a terminal: the lines of the terminal section", () => {
    expect(idsOf(busy).filter((id) => id.startsWith("terminal."))).toMatchInlineSnapshot(`
      [
        "terminal.next",
        "terminal.previous",
        "terminal.rename",
        "terminal.duplicate",
        "terminal.continueAsChat",
        "terminal.review",
        "terminal.relaunch",
        "terminal.resumeSession",
        "terminal.newSession",
        "terminal.continueLatest",
        "terminal.minimize",
        "terminal.note",
        "terminal.close",
        "terminal.link",
        "terminal.copy",
        "terminal.addToChat",
        "terminal.paste",
        "terminal.copyLink",
      ]
    `);
  });
});

it("a failed command says what its button says", async () => {
  const error = vi.spyOn(toast, "error").mockImplementation(() => "");
  for (const id of ["terminal.duplicate", "workspace.new", "workspace.delete", "group.linkFleet"]) {
    runCommand({ ...command(id), run: () => Promise.reject(new Error("boom")) }, busy);
  }
  await vi.waitFor(() => expect(error).toHaveBeenCalledTimes(4));
  // What the button says it does, in a title of its own; the error under it, never "Error:" in the title (Alerts).
  expect(errorToasts(error)).toEqual([
    { title: "Could not duplicate the agent", description: "boom" },
    { title: "Could not create the canvas", description: "boom" },
    { title: "Could not delete the canvas", description: "boom" },
    { title: "Could not create the Fleet", description: "boom" },
  ]);
});
