import { createStore, useStore } from "zustand";
import { readSavedPresets, savePresets } from "./ipc";
import {
  EMPTY_PROJECT_PRESETS,
  isReservedServerName,
  readAgentPreset,
  type AgentPreset,
  type AgentPresetInput,
  type AgentPresetPatch,
  type ProjectPresets,
} from "./types";

/** Why a change to the presets was refused: card 3's page says it in the user's language. */
export type PresetErrorCode = "blankName" | "nameTaken" | "notFound" | "blankServer" | "reservedServerName" | "serverTwice" | "notRead";

export class PresetError extends Error {
  constructor(
    readonly code: PresetErrorCode,
    /** What it is about: the name taken, the server's name. */
    readonly subject?: string,
  ) {
    super(subject ? `${code}: ${subject}` : code);
    this.name = "PresetError";
  }
}

type LoadStatus = "loading" | "ready" | "error";

export interface AgentPresetsState {
  /** Each project's presets once read, by project id. */
  byProject: Record<string, ProjectPresets>;
  status: Record<string, LoadStatus>;
  /** Ids of presets deleted since the app started: a terminal still naming one launched without it (`presetDeleted`). */
  deleted: Record<string, true>;
  /** Counts the changes: what reads a preset's launch (a restart offer) follows it. */
  version: number;
  /** Reads a project's presets, once; resolves with them. A read that failed is tried again at the next call. */
  load: (projectId: string) => Promise<ProjectPresets>;
  /** The project's presets in their order; none until it was loaded. */
  list: (projectId: string) => AgentPreset[];
  get: (projectId: string, id: string) => AgentPreset | undefined;
  /** By name, whatever its case and spaces around it: what `spawn_agent(preset)` names. */
  byName: (projectId: string, name: string) => AgentPreset | undefined;
  /** Adds a preset (loading the project first); refused (`PresetError`) when its name is blank or taken. */
  create: (projectId: string, input: AgentPresetInput) => Promise<AgentPreset>;
  /** Changes a preset; its running terminals are offered a restart, none of them changes. */
  update: (projectId: string, id: string, patch: AgentPresetPatch) => Promise<AgentPreset>;
  /** A copy under a free name ("Frontend (2)"), never Default nor Sub-agent default. */
  duplicate: (projectId: string, id: string) => Promise<AgentPreset>;
  /** Removes a preset, and its Default or Sub-agent default mark. */
  delete: (projectId: string, id: string) => Promise<void>;
  /** The preset new terminals of the project start from; null: none. */
  /**
   * Undoes `delete`: the preset back at place `at`, and a default it was is it again unless another was chosen since.
   * Refused (`nameTaken`) when its name went to another meanwhile: nothing is written over.
   */
  restore: (projectId: string, preset: AgentPreset, at: number, was: { isDefault: boolean; isSubagentDefault: boolean }) => Promise<void>;
  setDefault: (projectId: string, id: string | null) => Promise<void>;
  /** The preset a sub-agent gets when its spawner gives neither lists nor preset; null: none. */
  setSubagentDefault: (projectId: string, id: string | null) => Promise<void>;
}

/** What a preset made from a name alone holds: nothing on, the router decides, the CLI as the user set it up. */
export const BLANK_PRESET: Omit<AgentPreset, "id" | "name"> = {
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
};

const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * A preset as the store keeps it: read back through `readAgentPreset`, after the checks only a write makes. Exported for
 * an agent's proposal (`./proposals.ts`), checked when it is made as the write that applies it will check it.
 */
export function checkPreset(preset: AgentPreset, others: readonly AgentPreset[]): AgentPreset {
  const name = preset.name.trim();
  if (!name) throw new PresetError("blankName");
  if (others.some((other) => other.id !== preset.id && sameName(other.name, name))) throw new PresetError("nameTaken", name);
  const seen = new Set<string>();
  for (const server of preset.carriedMcpServers) {
    const serverName = server.name.trim();
    if (!serverName || !server.command.trim()) throw new PresetError("blankServer", serverName || undefined);
    if (isReservedServerName(serverName)) throw new PresetError("reservedServerName", serverName);
    if (seen.has(serverName.toLowerCase())) throw new PresetError("serverTwice", serverName);
    seen.add(serverName.toLowerCase());
  }
  const read = readAgentPreset({ ...preset, name });
  if (!read) throw new PresetError("blankName");
  return read;
}

/** The first of "name (2)", "name (3)"… that no preset has. */
function freeCopyName(name: string, presets: readonly AgentPreset[]): string {
  for (let n = 2; ; n += 1) {
    const candidate = `${name} (${n})`;
    if (!presets.some((p) => sameName(p.name, candidate))) return candidate;
  }
}

export function createAgentPresetsStore() {
  /** Reads under way, by project: two loads of one project read it once. */
  const reading = new Map<string, Promise<ProjectPresets>>();

  return createStore<AgentPresetsState>()((set, get) => {
    const of = (projectId: string): ProjectPresets => get().byProject[projectId] ?? EMPTY_PROJECT_PRESETS;

    /** Puts a project's new presets in the store at once, then saves them; the store is the truth while it saves. */
    const commit = async (projectId: string, next: ProjectPresets, deletedId?: string) => {
      set((state) => ({
        byProject: { ...state.byProject, [projectId]: next },
        deleted: deletedId ? { ...state.deleted, [deletedId]: true } : state.deleted,
        version: state.version + 1,
      }));
      await savePresets(projectId, next);
    };

    /**
     * The project read first: a change made before would overwrite what is saved. Each change then reads the presets
     * after it, with no wait until its commit: two changes made in one go both count, neither computed from a state
     * the other replaced.
     */
    const loaded = async (projectId: string): Promise<void> => {
      await get().load(projectId);
      if (get().status[projectId] !== "ready") throw new PresetError("notRead");
    };

    const find = (presets: ProjectPresets, id: string): AgentPreset => {
      const preset = presets.presets.find((p) => p.id === id);
      if (!preset) throw new PresetError("notFound", id);
      return preset;
    };

    return {
      byProject: {},
      status: {},
      deleted: {},
      version: 0,

      load: (projectId) => {
        if (get().status[projectId] === "ready") return Promise.resolve(of(projectId));
        const under = reading.get(projectId);
        if (under) return under;
        set((state) => ({ status: { ...state.status, [projectId]: "loading" } }));
        const read = readSavedPresets(projectId)
          .then((value) => {
            set((state) => ({ byProject: { ...state.byProject, [projectId]: value }, status: { ...state.status, [projectId]: "ready" }, version: state.version + 1 }));
            return value;
          })
          .catch((error: unknown) => {
            console.warn("agent presets not read", error);
            set((state) => ({ status: { ...state.status, [projectId]: "error" } }));
            return of(projectId);
          })
          .finally(() => reading.delete(projectId));
        reading.set(projectId, read);
        return read;
      },

      list: (projectId) => of(projectId).presets,
      get: (projectId, id) => of(projectId).presets.find((p) => p.id === id),
      byName: (projectId, name) => of(projectId).presets.find((p) => sameName(p.name, name)),

      create: async (projectId, input) => {
        await loaded(projectId);
        const current = of(projectId);
        const preset = checkPreset(
          {
            ...BLANK_PRESET,
            ...input,
            id: crypto.randomUUID(),
          },
          current.presets,
        );
        await commit(projectId, { ...current, presets: [...current.presets, preset] });
        return preset;
      },

      update: async (projectId, id, patch) => {
        await loaded(projectId);
        const current = of(projectId);
        const preset = checkPreset({ ...find(current, id), ...patch, id }, current.presets);
        await commit(projectId, { ...current, presets: current.presets.map((p) => (p.id === id ? preset : p)) });
        return preset;
      },

      duplicate: async (projectId, id) => {
        await loaded(projectId);
        const current = of(projectId);
        const source = find(current, id);
        const copy = checkPreset({ ...source, id: crypto.randomUUID(), name: freeCopyName(source.name, current.presets) }, current.presets);
        const at = current.presets.indexOf(source) + 1;
        await commit(projectId, { ...current, presets: [...current.presets.slice(0, at), copy, ...current.presets.slice(at)] });
        return copy;
      },

      delete: async (projectId, id) => {
        await loaded(projectId);
        const current = of(projectId);
        find(current, id);
        await commit(
          projectId,
          {
            presets: current.presets.filter((p) => p.id !== id),
            defaultId: current.defaultId === id ? null : current.defaultId,
            subagentDefaultId: current.subagentDefaultId === id ? null : current.subagentDefaultId,
          },
          id,
        );
      },

      restore: async (projectId, preset, at, was) => {
        await loaded(projectId);
        const current = of(projectId);
        if (current.presets.some((p) => p.id === preset.id)) return;
        const back = checkPreset(preset, current.presets);
        set((state) => {
          const deleted = { ...state.deleted };
          delete deleted[back.id];
          return { deleted };
        });
        await commit(projectId, {
          presets: [...current.presets.slice(0, at), back, ...current.presets.slice(at)],
          defaultId: was.isDefault ? (current.defaultId ?? back.id) : current.defaultId,
          subagentDefaultId: was.isSubagentDefault ? (current.subagentDefaultId ?? back.id) : current.subagentDefaultId,
        });
      },

      setDefault: async (projectId, id) => {
        await loaded(projectId);
        const current = of(projectId);
        if (id !== null) find(current, id);
        if (current.defaultId !== id) await commit(projectId, { ...current, defaultId: id });
      },

      setSubagentDefault: async (projectId, id) => {
        await loaded(projectId);
        const current = of(projectId);
        if (id !== null) find(current, id);
        if (current.subagentDefaultId !== id) await commit(projectId, { ...current, subagentDefaultId: id });
      },
    };
  });
}

export const agentPresetsStore = createAgentPresetsStore();

export function useAgentPresets<T>(selector: (state: AgentPresetsState) => T): T {
  return useStore(agentPresetsStore, selector);
}

/** A preset by id in whichever loaded project holds it (ids are unique across projects). */
export function findLoadedPreset(id: string): AgentPreset | undefined {
  for (const presets of Object.values(agentPresetsStore.getState().byProject)) {
    const preset = presets.presets.find((p) => p.id === id);
    if (preset) return preset;
  }
  return undefined;
}
