import { open, save } from "@tauri-apps/plugin-dialog";
import { create } from "zustand";
import { bringIn, listLibrary, lookAtImport, shareItem, unshareItem, writeExport } from "./ipc";
import type { Brought, Chosen, ExportPreview, ImportLook, ItemRef, LibraryItem, Own, ShareOutcome } from "./types";

/*
 * The project's Library as its screen shows it. Its items are files that git, an editor or an agent may change at any
 * time: it is read again each time the screen opens and after each change made here.
 */

export type LibraryEntry =
  | { status: "loading"; items?: LibraryItem[] }
  | { status: "ready"; items: LibraryItem[] }
  | { status: "error"; error: unknown; items?: LibraryItem[] };

interface LibraryState {
  byProject: Record<string, LibraryEntry>;
  /**
   * Reads the project's Library again; the last list stays meanwhile. `configDir`: the account whose plugins count,
   * kept for the reads a change makes; left out, the one given last.
   */
  load: (projectId: string, configDir?: string | null) => Promise<void>;
  /**
   * Shares one of the user's own. `seen`: the item it replaces, as the user saw it; null for a new one. A `conflict`
   * writes nothing: show the item it answers, and ask again with that one.
   */
  share: (projectId: string, own: Own, seen: LibraryItem | null) => Promise<ShareOutcome>;
  /** Takes a shared preset, fleet type or plugin out (its file is deleted); false: it changed since it was read. */
  unshare: (projectId: string, item: ItemRef & { fileDigest: string | null }) => Promise<boolean>;
  /** Asks where, then writes the export; null: the user closed the dialog. Nothing is written when `notes.refused` says why. */
  exportTo: (projectId: string, chosen: Chosen, name: string) => Promise<ExportPreview | null>;
  /** Asks which export, then says what it holds; null: the user closed the dialog. Nothing is written. */
  pickImport: (projectId: string) => Promise<(ImportLook & { path: string }) | null>;
  /** Brings in the chosen items of an export as `pickImport` showed it. Nothing there is replaced, and they wait for approval. */
  importFrom: (projectId: string, shown: ImportLook & { path: string }, chosen: readonly ItemRef[]) => Promise<Brought>;
}

/** The read still running per project: a later one wins, an earlier answer is dropped. */
const reads = new Map<string, number>();
/** The account each project's Library was last read for. */
const accounts = new Map<string, string>();

export const useLibrary = create<LibraryState>()((set, get) => ({
  byProject: {},
  load: async (projectId, configDir) => {
    if (configDir !== undefined) {
      if (configDir === null) accounts.delete(projectId);
      else accounts.set(projectId, configDir);
    }
    const ticket = (reads.get(projectId) ?? 0) + 1;
    reads.set(projectId, ticket);
    const previous = get().byProject[projectId]?.items;
    const put = (entry: LibraryEntry) => set((s) => ({ byProject: { ...s.byProject, [projectId]: entry } }));
    put({ status: "loading", items: previous });
    try {
      const items = await listLibrary(projectId, accounts.get(projectId));
      if (reads.get(projectId) === ticket) put({ status: "ready", items });
    } catch (error) {
      if (reads.get(projectId) === ticket) put({ status: "error", error, items: previous });
    }
  },
  share: async (projectId, own, seen) => {
    const outcome = await shareItem(projectId, own, seen?.fileDigest ?? null);
    if (outcome.status !== "refused") await get().load(projectId);
    return outcome;
  },
  unshare: async (projectId, item) => {
    if (item.fileDigest === null) return false;
    const gone = await unshareItem(projectId, item, item.fileDigest);
    await get().load(projectId);
    return gone;
  },
  exportTo: async (projectId, chosen, name) => {
    const path = await save({ defaultPath: `${name}.json`, filters: [{ name: "dummyPlane Library", extensions: ["json"] }] });
    return path === null ? null : writeExport(projectId, chosen, path);
  },
  pickImport: async (projectId) => {
    const path = await open({ multiple: false, directory: false, filters: [{ name: "dummyPlane Library", extensions: ["json"] }] });
    return path === null ? null : { ...(await lookAtImport(projectId, path)), path };
  },
  importFrom: async (projectId, { path, digest }, chosen) => {
    const brought = await bringIn(projectId, path, digest, chosen);
    await get().load(projectId);
    return brought;
  },
}));
