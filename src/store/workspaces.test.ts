// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import type { Workspace } from "@/ipc/db";
import { canRemove, createWorkspacesStore, isCanvas, nextDefaultName, orderLeftOut, rebaseWorkspaceFolders, workspacesStore } from "./workspaces";

/** In-memory stand-in for the Rust workspace commands of project "p1". */
function fakeBackend(initial: string[] = [], activeSetting: string | null = null) {
  let counter = 0;
  const make = (name: string, position: number, kind: Workspace["kind"] = "canvas"): Workspace => ({
    id: `w${++counter}`,
    projectId: "p1",
    name,
    position,
    pantheon: null,
    kind,
    folder: null,
  });
  const db = {
    workspaces: initial.map((name, i) => make(name, i)),
    closed: [] as Workspace[],
    settings: new Map<string, unknown>(activeSetting ? [["ui.activeWorkspaceId.p1", activeSetting]] : []),
    /** The next saves of a folder are refused. */
    folderFails: false,
    /** The settings whose text was asked to be kept aside, and whether that is refused. */
    kept: [] as string[],
    keepFails: false,
  };
  mockIPC((cmd, raw) => {
    const args = raw as Record<string, string>;
    switch (cmd) {
      case "list_workspaces":
        return db.workspaces.filter((w) => w.projectId === args.projectId).map((w) => ({ ...w }));
      case "create_workspace": {
        // One code, one notes and one settings workspace per project: the backend hands back the existing one.
        const existing = args.kind !== "canvas" && db.workspaces.find((w) => w.kind === args.kind);
        if (existing) return existing;
        const w = make(args.name, db.workspaces.length, (args.kind as Workspace["kind"]) ?? "canvas");
        db.workspaces.push(w);
        return w;
      }
      case "rename_workspace":
        db.workspaces = db.workspaces.map((w) => (w.id === args.id ? { ...w, name: args.name } : w));
        return;
      case "delete_workspace":
        db.workspaces = db.workspaces.filter((w) => w.id !== args.id);
        db.closed = db.closed.filter((w) => w.id !== args.id);
        return;
      case "close_workspace":
        db.closed.unshift(...db.workspaces.filter((w) => w.id === args.id));
        db.workspaces = db.workspaces.filter((w) => w.id !== args.id);
        return;
      case "reopen_workspace": {
        const back = db.closed.find((w) => w.id === args.id)!;
        db.closed = db.closed.filter((w) => w !== back);
        db.workspaces.push(back);
        return { ...back };
      }
      case "list_closed_workspaces":
        return db.closed.map((w) => ({ id: w.id, name: w.name, closedAt: 1, nodes: [] }));
      case "set_workspace_folder":
        if (db.folderFails) throw { kind: "db", message: "database is locked" };
        db.workspaces = db.workspaces.map((w) => (w.id === args.id ? { ...w, folder: args.folder } : w));
        return;
      case "set_workspace_pantheon":
        db.workspaces = db.workspaces.map((w) => (w.id === args.id ? { ...w, pantheon: args.pantheon } : w));
        return;
      case "get_setting":
        return db.settings.get(args.key) ?? null;
      case "keep_setting":
        if (db.keepFails) throw { kind: "db", message: "database is locked" };
        db.kept.push(args.key);
        return `${args.key}.unreadable`;
      case "set_setting":
        db.settings.set(args.key, (raw as { value: unknown }).value);
        return;
    }
  });
  return db;
}

let store: ReturnType<typeof createWorkspacesStore>;
const state = () => store.getState();
const names = () => state().workspaces.map((w) => w.name);
const settled = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  store = createWorkspacesStore();
});
afterEach(() => clearMocks());

describe("orderLeftOut", () => {
  it("says how much of a saved order is not read: nothing, some entries, or all of it", () => {
    // An id of a tab since deleted is no loss: it is no tab any more.
    for (const whole of [null, undefined, [], ["w1", "w2"], ["w1", "gone"]]) expect(orderLeftOut(whole), JSON.stringify(whole)).toBe("none");
    expect(orderLeftOut(["w1", 7, "w2"])).toBe("some");
    for (const other of ["w1", 4, { a: 1 }, true]) expect(orderLeftOut(other), JSON.stringify(other)).toBe("all");
  });
});

describe("nextDefaultName", () => {
  it("uses the smallest free number", () => {
    const ws = (...n: string[]) =>
      n.map((name, i) => ({ id: String(i), projectId: "p1", name, position: i, pantheon: null, kind: "canvas" as const, folder: null }));
    expect(nextDefaultName([])).toBe("Workspace 1");
    expect(nextDefaultName(ws("Workspace 2"))).toBe("Workspace 1");
    expect(nextDefaultName(ws("Workspace 1", "Workspace 2"))).toBe("Workspace 3");
  });
});

describe("workspaces store", () => {
  it("creates a first workspace when a project has none", async () => {
    const db = fakeBackend();
    await state().load("p1");
    expect(names()).toEqual(["Workspace 1"]);
    expect(db.workspaces).toHaveLength(1);
    expect(state().status).toBe("ready");
    expect(state().projectId).toBe("p1");
  });

  it("reopens the workspace that was active last time in this project", async () => {
    fakeBackend(["A", "B"], "w2");
    await state().load("p1");
    expect(state().activeId).toBe("w2");
  });

  it("falls back to the first workspace when the saved one is gone", async () => {
    fakeBackend(["A"], "deleted");
    await state().load("p1");
    expect(state().activeId).toBe("w1");
  });

  it("creates a workspace in the project, makes it active and remembers it", async () => {
    const db = fakeBackend(["Workspace 1"]);
    await state().load("p1");
    await state().create();
    await settled();
    expect(names()).toEqual(["Workspace 1", "Workspace 2"]);
    expect(db.workspaces[1].projectId).toBe("p1");
    expect(db.settings.get("ui.activeWorkspaceId.p1")).toBe(state().activeId);
  });

  it("renames with trimming and ignores blank names", async () => {
    const db = fakeBackend(["A"]);
    await state().load("p1");
    await state().rename("w1", "  Front  ");
    await state().rename("w1", "   ");
    expect(names()).toEqual(["Front"]);
    expect(db.workspaces[0].name).toBe("Front");
  });

  it("refuses a name another workspace of the project already has, case aside", async () => {
    const db = fakeBackend(["A", "Front"]);
    await state().load("p1");
    await expect(state().rename("w1", " front ")).rejects.toThrow("front");
    expect(names()).toEqual(["A", "Front"]);
    expect(db.workspaces[0].name).toBe("A");
    await state().rename("w2", "FRONT");
    expect(names()).toEqual(["A", "FRONT"]);
  });

  it("has the saved order's text kept aside before a move saves over it, when it reads only in part", async () => {
    const db = fakeBackend(["A", "B", "C"]);
    db.settings.set("ui.workspaceOrder.p1", ["w3", 7, "w1"]);
    await state().load("p1");
    // What can be read still orders the tabs; the rest is kept, once, before any save.
    expect(names()).toEqual(["C", "A", "B"]);
    expect(db.kept).toEqual(["ui.workspaceOrder.p1"]);
    db.settings.set("ui.workspaceOrder.p1", { not: "a list" });
    store = createWorkspacesStore();
    await state().load("p1");
    expect(names()).toEqual(["A", "B", "C"]);
    expect(db.kept).toEqual(["ui.workspaceOrder.p1", "ui.workspaceOrder.p1"]);
    // A saved order that reads whole, with an id gone (a deleted tab), is nothing to keep.
    db.kept.length = 0;
    db.settings.set("ui.workspaceOrder.p1", ["w3", "gone", "w1"]);
    store = createWorkspacesStore();
    await state().load("p1");
    expect(db.kept).toEqual([]);
  });

  it("opens the project all the same when the order's text cannot be kept, in the order the tabs had before it was saved", async () => {
    const db = fakeBackend(["A", "B", "C"]);
    db.keepFails = true;
    db.settings.set("ui.workspaceOrder.p1", ["w3", 7, "w1"]);
    await state().load("p1");
    expect(state().status).toBe("ready");
    expect(names()).toEqual(["A", "B", "C"]);
  });

  it("moves a tab to a place, and remembers the order for the next start", async () => {
    const db = fakeBackend(["A", "B", "C"]);
    await state().load("p1");
    await state().move("w3", 0);
    expect(names()).toEqual(["C", "A", "B"]);
    expect(db.settings.get("ui.workspaceOrder.p1")).toEqual(["w3", "w1", "w2"]);
    await state().move("w3", 99);
    expect(names()).toEqual(["A", "B", "C"]);
    store = createWorkspacesStore();
    await state().load("p1");
    expect(names()).toEqual(["A", "B", "C"]);
    await state().move("w2", 0);
    store = createWorkspacesStore();
    await state().load("p1");
    expect(names()).toEqual(["B", "A", "C"]);
  });

  it("never removes the last workspace", async () => {
    const db = fakeBackend(["A"]);
    await state().load("p1");
    await state().remove("w1");
    expect(names()).toEqual(["A"]);
    expect(db.workspaces).toHaveLength(1);
  });

  it("selects the next workspace when the active one is removed, or the previous when it was last", async () => {
    fakeBackend(["A", "B", "C"]);
    await state().load("p1");
    state().select("w2");
    await state().remove("w2");
    expect(state().activeId).toBe("w3");
    await state().remove("w3");
    expect(state().activeId).toBe("w1");
  });

  it("keeps the tab the user selected while the active one was being deleted", async () => {
    fakeBackend(["A", "B", "C"]);
    await state().load("p1");
    state().select("w2");
    const removed = state().remove("w2");
    // Clicked while the backend deletes it.
    state().select("w1");
    await removed;
    expect(state().activeId).toBe("w1");
    expect(names()).toEqual(["A", "C"]);
  });

  it("saves the pantheon of a workspace", async () => {
    const db = fakeBackend(["A"]);
    await state().load("p1");
    await state().setPantheon("w1", "marvel");
    expect(state().workspaces[0].pantheon).toBe("marvel");
    expect(db.workspaces[0].pantheon).toBe("marvel");
  });

  it("chooses the pantheon of a workspace once", async () => {
    const db = fakeBackend(["A"]);
    await state().load("p1");
    expect(await state().ensurePantheon("w1")).toBe("dc");
    expect(await state().ensurePantheon("w1")).toBe("dc");
    expect(db.workspaces[0].pantheon).toBe("dc");
  });

  it("gives the agents outside groups a pantheon no group uses", async () => {
    const db = fakeBackend(["A"]);
    await state().load("p1");
    expect(await state().ensurePantheon("w1", ["dc", "marvel"])).toBe("throne-of-glass");
    expect(db.workspaces[0].pantheon).toBe("throne-of-glass");
  });

  it("gives a new workspace the project's folder, and reads a workspace without one the same way", async () => {
    const db = fakeBackend(["A"]);
    delete (db.workspaces[0] as Partial<Workspace>).folder;
    await state().load("p1");
    await state().create();
    expect(state().workspaces.map((w) => w.folder)).toEqual([null, null]);
  });

  it("saves the folder of a workspace, and clears it with null", async () => {
    const db = fakeBackend(["A", "B"]);
    await state().load("p1");
    await state().setFolder("w1", "  D:/work/api  ");
    expect(state().workspaces.map((w) => w.folder)).toEqual(["D:/work/api", null]);
    expect(db.workspaces[0].folder).toBe("D:/work/api");
    await state().setFolder("w1", null);
    expect(state().workspaces[0].folder).toBeNull();
    expect(db.workspaces[0].folder).toBeNull();
    // A blank folder is no folder.
    await state().setFolder("w1", "D:/work/api");
    await state().setFolder("w1", "   ");
    expect(db.workspaces[0].folder).toBeNull();
  });

  it("changes the folder before the save comes back, and puts the old one back when it is refused", async () => {
    const db = fakeBackend(["A"]);
    await state().load("p1");
    await state().setFolder("w1", "D:/one");
    db.folderFails = true;
    const saving = state().setFolder("w1", "D:/two");
    expect(state().workspaces[0].folder).toBe("D:/two");
    await expect(saving).rejects.toBeDefined();
    expect(state().workspaces[0].folder).toBe("D:/one");
    expect(db.workspaces[0].folder).toBe("D:/one");
  });

  it("reads a workspace without a kind as a canvas", async () => {
    const db = fakeBackend(["A"]);
    delete (db.workspaces[0] as Partial<Workspace>).kind;
    await state().load("p1");
    expect(state().workspaces[0].kind).toBe("canvas");
  });

  it("creates the code workspace once and selects it", async () => {
    const db = fakeBackend(["A"]);
    await state().load("p1");
    const first = await state().openCode();
    expect(state().activeId).toBe(first);
    expect(state().workspaces.find((w) => w.id === first)?.kind).toBe("code");
    state().select("w1");
    expect(await state().openCode()).toBe(first);
    expect(db.workspaces.filter((w) => w.kind === "code")).toHaveLength(1);
    expect(state().workspaces).toHaveLength(2);
  });

  it("remembers the last canvas on screen through the code workspace", async () => {
    fakeBackend(["A", "B"]);
    await state().load("p1");
    state().select("w2");
    await state().openCode();
    expect(state().lastCanvasId).toBe("w2");
  });

  it("gives a project a canvas when it has only its code workspace", async () => {
    const db = fakeBackend();
    db.workspaces.push({ id: "c1", projectId: "p1", name: "Code", position: 0, pantheon: null, kind: "code", folder: null });
    await state().load("p1");
    expect(state().workspaces.map((w) => w.kind)).toEqual(["canvas", "code"]);
  });

  it("may remove the code workspace but never the last canvas", async () => {
    fakeBackend(["A"]);
    await state().load("p1");
    const code = await state().openCode();
    const [canvas, codeWorkspace] = state().workspaces;
    expect(canRemove(state().workspaces, canvas)).toBe(false);
    expect(canRemove(state().workspaces, codeWorkspace)).toBe(true);
    await state().remove("w1");
    expect(state().workspaces).toHaveLength(2);
    await state().remove(code!);
    expect(names()).toEqual(["A"]);
    expect(state().activeId).toBe("w1");
  });

  it("opens the notes in a tab of their own, created once and selected", async () => {
    const db = fakeBackend(["A"]);
    await state().load("p1");
    const notes = await state().openNotes();
    expect(state().activeId).toBe(notes);
    // The notes tab is the Memory tab: its kind stays as saved, its name is the tab's.
    expect(state().workspaces.find((w) => w.id === notes)).toMatchObject({ kind: "notes", name: "Memory" });
    state().select("w1");
    expect(await state().openNotes()).toBe(notes);
    expect(db.workspaces.filter((w) => w.kind === "notes")).toHaveLength(1);
  });

  it("never takes the notes tab for a canvas: the last canvas stays, the notes may go", async () => {
    const db = fakeBackend(["A"]);
    await state().load("p1");
    state().select("w1");
    const notes = await state().openNotes();
    expect(state().lastCanvasId).toBe("w1");
    const [canvas, notesTab] = state().workspaces;
    expect(canRemove(state().workspaces, canvas)).toBe(false);
    expect(canRemove(state().workspaces, notesTab)).toBe(true);
    await state().remove(notes!);
    expect(names()).toEqual(["A"]);
    // A project left with its notes tab only gets a canvas back.
    db.workspaces = [{ id: "n1", projectId: "p1", name: "Notes", position: 0, pantheon: null, kind: "notes", folder: null }];
    await state().load("p1");
    expect(state().workspaces.map((w) => w.kind)).toEqual(["canvas", "notes"]);
    // A tab created as "Notes", before it held the whole memory, reads under its new name; one the user renamed keeps theirs.
    expect(state().workspaces.find((w) => w.kind === "notes")?.name).toBe("Memory");
    db.workspaces = [{ id: "n1", projectId: "p1", name: "Wiki", position: 0, pantheon: null, kind: "notes", folder: null }];
    await state().load("p1");
    expect(state().workspaces.find((w) => w.kind === "notes")?.name).toBe("Wiki");
  });

  it("opens the settings in a tab of their own, created once and selected", async () => {
    const db = fakeBackend(["A"]);
    await state().load("p1");
    const settings = await state().openSettings();
    expect(state().activeId).toBe(settings);
    expect(state().workspaces.find((w) => w.id === settings)).toMatchObject({ kind: "settings", name: "Settings" });
    state().select("w1");
    expect(await state().openSettings()).toBe(settings);
    expect(state().activeId).toBe(settings);
    expect(db.workspaces.filter((w) => w.kind === "settings")).toHaveLength(1);
    expect(state().workspaces).toHaveLength(2);
  });

  it("never takes the settings tab for a canvas: the last canvas stays, the settings tab may go", async () => {
    const db = fakeBackend(["A"]);
    await state().load("p1");
    state().select("w1");
    const settings = await state().openSettings();
    expect(state().lastCanvasId).toBe("w1");
    const [canvas, settingsTab] = state().workspaces;
    expect(canRemove(state().workspaces, canvas)).toBe(false);
    expect(canRemove(state().workspaces, settingsTab)).toBe(true);
    await state().remove(settings!);
    expect(names()).toEqual(["A"]);
    // A project left with its settings tab only gets a canvas back.
    db.workspaces = [{ id: "s1", projectId: "p1", name: "Settings", position: 0, pantheon: null, kind: "settings", folder: null }];
    await state().load("p1");
    expect(state().workspaces.map((w) => w.kind)).toEqual(["canvas", "settings"]);
  });

  describe("an output shown large in a tab", () => {
    const open = async (names: string[] = ["A", "B"]) => {
      const db = fakeBackend(names);
      await state().load("p1");
      return db;
    };

    it("opens beside its canvas, after the outputs already open from it, once each, and no row is made for it", async () => {
      const db = await open();
      state().openOutput("o1", "w1", "Plan");
      state().openOutput("o2", "w1", "Tests");
      expect(names()).toEqual(["A", "Plan", "Tests", "B"]);
      expect(state().workspaces[1]).toMatchObject({ kind: "output", output: { nodeId: "o1", canvasId: "w1" } });
      state().openOutput("o1", "w1", "Plan");
      expect(names()).toEqual(["A", "Plan", "Tests", "B"]);
      expect(state().activeId).toBe(state().workspaces[1].id);
      expect(db.workspaces.map((w) => w.name)).toEqual(["A", "B"]);
    });

    it("is no canvas: the last one stays the one it was opened from, and the next start opens on it", async () => {
      const db = await open();
      state().select("w2");
      state().openOutput("o1", "w2", "Plan");
      await settled();
      expect(isCanvas(state().workspaces.find((w) => w.kind === "output"))).toBe(false);
      expect(state().lastCanvasId).toBe("w2");
      expect(db.settings.get("ui.activeWorkspaceId.p1")).toBe("w2");
      await state().load("p1");
      expect(names()).toEqual(["A", "B"]);
      expect(state().activeId).toBe("w2");
    });

    it("goes back to its canvas when it closes, deleting nothing, and leaves the tab on screen when another is", async () => {
      const db = await open();
      state().openOutput("o1", "w1", "Plan");
      const tab = state().activeId!;
      await state().move(tab, 2);
      expect(names()).toEqual(["A", "B", "Plan"]);
      await state().remove(tab);
      expect(state().activeId).toBe("w1");
      expect(db.workspaces).toHaveLength(2);
      state().openOutput("o1", "w1", "Plan");
      state().select("w2");
      await state().remove(tab);
      expect(state().activeId).toBe("w2");
    });

    it("goes with its canvas, and never counts as the last one", async () => {
      await open();
      state().openOutput("o1", "w1", "Plan");
      await state().remove("w1");
      expect(names()).toEqual(["B"]);
      expect(state().activeId).toBe("w2");
      state().openOutput("o2", "w2", "Tests");
      expect(canRemove(state().workspaces, state().workspaces[0])).toBe(false);
    });

    it("takes its output's title, not a name typed for it, and its title keeps no name from a canvas", async () => {
      const db = await open();
      state().openOutput("o1", "w1", "Plan");
      const tab = state().activeId!;
      await state().rename(tab, "Mine");
      state().titleOutput("o1", "Plan v2");
      expect(names()).toEqual(["A", "Plan v2", "B"]);
      await state().rename("w2", "Plan v2");
      expect(db.workspaces.map((w) => w.name)).toEqual(["A", "Plan v2"]);
    });

    it("is left out of the saved order", async () => {
      const db = await open();
      state().openOutput("o1", "w1", "Plan");
      await state().move("w2", 0);
      expect(names()).toEqual(["B", "A", "Plan"]);
      expect(db.settings.get("ui.workspaceOrder.p1")).toEqual(["w2", "w1"]);
    });
  });

  it("keeps the kind of a listed settings row, and reads an unknown kind as a canvas", async () => {
    const db = fakeBackend(["A"]);
    db.workspaces.push(
      { id: "s1", projectId: "p1", name: "Settings", position: 1, pantheon: null, kind: "settings", folder: null },
      { id: "f1", projectId: "p1", name: "Future", position: 2, pantheon: null, kind: "whiteboard" as never, folder: null },
    );
    await state().load("p1");
    expect(state().workspaces.map((w) => [w.name, w.kind])).toEqual([
      ["A", "canvas"],
      ["Settings", "settings"],
      ["Future", "canvas"],
    ]);
  });

  it("reports a backend failure", async () => {
    mockIPC(() => {
      throw { kind: "db", message: "disk I/O error" };
    });
    await state().load("p1");
    expect(state().status).toBe("error");
    expect(state().error).toContain("disk I/O error");
  });
});

describe("rebaseWorkspaceFolders", () => {
  const workspace = (id: string, folder: string | null): Workspace => ({ id, projectId: "p1", name: id, position: 0, pantheon: null, kind: "canvas", folder });
  const open = (projectId: string | null, folders: (string | null)[]) =>
    workspacesStore.setState({ projectId, workspaces: folders.map((folder, i) => workspace(`w${i}`, folder)) });
  const folders = () => workspacesStore.getState().workspaces.map((w) => w.folder);
  afterEach(() => workspacesStore.setState({ projectId: null, workspaces: [] }));

  it("moves the own folder of the open project's workspaces that lay inside the old folder, and no other", () => {
    open("p1", ["C:\\code\\api", "c:/code/API/web", "E:\\docs", "C:\\code\\apis", null]);
    rebaseWorkspaceFolders("p1", "C:\\code\\api", "D:\\api");
    expect(folders()).toEqual(["D:\\api", "D:\\api\\web", "E:\\docs", "C:\\code\\apis", null]);
  });

  it("leaves the workspaces in memory alone when they are another project's", () => {
    open("p2", ["C:\\code\\api\\web"]);
    rebaseWorkspaceFolders("p1", "C:\\code\\api", "D:\\api");
    expect(folders()).toEqual(["C:\\code\\api\\web"]);
  });

  it("does not touch the store when nothing moves", () => {
    open("p1", [null, "E:\\docs"]);
    const before = workspacesStore.getState().workspaces;
    rebaseWorkspaceFolders("p1", "C:\\code\\api", "D:\\api");
    expect(workspacesStore.getState().workspaces).toBe(before);
  });
});

describe("a closed canvas", () => {
  it("leaves the tabs for its neighbour, and comes back in its place by an Undo, last otherwise", async () => {
    fakeBackend(["A", "B", "C"]);
    await state().load("p1");
    state().select("w2");
    await expect(state().close("w2")).resolves.toBe(true);
    expect(names()).toEqual(["A", "C"]);
    expect(state().activeId).toBe("w3");
    expect(state().closed.map((c) => c.name)).toEqual(["B"]);
    await state().reopen("w2", 1);
    expect(names()).toEqual(["A", "B", "C"]);
    expect(state().activeId).toBe("w2");
    expect(state().closed).toEqual([]);
    await state().close("w1");
    await state().reopen("w1");
    expect(names()).toEqual(["B", "C", "A"]);
    // The order holds at the next start.
    await state().load("p1");
    expect(names()).toEqual(["B", "C", "A"]);
  });

  it("is still closed at the next start, and the last open one is never closed", async () => {
    fakeBackend(["A", "B"]);
    await state().load("p1");
    await state().close("w1");
    await state().load("p1");
    expect(names()).toEqual(["B"]);
    expect(state().closed.map((c) => c.id)).toEqual(["w1"]);
    await expect(state().close("w2")).resolves.toBe(false);
    expect(names()).toEqual(["B"]);
  });

  it("keeps its name from new canvases, and gives way to an open one that took it", async () => {
    fakeBackend(["Workspace 1", "Workspace 2"]);
    await state().load("p1");
    await state().close("w1");
    await state().create();
    expect(names()).toEqual(["Workspace 2", "Workspace 3"]);
    await state().rename("w2", "workspace 1");
    await state().reopen("w1");
    expect(names()).toEqual(["workspace 1", "Workspace 3", "Workspace 1 (2)"]);
  });

  it("opens again at the start of a project with no open canvas, rather than an empty one", async () => {
    const db = fakeBackend(["A"]);
    db.closed = db.workspaces.splice(0);
    await state().load("p1");
    expect(names()).toEqual(["A"]);
    expect(state().closed).toEqual([]);
  });

  it("may be deleted for good", async () => {
    const db = fakeBackend(["A", "B"]);
    await state().load("p1");
    await state().close("w1");
    await state().removeClosed("w1");
    expect(state().closed).toEqual([]);
    expect(db.closed).toEqual([]);
    expect(names()).toEqual(["B"]);
  });
});
