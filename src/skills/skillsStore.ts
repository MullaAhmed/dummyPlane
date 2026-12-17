import { create } from "zustand";
import { listProjectSkills } from "./ipc";
import type { SkillList } from "./types";

/*
 * The project's skills as Settings › Skills shows them, read again after each change it makes and whenever the section
 * opens: the folders are files another tool may change at any time, so nothing here is trusted for long.
 */

export type SkillsEntry =
  | { status: "loading"; list?: SkillList }
  | { status: "ready"; list: SkillList }
  | { status: "error"; error: unknown; list?: SkillList };

interface SkillsState {
  byProject: Record<string, SkillsEntry>;
  /** Reads the project's skills again; the last list stays on screen meanwhile. */
  load: (projectId: string) => Promise<void>;
}

/** The read still running per project: a later one wins, an earlier answer is dropped. */
const reads = new Map<string, number>();

export const useSkills = create<SkillsState>()((set, get) => ({
  byProject: {},
  load: async (projectId) => {
    const ticket = (reads.get(projectId) ?? 0) + 1;
    reads.set(projectId, ticket);
    const previous = get().byProject[projectId]?.list;
    set((s) => ({ byProject: { ...s.byProject, [projectId]: { status: "loading", list: previous } } }));
    try {
      const list = await listProjectSkills(projectId);
      if (reads.get(projectId) !== ticket) return;
      set((s) => ({ byProject: { ...s.byProject, [projectId]: { status: "ready", list } } }));
    } catch (error) {
      if (reads.get(projectId) !== ticket) return;
      set((s) => ({ byProject: { ...s.byProject, [projectId]: { status: "error", error, list: previous } } }));
    }
  },
}));

/** Reads the project's skills again, from anywhere: after a skill was written outside the section. */
export const reloadSkills = (projectId: string) => useSkills.getState().load(projectId);
