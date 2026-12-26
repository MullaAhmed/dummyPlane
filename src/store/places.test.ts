// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { projectOfWorkspace } from "@/agentPresets/launch";
import type { Workspace as SavedWorkspace } from "@/ipc/db";
import { canvasesOfProject, everyClosedCanvas, everyWorkspace, holdEveryProject, holdProject, projectIdOf, projectOfClosed, workspaceOf, workspacesOfProject } from "./places";
import { projectsStore, type Project } from "./projects";
import { isOnScreen, screenCanvasId, screenProjectId } from "./screen";
import { knownWorkspaceFolder, workspaceFolder } from "./workspaceFolder";
import { rebaseWorkspaceFolders, workspacesStore } from "./workspaces";

const project = (id: string, path: string, missing = false) => ({ id, name: id, path, lastOpenedAt: 0, missing }) as Project;
const row = (id: string, projectId: string, more: Partial<SavedWorkspace> = {}): SavedWorkspace => ({ id, projectId, name: id, position: 0, pantheon: null, kind: "canvas", folder: null, ...more });

let rows: SavedWorkspace[] = [];
let closed: Record<string, string[]> = {};
let calls: { cmd: string; args: Record<string, unknown> }[] = [];
let unreadable = "";

const count = (cmd: string) => calls.filter((call) => call.cmd === cmd).length;

beforeEach(() => {
  rows = [row("a1", "a"), row("a2", "a", { folder: "D:/lib" }), row("b1", "b", { pantheon: "marvel" }), row("b2", "b", { folder: "C:/web/packages" }), row("bs", "b", { kind: "settings" })];
  closed = { b: ["b-shut"] };
  calls = [];
  unreadable = "";
  mockIPC((cmd, raw) => {
    const args = (raw ?? {}) as Record<string, string>;
    calls.push({ cmd, args });
    if (cmd === "list_workspaces") {
      if (args.projectId === unreadable) throw new Error("locked");
      return rows.filter((w) => w.projectId === args.projectId).map((w) => ({ ...w }));
    }
    if (cmd === "list_closed_workspaces") return (closed[args.projectId] ?? []).map((id) => ({ id, name: id, closedAt: 1, nodes: [] }));
    if (cmd === "reopen_workspace") return { ...rows.find((w) => w.id === args.id)! };
    if (cmd === "get_setting") return null;
    return undefined;
  });
  projectsStore.setState({ projects: [project("a", "C:/api"), project("b", "C:/web"), project("gone", "C:/gone", true)], activeId: "a", view: "project" });
  workspacesStore.setState({ projectId: null, workspaces: [], activeId: null, closed: [], held: {}, lastCanvasId: null, status: "loading" });
});
afterEach(clearMocks);

const load = (id: string) => workspacesStore.getState().load(id);

describe("a project the window does not show", () => {
  it("stays readable once left, its closed canvases too, and the outputs' tabs do not", async () => {
    await load("b");
    workspacesStore.getState().openOutput("out", "b1", "Report");
    await load("a");
    expect(screenProjectId()).toBe("a");
    expect(workspacesStore.getState().workspaces.map((w) => w.id)).toEqual(["a1", "a2"]);
    expect(workspacesOfProject("b").map((w) => w.id)).toEqual(["b1", "b2", "bs"]);
    expect(canvasesOfProject("b").map((w) => w.id)).toEqual(["b1", "b2"]);
    expect(projectIdOf("b1")).toBe("b");
    expect(projectOfClosed("b-shut")).toBe("b");
    expect(everyClosedCanvas().map((c) => c.id)).toEqual(["b-shut"]);
  });

  it("is on screen alone once it is opened again: no canvas is in two lists", async () => {
    await load("b");
    await load("a");
    const opening = load("b");
    // Its list on screen is empty while it is read: what was held stands in.
    expect(workspacesOfProject("b")).toHaveLength(3);
    await opening;
    expect(Object.keys(workspacesStore.getState().held)).toEqual(["a"]);
    expect(everyWorkspace().map((w) => w.id)).toEqual(["b1", "b2", "bs", "a1", "a2"]);
  });

  it("can be read without being shown, once however many ask", async () => {
    await load("a");
    const before = count("list_workspaces");
    await Promise.all([holdProject("b"), holdProject("b")]);
    await holdProject("b");
    await holdProject("a");
    expect(count("list_workspaces")).toBe(before + 1);
    expect(screenProjectId()).toBe("a");
    expect(screenCanvasId()).toBe("a1");
    expect(isOnScreen("b1")).toBe(false);
    expect(workspaceOf("b1")?.pantheon).toBe("marvel");
  });

  it("does not come back over the one on screen when it is opened while it is read", async () => {
    await load("a");
    const reading = holdProject("b");
    await load("b");
    await reading;
    expect(workspacesStore.getState().held.b).toBeUndefined();
  });

  it("creates nothing in the database when it is only read", async () => {
    rows = rows.filter((w) => w.projectId !== "b");
    await load("a");
    await holdProject("b");
    expect(workspacesOfProject("b")).toEqual([]);
    expect(count("create_workspace") + count("reopen_workspace")).toBe(0);
  });

  it("is left out when it cannot be read, and the others are read; a missing folder is not asked for", async () => {
    projectsStore.setState((s) => ({ projects: [...s.projects, project("c", "C:/c")] }));
    rows.push(row("c1", "c"));
    unreadable = "b";
    await load("a");
    await holdEveryProject();
    expect(Object.keys(workspacesStore.getState().held)).toEqual(["c"]);
    expect(calls.some((call) => call.args.projectId === "gone")).toBe(false);
    unreadable = "";
    await holdProject("b");
    expect(projectIdOf("b1")).toBe("b");
  });

  it("is told by its own folder and its own project, never the ones on screen", async () => {
    await load("b");
    await load("a");
    expect(workspaceFolder("b1")).toBe("C:/web");
    expect(workspaceFolder("b2")).toBe("C:/web/packages");
    expect(knownWorkspaceFolder("b1")).toBe("C:/web");
    expect(projectOfWorkspace("b1")).toBe("b");
    // A canvas nothing knows is no canvas of the project on screen.
    expect(workspaceFolder("nowhere")).toBe("");
    expect(projectOfWorkspace("nowhere")).toBeNull();
  });

  it("keeps its pantheon, folder and names, changed in its own list", async () => {
    await load("b");
    await load("a");
    const store = workspacesStore.getState();
    expect(await store.ensurePantheon("b1")).toBe("marvel");
    expect(count("set_workspace_pantheon")).toBe(0);
    await store.setFolder("b1", "E:/other");
    await store.rename("b1", "Board");
    expect(workspaceOf("b1")).toMatchObject({ folder: "E:/other", name: "Board", pantheon: "marvel" });
    await expect(store.rename("b2", "board")).rejects.toThrow();
    // The same name in another project is no clash.
    await store.rename("b2", "a1");
    rebaseWorkspaceFolders("b", "C:/web", "F:/web");
    expect(workspaceOf("b1")?.folder).toBe("E:/other");
    expect(workspacesStore.getState().workspaces.map((w) => w.name)).toEqual(["a1", "a2"]);
  });

  it("opens a closed canvas of its own again in its own list, and the window stays where it is", async () => {
    await load("b");
    await load("a");
    rows.push(row("b-shut", "b", { name: "b1" }));
    const back = await workspacesStore.getState().reopen("b-shut");
    // An open tab there has its name.
    expect(back).toMatchObject({ id: "b-shut", projectId: "b", name: "b1 (2)" });
    expect(workspacesOfProject("b").map((w) => w.id)).toEqual(["b1", "b2", "bs", "b-shut"]);
    expect(everyClosedCanvas()).toEqual([]);
    expect(workspacesStore.getState()).toMatchObject({ projectId: "a", activeId: "a1" });
  });

  it("does not have a pantheon written over one nobody read", async () => {
    await load("a");
    await workspacesStore.getState().ensurePantheon("b1");
    expect(count("set_workspace_pantheon")).toBe(0);
  });

  it("is forgotten with its project", async () => {
    await load("b");
    await load("a");
    workspacesStore.getState().letGo("b");
    expect(workspaceOf("b1")).toBeUndefined();
  });
});
