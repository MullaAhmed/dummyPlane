// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { open as pickDirectory } from "@tauri-apps/plugin-dialog";
import { arrive } from "@/canvas/arrive";
import { canvasStore, EMPTY_VIEW } from "@/canvas/canvasStore";
import { projectsStore, type Project } from "@/store/projects";
import { workspacesStore } from "@/store/workspaces";
import { agentsStore } from "./agentsStore";
import { defaultAgentStore } from "./defaultAgent";
import { launchFolderStore } from "./launchFolder";
import { addFleet } from "@/fleet/fleets";
import { launchAt, newConsole, newTerminalInFolder, placeFleet } from "./quickActions";
import { addTerminal } from "./terminals";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("@/fleet/fleets", () => ({ addFleet: vi.fn(() => Promise.resolve()) }));
vi.mock("./naming", async (importOriginal) => ({ ...(await importOriginal<typeof import("./naming")>()), nameForNewAgent: vi.fn(() => Promise.resolve("Batman")) }));
vi.mock("@/canvas/arrive", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/canvas/arrive")>()), arrive: vi.fn(() => true) }));
vi.mock("./terminals", async (importOriginal) => ({ ...(await importOriginal<typeof import("./terminals")>()), addTerminal: vi.fn(() => Promise.resolve("node")) }));

const project = { id: "p1", name: "api", path: "D:\\code\\api", lastOpenedAt: 0, missing: false } as Project;
/** The launch of a terminal is not awaited by `launchAt`: lets it reach `addTerminal`. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
/** What the last terminal added was given: its payload, and where. */
const added = () => {
  const [, payload, center] = vi.mocked(addTerminal).mock.lastCall!;
  return { payload, center };
};

beforeEach(async () => {
  mockIPC(() => undefined);
  vi.mocked(addTerminal).mockClear();
  vi.mocked(pickDirectory).mockReset();
  canvasStore.setState({ view: { ...EMPTY_VIEW, width: 1000, height: 800 }, frames: [] });
  workspacesStore.setState({
    projectId: "p1",
    workspaces: [{ id: "w1", projectId: "p1", name: "Workspace 1", position: 0, pantheon: null, kind: "canvas", folder: null }],
    activeId: "w1",
    status: "ready",
  });
  agentsStore.setState({ loaded: true, shells: [], agents: [{ id: "claude", available: true }, { id: "shell", available: true }] } as never);
  projectsStore.setState({ projects: [project], activeId: "p1" });
  defaultAgentStore.setState({ choice: "last", last: null });
  await settle();
  launchFolderStore.setState({ projectId: "p1", recent: [], loaded: true });
});
afterEach(() => {
  projectsStore.setState({ projects: [], activeId: null });
  clearMocks();
});

describe("a launch the user asks for", () => {
  it("starts in the project folder until the workspace picks another one", async () => {
    launchAt("claude");
    await settle();
    expect(added().payload).toMatchObject({ cwd: "D:\\code\\api", title: "Claude · api" });
  });

  it("becomes the Default agent: New console then starts the CLI launched last, while it is installed", async () => {
    agentsStore.setState({ loaded: true, shells: [], agents: [{ id: "claude", available: true }, { id: "codex", available: true }, { id: "shell", available: true }] } as never);
    launchAt("codex");
    await settle();
    expect(defaultAgentStore.getState().last).toBe("codex");
    await newConsole();
    await settle();
    expect(added().payload).toMatchObject({ agent: "codex" });
    launchAt("shell");
    await settle();
    expect(defaultAgentStore.getState().last, "a Shell is no CLI").toBe("codex");
  });

  it("starts in the workspace's folder once chosen, titled by its last segment", async () => {
    await launchFolderStore.getState().choose("D:\\work\\lib");
    launchAt("claude", { x: 10, y: 20 });
    await settle();
    expect(added()).toMatchObject({ payload: { agent: "claude", cwd: "D:\\work\\lib", title: "Claude · lib" }, center: { x: 10, y: 20 } });
  });

  it("is what New console does too, with the default agent", async () => {
    await launchFolderStore.getState().choose("D:\\work\\lib");
    await newConsole();
    await settle();
    expect(added().payload).toMatchObject({ agent: "claude", cwd: "D:\\work\\lib" });
  });

  it("gives the new terminal the keyboard, in the view the launch showed (the ring, the palette, the Agents panel)", async () => {
    vi.mocked(arrive).mockClear();
    launchAt("claude");
    await settle();
    expect(arrive).toHaveBeenCalledExactlyOnceWith("node", { moveView: false });
  });

  it("gives nothing the keyboard when nothing was placed", async () => {
    vi.mocked(arrive).mockClear();
    vi.mocked(addTerminal).mockResolvedValueOnce(null);
    launchAt("claude");
    await settle();
    expect(arrive).not.toHaveBeenCalled();
  });

  it("takes the options it is given over the launch folder", async () => {
    await launchFolderStore.getState().choose("D:\\work\\lib");
    launchAt("shell", undefined, { cwd: "D:\\elsewhere", shell: "default", title: "", command: "" });
    await settle();
    expect(added().payload).toMatchObject({ cwd: "D:\\elsewhere", title: "Terminal · elsewhere" });
  });
});

describe("New terminal in folder…", () => {
  it("asks for a folder, opened on the one in force, then starts the default agent there", async () => {
    vi.mocked(pickDirectory).mockResolvedValueOnce("D:\\other\\tool");
    await newTerminalInFolder({ x: 3, y: 4 });
    await settle();
    expect(pickDirectory).toHaveBeenCalledWith(expect.objectContaining({ directory: true, defaultPath: "D:\\code\\api" }));
    expect(added()).toMatchObject({ payload: { agent: "claude", cwd: "D:\\other\\tool", title: "Claude · tool" }, center: { x: 3, y: 4 } });
  });

  it("is a one-off: the folder is offered again, the next launches stay where they were", async () => {
    vi.mocked(pickDirectory).mockResolvedValueOnce("D:\\other\\tool");
    await newTerminalInFolder();
    await settle();
    expect(launchFolderStore.getState().recent).toEqual(["D:\\other\\tool"]);
    expect(workspacesStore.getState().workspaces[0].folder).toBeNull();
    launchAt("claude");
    await settle();
    expect(added().payload).toMatchObject({ cwd: "D:\\code\\api" });
  });

  it("opens the picker on the launch folder when one was chosen", async () => {
    await launchFolderStore.getState().choose("D:\\work\\lib");
    vi.mocked(pickDirectory).mockResolvedValueOnce(null);
    await newTerminalInFolder();
    expect(pickDirectory).toHaveBeenCalledWith(expect.objectContaining({ defaultPath: "D:\\work\\lib" }));
  });

  it("starts nothing when the picker is cancelled", async () => {
    vi.mocked(pickDirectory).mockResolvedValueOnce(null);
    await newTerminalInFolder();
    await settle();
    expect(addTerminal).not.toHaveBeenCalled();
    expect(launchFolderStore.getState().recent).toEqual([]);
  });
});

describe("Fleet", () => {
  it("places a Generic fleet at the point given, or at the center of the view", () => {
    vi.mocked(addFleet).mockClear();
    placeFleet({ x: 5, y: 6 });
    expect(addFleet).toHaveBeenLastCalledWith("w1", { x: 5, y: 6 }, undefined);
    placeFleet();
    expect(vi.mocked(addFleet).mock.lastCall?.[0]).toBe("w1");
    expect(vi.mocked(addFleet).mock.lastCall?.[2]).toBeUndefined();
  });

  it("places a fleet of the type picked", () => {
    vi.mocked(addFleet).mockClear();
    placeFleet({ x: 5, y: 6 }, "t-audit");
    expect(addFleet).toHaveBeenLastCalledWith("w1", { x: 5, y: 6 }, "t-audit");
  });
});
