import { createStore, useStore } from "zustand";
import {
  closeWorkspace,
  createWorkspace,
  deleteWorkspace,
  getSetting,
  keepSettingAside,
  listClosedWorkspaces,
  listWorkspaces,
  renameWorkspace,
  reopenWorkspace,
  setSetting,
  setWorkspaceFolder,
  setWorkspacePantheon,
  type Workspace as SavedWorkspace,
  type WorkspaceKind,
} from "@/ipc/db";
import { nextPantheon } from "@/agents/names";
import { messages } from "@/i18n";
import { rebasePath } from "@/lib/paths";
import { readClosedCanvas, type ClosedCanvas } from "./closedCanvases";
import { storeMessages } from "./messages";

export type { WorkspaceKind };

/**
 * A tab of the project: a saved workspace, or one of the session's alone, which has no row and is gone with the project's
 * close: an output shown large (`openOutput`), itself a node of its canvas and saved there, and the Library's page
 * (`openLibrary`) and the Usage page (`openUsage`), which hold nothing of their own.
 */
export interface Workspace extends Omit<SavedWorkspace, "kind"> {
  kind: WorkspaceKind | "output" | "library" | "usage";
  /** The output a tab of kind "output" shows, and the canvas it stands on. */
  output?: { nodeId: string; canvasId: string };
}

/** Plan 2 kept a single active workspace; it seeds the first project opened. */
const LEGACY_ACTIVE_KEY = "ui.activeWorkspaceId";
const orderKey = (projectId: string) => `ui.workspaceOrder.${projectId}`;
const activeKey = (projectId: string) => `ui.activeWorkspaceId.${projectId}`;

/** A project the window does not show, as it was last read: its tabs and its closed canvases. */
export interface HeldProject {
  workspaces: readonly Workspace[];
  closed: readonly ClosedCanvas[];
  /** The canvas last on screen in it. */
  lastCanvasId: string | null;
}

export interface WorkspacesState {
  /** The project on screen: `workspaces`, `activeId`, `closed` and `lastCanvasId` are its own. */
  projectId: string | null;
  workspaces: Workspace[];
  activeId: string | null;
  /** The project's closed canvases, the last closed first: whole in the database, and in no other list or figure. */
  closed: ClosedCanvas[];
  /**
   * The other projects read this run, by id: one left for another, or read without being shown (`hold`). Their agents go on
   * running, and what acts on one reads its canvas here (`./places`), never the project on screen. The one on screen is never here once it is ready.
   */
  held: Readonly<Record<string, HeldProject>>;
  /** The last canvas workspace on screen: where the code workspace inserts its files. */
  lastCanvasId: string | null;
  status: "loading" | "ready" | "error";
  error?: string;
  /** Loads the workspaces of a project, creating one if it has none. */
  load: (projectId: string) => Promise<void>;
  /** Reads a project without showing it, once; the one on screen is there already. Throws when it could not be read. */
  hold: (projectId: string) => Promise<void>;
  /** Forgets a deleted project's canvases. */
  letGo: (projectId: string) => void;
  create: () => Promise<void>;
  /** Selects the project's code workspace, creating it the first time; resolves with its id. */
  openCode: () => Promise<string | null>;
  /** Selects the project's notes tab, creating it the first time; resolves with its id. */
  openNotes: () => Promise<string | null>;
  /** Selects the project's settings tab, creating it the first time; resolves with its id. */
  openSettings: () => Promise<string | null>;
  /** Selects the project's Library tab, opening it the first time; resolves with its id, null with no project. */
  openLibrary: () => string | null;
  /** The same for the project's Usage tab. */
  openUsage: () => string | null;
  /** Selects the tab that shows output `nodeId` of canvas `canvasId` large, opening it beside that canvas's the first time. */
  openOutput: (nodeId: string, canvasId: string, title: string) => void;
  /** An output's title changed: its tab takes it. */
  titleOutput: (nodeId: string, title: string) => void;
  rename: (id: string, name: string) => Promise<void>;
  /** Deletes a workspace (never the last one) and selects its neighbor if it was active. */
  remove: (id: string) => Promise<void>;
  /** Closes a canvas (never the last open one): it leaves the tabs, its rows stay. False when it is not one to close. */
  close: (id: string) => Promise<boolean>;
  /**
   * Opens a closed canvas again and selects it, at `at` among the tabs (an Undo's), else last. Its name gets a " (2)" when
   * an open tab took it meanwhile. One of a project not on screen opens there, last, and nothing on screen changes. Null
   * when it is no closed canvas of a project read this run.
   */
  reopen: (id: string, at?: number) => Promise<Workspace | null>;
  /** Deletes a closed canvas for good. */
  removeClosed: (id: string) => Promise<void>;
  select: (id: string) => void;
  /** Puts a tab at `index` (clamped); the order is saved in the settings, per project. */
  move: (id: string, index: number) => Promise<void>;
  setPantheon: (id: string, pantheon: string) => Promise<void>;
  /**
   * Sets the folder the workspace's next terminals start in (null: the project's own). The store
   * changes at once, so the next launch sees it; a refused save puts the old folder back and throws.
   */
  setFolder: (id: string, folder: string | null) => Promise<void>;
  /**
   * The pantheon of the agents outside any group, chosen and saved on first
   * use; it avoids `taken`, the pantheons of the workspace's groups. One of a workspace not read this run is not saved:
   * it may have its own already.
   */
  ensurePantheon: (id: string, taken?: readonly string[]) => Promise<string>;
}

/** The project's single tabs, one of each at most; every other kind is a canvas. */
type SingleKind = Exclude<WorkspaceKind, "canvas">;

/** The session's own pages, one tab of each at most, by the name of the tab. */
const PAGE_NAMES = { library: "Library", usage: "Usage" } as const;
/** The names the project's single tabs are created with; its keys are the single kinds, read here and by `isCanvas` alike. */
/** The notes tab is the Memory tab (`@/memory/MemoryWorkspace`): its kind stays `notes`, as saved, and its name is the tab's. */
const SINGLE_NAMES: Record<SingleKind, string> = { code: "Code", notes: "Memory", settings: "Settings" };
/** What the notes tab was created as before it held the whole memory: a tab still under that name reads under the new one. */
const FORMER_NOTES_NAME = "Notes";

const SINGLE_KINDS: readonly string[] = Object.keys(SINGLE_NAMES);
const isSingleKind = (kind: string | undefined): kind is SingleKind => kind !== undefined && SINGLE_KINDS.includes(kind);

/** Older rows (and an unknown kind) read as a canvas; one without a folder, as the project's own. */
const withKind = (w: SavedWorkspace): Workspace => ({
  ...w,
  kind: isSingleKind(w.kind) ? w.kind : "canvas",
  name: w.kind === "notes" && w.name === FORMER_NOTES_NAME ? SINGLE_NAMES.notes : w.name,
  folder: w.folder ?? null,
});

export const isCode = (w: Workspace | undefined) => w?.kind === "code";
export const isNotes = (w: Workspace | undefined) => w?.kind === "notes";
export const isSettings = (w: Workspace | undefined) => w?.kind === "settings";
export const isOutput = (w: Workspace | undefined): w is Workspace & { kind: "output"; output: { nodeId: string; canvasId: string } } => w?.kind === "output";
export const isLibrary = (w: Workspace | undefined) => w?.kind === "library";
export const isUsage = (w: Workspace | undefined) => w?.kind === "usage";
/** A tab with no row in the database: nothing of it is saved, renamed nor deleted there. */
export const isSessionTab = (w: Workspace | undefined) => isOutput(w) || isLibrary(w) || isUsage(w);
/** A free whiteboard: what holds terminals, Fleets and drawings, unlike the project's code, notes and settings tabs and an output's. An unknown kind reads as a canvas, as the backend reads it. */
export const isCanvas = (w: Workspace | undefined): w is Workspace & { kind: "canvas" } => w !== undefined && !isSingleKind(w.kind) && !isSessionTab(w);

const outputTabId = (nodeId: string) => `output:${nodeId}`;

/** The last canvas workspace is never deleted; the code, notes, settings and outputs' tabs always may be. */
export function canRemove(workspaces: readonly Workspace[], workspace: Workspace): boolean {
  return !isCanvas(workspace) || workspaces.filter(isCanvas).length > 1;
}

/**
 * How much of a saved order `inSavedOrder` leaves out: nothing, some entries (one that is no id), or all of it (not a
 * list). An id of a tab since deleted is no loss. What is left out is lost at the next save, unless its text is kept.
 */
export function orderLeftOut(raw: unknown): "none" | "some" | "all" {
  if (raw === null || raw === undefined) return "none";
  if (!Array.isArray(raw)) return "all";
  const ids = raw.filter((id) => typeof id === "string").length;
  return ids === raw.length ? "none" : ids === 0 ? "all" : "some";
}

/**
 * The order saved for the project's tabs, its text kept aside first when it reads only in part. Nothing (the tabs as
 * they are) when it could not be read, or kept: a failed keep stops the read, as a failed read does.
 */
async function readOrder(projectId: string): Promise<unknown> {
  try {
    const saved = await getSetting<unknown>(orderKey(projectId));
    const leftOut = orderLeftOut(saved);
    if (leftOut !== "none") await keepSettingAside(orderKey(projectId), leftOut === "some");
    return saved;
  } catch {
    return null;
  }
}

/** The workspaces in the order saved for the project; unknown ids are dropped, new ones go last. */
export function inSavedOrder(workspaces: Workspace[], saved: unknown): Workspace[] {
  if (!Array.isArray(saved)) return workspaces;
  const rank = (w: Workspace) => {
    const i = saved.indexOf(w.id);
    return i === -1 ? Number.MAX_SAFE_INTEGER : i;
  };
  return [...workspaces].sort((a, b) => rank(a) - rank(b));
}

/** "Canvas N" with the smallest N not already taken. */
export function nextDefaultName(workspaces: readonly { name: string }[]): string {
  const taken = new Set(workspaces.map((w) => w.name));
  let n = 1;
  while (taken.has(`Canvas ${n}`)) n++;
  return `Canvas ${n}`;
}

/** The project's closed canvases; none, said in the console, when they could not be read: the open ones show all the same. */
const readClosed = (projectId: string): Promise<ClosedCanvas[]> =>
  listClosedWorkspaces(projectId).then(
    (rows) => (rows ?? []).map(readClosedCanvas),
    (error: unknown) => {
      console.warn("closed canvases not read", error);
      return [];
    },
  );

/** `name`, or the first of "name (2)", "name (3)"… that no open tab has. */
function freeName(name: string, workspaces: readonly Workspace[]): string {
  const taken = new Set(workspaces.filter((w) => !isSessionTab(w)).map((w) => w.name.toLowerCase()));
  let free = name;
  for (let n = 2; taken.has(free.toLowerCase()); n++) free = `${name} (${n})`;
  return free;
}

/** Workspace `id` among those of the project on screen and of every project held. */
export function findWorkspace(state: Pick<WorkspacesState, "workspaces" | "held">, id: string | null | undefined): Workspace | undefined {
  if (!id) return undefined;
  const shown = state.workspaces.find((w) => w.id === id);
  if (shown) return shown;
  for (const project of Object.values(state.held)) {
    const found = project.workspaces.find((w) => w.id === id);
    if (found) return found;
  }
  return undefined;
}

/** `state`'s lists with workspace `id` changed by `change`, whichever project it is of. */
function withChanged(state: WorkspacesState, id: string, change: (workspace: Workspace) => Workspace): Partial<WorkspacesState> {
  const put = (list: readonly Workspace[]) => list.map((w) => (w.id === id ? change(w) : w));
  if (state.workspaces.some((w) => w.id === id)) return { workspaces: put(state.workspaces) };
  const of = Object.entries(state.held).find(([, project]) => project.workspaces.some((w) => w.id === id));
  return of ? { held: { ...state.held, [of[0]]: { ...of[1], workspaces: put(of[1].workspaces) } } } : {};
}

const without = <T>(record: Readonly<Record<string, T>>, key: string): Record<string, T> => Object.fromEntries(Object.entries(record).filter(([k]) => k !== key));

export function createWorkspacesStore() {
  const store = createStore<WorkspacesState>()((set, get) => {
    /** The projects being read by `hold`, so that two askers read one once. */
    const holding = new Map<string, Promise<void>>();

    const rememberActive = (id: string) => {
      const { projectId, workspaces } = get();
      if (!projectId) return;
      // An output's tab is not there at the next start: its canvas is.
      const active = workspaces.find((w) => w.id === id);
      if (isLibrary(active) || isUsage(active)) return;
      setSetting(activeKey(projectId), isOutput(active) ? active.output.canvasId : id).catch((error: unknown) => console.warn("active workspace not saved", error));
    };

    /** The order is a convenience: a refused save keeps it for the session. */
    const saveOrder = async (projectId: string) => {
      const ids = get().workspaces.filter((w) => !isSessionTab(w)).map((w) => w.id);
      await setSetting(orderKey(projectId), ids).catch((error: unknown) => console.warn("workspace order not saved", error));
    };

    /** Takes a tab out of the row, with the tabs of a canvas's outputs; the one on screen gives way to its neighbour. */
    const leave = (closing: Workspace, more: Partial<WorkspacesState> = {}) => {
      const { id } = closing;
      // Read again: a tab selected while the backend answered stays selected.
      const { workspaces, activeId } = get();
      const index = Math.max(0, workspaces.findIndex((w) => w.id === id));
      // A canvas takes the tabs of its outputs with it.
      const remaining = workspaces.filter((w) => w.id !== id && w.output?.canvasId !== id);
      const stays = remaining.some((w) => w.id === activeId);
      // Closing an output goes back to the canvas it stands on, not to whichever tab is next.
      const back = isOutput(closing) ? remaining.find((w) => w.id === closing.output.canvasId) : undefined;
      const nextActive = stays ? activeId : (back ?? remaining[Math.min(index, remaining.length - 1)]).id;
      set((s) => ({ lastCanvasId: s.lastCanvasId === id ? null : s.lastCanvasId }));
      set({ workspaces: remaining, activeId: nextActive, ...more });
      if (nextActive && nextActive !== activeId) rememberActive(nextActive);
    };

    /** The project's code, notes or settings tab: one per project, the backend hands back the existing one too. */
    const openSingle = async (kind: SingleKind): Promise<string | null> => {
      const projectId = get().projectId;
      if (!projectId) return null;
      let single = get().workspaces.find((w) => w.kind === kind);
      if (!single) {
        single = withKind(await createWorkspace(projectId, SINGLE_NAMES[kind], kind));
        const created = single;
        set((s) => ({ workspaces: s.workspaces.some((w) => w.id === created.id) ? s.workspaces : [...s.workspaces, created] }));
      }
      get().select(single.id);
      return single.id;
    };

    /** One of the session's own pages: its tab, opened the first time. Its id is its kind. */
    const openPage = (kind: keyof typeof PAGE_NAMES): string | null => {
      const { workspaces, projectId } = get();
      if (!projectId) return null;
      if (!workspaces.some((w) => w.kind === kind)) {
        const tab: Workspace = { id: kind, projectId, name: PAGE_NAMES[kind], position: 0, pantheon: null, kind, folder: null };
        set({ workspaces: [...workspaces, tab] });
      }
      get().select(kind);
      return kind;
    };

    /** `reopen`, for a closed canvas of project `projectId`, held. */
    const reopenHeld = async (projectId: string, id: string): Promise<Workspace | null> => {
      const back = withKind(await reopenWorkspace(id));
      const project = get().held[projectId];
      // Opened meanwhile: its own reading of the database has the canvas.
      if (!project) return back;
      const name = freeName(back.name, project.workspaces);
      if (name !== back.name) await renameWorkspace(id, name);
      const workspace = { ...back, name };
      set((s) => {
        const now = s.held[projectId];
        return now ? { held: { ...s.held, [projectId]: { ...now, workspaces: [...now.workspaces.filter((w) => w.id !== id), workspace], closed: now.closed.filter((c) => c.id !== id) } } } : {};
      });
      return workspace;
    };

    return {
      projectId: null,
      workspaces: [],
      activeId: null,
      closed: [],
      held: {},
      lastCanvasId: null,
      status: "loading",

      load: async (projectId) => {
        const left = get();
        // The project left stays readable, without its outputs' tabs, the Library's and Usage's, which are the session's: its agents go on running.
        const held =
          left.projectId && left.projectId !== projectId && left.status === "ready"
            ? { ...left.held, [left.projectId]: { workspaces: left.workspaces.filter((w) => !isSessionTab(w)), closed: left.closed, lastCanvasId: left.lastCanvasId } }
            : left.held;
        set({ held, projectId, workspaces: [], activeId: null, closed: [], lastCanvasId: null, status: "loading", error: undefined });
        try {
          const [listed, order, chosen, shut] = await Promise.all([listWorkspaces(projectId), readOrder(projectId), getSetting<string>(activeKey(projectId)), readClosed(projectId)]);
          let closed = shut;
          let workspaces = listed.map(withKind);
          if (!workspaces.some(isCanvas)) {
            // With none open, the last closed one is what the person had: never an empty one in its place.
            const last = closed[0];
            workspaces = [withKind(last ? await reopenWorkspace(last.id) : await createWorkspace(projectId, nextDefaultName(workspaces))), ...workspaces];
            closed = closed.slice(1);
          }
          workspaces = inSavedOrder(workspaces, order);
          const saved = chosen ?? (await getSetting<string>(LEGACY_ACTIVE_KEY));
          const activeId = workspaces.some((w) => w.id === saved) ? saved! : workspaces[0].id;
          if (get().projectId === projectId) set({ workspaces, activeId, closed, status: "ready", held: without(get().held, projectId) });
        } catch (error) {
          if (get().projectId === projectId) set({ status: "error", error: String(error) });
        }
      },

      hold: (projectId) => {
        const { held, projectId: shown, status } = get();
        if (held[projectId] || (shown === projectId && status === "ready")) return Promise.resolve();
        const under = holding.get(projectId);
        if (under) return under;
        const reading = (async () => {
          const [listed, order, chosen, closed] = await Promise.all([listWorkspaces(projectId), readOrder(projectId), getSetting<string>(activeKey(projectId)), readClosed(projectId)]);
          // Shown meanwhile: the list on screen is the one that is kept up.
          const now = get();
          if (now.held[projectId] || (now.projectId === projectId && now.status === "ready")) return;
          set({ held: { ...now.held, [projectId]: { workspaces: inSavedOrder(listed.map(withKind), order), closed, lastCanvasId: chosen } } });
        })().finally(() => holding.delete(projectId));
        holding.set(projectId, reading);
        return reading;
      },

      letGo: (projectId) => {
        if (get().held[projectId]) set({ held: without(get().held, projectId) });
      },

      create: async () => {
        const projectId = get().projectId;
        if (!projectId) return;
        const workspace = withKind(await createWorkspace(projectId, nextDefaultName([...get().workspaces, ...get().closed])));
        set((s) => ({ workspaces: [...s.workspaces, workspace], activeId: workspace.id }));
        rememberActive(workspace.id);
      },

      openCode: () => openSingle("code"),
      openNotes: () => openSingle("notes"),
      openSettings: () => openSingle("settings"),

      openLibrary: () => openPage("library"),
      openUsage: () => openPage("usage"),

      openOutput: (nodeId, canvasId, title) => {
        const { workspaces, projectId } = get();
        const id = outputTabId(nodeId);
        if (!projectId) return;
        if (!workspaces.some((w) => w.id === id)) {
          const tab: Workspace = { id, projectId, name: title, position: 0, pantheon: null, kind: "output", folder: null, output: { nodeId, canvasId } };
          // After its canvas, and after the outputs already open from it.
          const at = workspaces.reduce((last, w, index) => (w.id === canvasId || w.output?.canvasId === canvasId ? index : last), workspaces.length - 1);
          set({ workspaces: [...workspaces.slice(0, at + 1), tab, ...workspaces.slice(at + 1)] });
        }
        get().select(id);
      },

      titleOutput: (nodeId, title) => {
        const id = outputTabId(nodeId);
        if (!get().workspaces.some((w) => w.id === id && w.name !== title)) return;
        set((s) => ({ workspaces: s.workspaces.map((w) => (w.id === id ? { ...w, name: title } : w)) }));
      },

      rename: async (id, name) => {
        const trimmed = name.trim();
        // An output's tab reads its title, which is its agent's to change; the Library's and Usage's are the page's.
        const renamed = findWorkspace(get(), id);
        if (!trimmed || isSessionTab(renamed)) return;
        // Two tabs of one project with the same name cannot be told apart. An output's is no name the project keeps.
        const beside = (renamed && get().held[renamed.projectId]?.workspaces) ?? get().workspaces;
        const clash = beside.some((w) => w.id !== id && !isSessionTab(w) && w.name.toLowerCase() === trimmed.toLowerCase());
        if (clash) throw new Error(messages(storeMessages).duplicateName(trimmed));
        await renameWorkspace(id, trimmed);
        set((s) => withChanged(s, id, (w) => ({ ...w, name: trimmed })));
      },

      remove: async (id) => {
        const before = get().workspaces;
        const at = before.findIndex((w) => w.id === id);
        if (at === -1 || !canRemove(before, before[at])) return;
        const closing = before[at];
        if (!isSessionTab(closing)) await deleteWorkspace(id);
        leave(closing);
      },

      close: async (id) => {
        const { workspaces, projectId } = get();
        const closing = workspaces.find((w) => w.id === id);
        if (!projectId || !closing || !isCanvas(closing) || !canRemove(workspaces, closing)) return false;
        await closeWorkspace(id);
        const closed = await readClosed(projectId);
        // Another project was opened meanwhile: its tabs are not this one's to change.
        if (get().projectId !== projectId) return true;
        // Closed all the same when the list did not read: the way back must not wait for the next start.
        leave(closing, { closed: closed.some((c) => c.id === id) ? closed : [readClosedCanvas({ id, name: closing.name, closedAt: Date.now(), nodes: [] }), ...get().closed] });
        return true;
      },

      reopen: async (id, at) => {
        const { projectId, closed, held } = get();
        const elsewhere = Object.keys(held).find((other) => held[other].closed.some((c) => c.id === id));
        if (elsewhere) return reopenHeld(elsewhere, id);
        if (!projectId || !closed.some((c) => c.id === id)) return null;
        let workspace = withKind(await reopenWorkspace(id));
        if (get().projectId !== projectId) return null;
        const name = freeName(workspace.name, get().workspaces);
        if (name !== workspace.name) {
          await renameWorkspace(id, name);
          workspace = { ...workspace, name };
        }
        const now = get().workspaces.filter((w) => w.id !== id);
        const index = Math.max(0, Math.min(at ?? now.length, now.length));
        set({ workspaces: [...now.slice(0, index), workspace, ...now.slice(index)], activeId: id, closed: get().closed.filter((c) => c.id !== id) });
        rememberActive(id);
        await saveOrder(projectId);
        return workspace;
      },

      removeClosed: async (id) => {
        if (!get().closed.some((c) => c.id === id)) return;
        await deleteWorkspace(id);
        set((s) => ({ closed: s.closed.filter((c) => c.id !== id) }));
      },

      select: (id) => {
        if (id === get().activeId || !get().workspaces.some((w) => w.id === id)) return;
        set({ activeId: id });
        rememberActive(id);
      },

      move: async (id, index) => {
        const { workspaces, projectId } = get();
        const from = workspaces.findIndex((w) => w.id === id);
        if (from === -1 || !projectId) return;
        const next = workspaces.filter((w) => w.id !== id);
        next.splice(Math.max(0, Math.min(index, next.length)), 0, workspaces[from]);
        set({ workspaces: next });
        await saveOrder(projectId);
      },

      setPantheon: async (id, pantheon) => {
        await setWorkspacePantheon(id, pantheon);
        set((s) => withChanged(s, id, (w) => ({ ...w, pantheon })));
      },

      setFolder: async (id, folder) => {
        const next = folder?.trim() || null;
        const before = findWorkspace(get(), id)?.folder ?? null;
        const put = (value: string | null) => set((s) => withChanged(s, id, (w) => ({ ...w, folder: value })));
        put(next);
        try {
          await setWorkspaceFolder(id, next);
        } catch (error) {
          put(before);
          throw error;
        }
      },

      ensurePantheon: async (id, taken = []) => {
        const workspace = findWorkspace(get(), id);
        if (workspace?.pantheon) return workspace.pantheon;
        const pantheon = nextPantheon(taken);
        if (!workspace) return pantheon;
        await get().setPantheon(id, pantheon);
        return pantheon;
      },
    };
  });
  store.subscribe((s) => {
    const active = s.workspaces.find((w) => w.id === s.activeId);
    if (isCanvas(active) && s.lastCanvasId !== active.id) store.setState({ lastCanvasId: active.id });
  });
  return store;
}

export const workspacesStore = createWorkspacesStore();

/** After "Change folder": a workspace of the project whose own folder lay inside the old one follows it, as Rust moved the saved ones. */
export function rebaseWorkspaceFolders(projectId: string, from: string, to: string) {
  const { projectId: open, workspaces, held } = workspacesStore.getState();
  const rebased = (list: readonly Workspace[]) =>
    list.map((w) => {
      const folder = w.folder && rebasePath(w.folder, from, to);
      return folder ? { ...w, folder } : w;
    });
  const changed = (next: readonly Workspace[], before: readonly Workspace[]) => next.some((w, i) => w !== before[i]);
  if (open === projectId) {
    const moved = rebased(workspaces);
    if (changed(moved, workspaces)) workspacesStore.setState({ workspaces: moved });
  }
  const other = held[projectId];
  if (!other) return;
  const moved = rebased(other.workspaces);
  if (changed(moved, other.workspaces)) workspacesStore.setState({ held: { ...held, [projectId]: { ...other, workspaces: moved } } });
}

export function useWorkspaces<T>(selector: (state: WorkspacesState) => T): T {
  return useStore(workspacesStore, selector);
}
