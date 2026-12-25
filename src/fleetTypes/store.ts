import { createStore, useStore } from "zustand";
import { readSavedFleetTypes, saveFleetTypes } from "./ipc";
import { isGenericName, MAX_ROLE_NAME, readFleetType, sameName, scratchFolderRefusal } from "./read";
import { freeTypeName } from "./rosterEdit";
import { EMPTY_PROJECT_FLEET_TYPES, GENERIC_SWITCHES, type FleetType, type ProjectFleetTypes } from "./types";

/** Why a change to the fleet types was refused: Settings › Fleet types says it in the user's language (`fleetTypesMessages.errors`). */
export type FleetTypeErrorCode =
  | "blankName"
  | "reservedName"
  | "nameTaken"
  | "notFound"
  | "notRead"
  | "blankRole"
  | "roleTooLong"
  | "roleTwice"
  | "blankPhase"
  | "phaseTwice"
  | "unknownRole"
  | "badCount"
  | "scratchRelative"
  | "scratchClimbs"
  | "scratchInRepo"
  | "presetTemplateMissing";

export class FleetTypeError extends Error {
  constructor(
    readonly code: FleetTypeErrorCode,
    /** What it is about: the name taken, the role or phase at fault. */
    readonly subject?: string,
  ) {
    super(subject ? `${code}: ${subject}` : code);
    this.name = "FleetTypeError";
  }
}

/** What `create` takes: a name, the rest defaulting to an empty type (no playbook, roster or phases; Generic's switches). */
export type FleetTypeInput = Partial<Omit<FleetType, "id">> & { name: string };

/** What `update` takes: any field but the id. */
export type FleetTypePatch = Partial<Omit<FleetType, "id">>;

type LoadStatus = "loading" | "ready" | "error";

export interface FleetTypesState {
  /** Each project's fleet types once read, by project id. */
  byProject: Record<string, ProjectFleetTypes>;
  status: Record<string, LoadStatus>;
  /** Reads a project's fleet types, once; resolves with them. A read that failed is tried again at the next call. */
  load: (projectId: string) => Promise<ProjectFleetTypes>;
  /** The project's types in their order, Generic apart (it is never stored); none until it was loaded. */
  list: (projectId: string) => FleetType[];
  get: (projectId: string, id: string) => FleetType | undefined;
  /** By name, whatever its case and spaces around it. */
  byName: (projectId: string, name: string) => FleetType | undefined;
  /** Adds a type (loading the project first); refused (`FleetTypeError`) when it does not hold together. */
  create: (projectId: string, input: FleetTypeInput) => Promise<FleetType>;
  /** Changes a type; a mission already running on it keeps what it was told. */
  update: (projectId: string, id: string, patch: FleetTypePatch) => Promise<FleetType>;
  /** A copy under a free name ("Design audit (2)"), right after it. */
  duplicate: (projectId: string, id: string) => Promise<FleetType>;
  /** Removes a type; the agent presets its roles named stay. */
  remove: (projectId: string, id: string) => Promise<void>;
  /** Undoes `remove`: the type back at place `at`. Refused when its name went to another meanwhile. */
  restore: (projectId: string, type: FleetType, at: number) => Promise<void>;
}

const isCount = (n: number | null) => n === null || (Number.isInteger(n) && n >= 1);

/** A type as the store keeps it: read back through `readFleetType`, after the checks only a write makes (the reader drops what these refuse). */
function checked(type: FleetType, others: readonly FleetType[]): FleetType {
  const name = type.name.trim();
  if (!name) throw new FleetTypeError("blankName");
  if (isGenericName(name)) throw new FleetTypeError("reservedName", name);
  if (others.some((other) => other.id !== type.id && sameName(other.name, name))) throw new FleetTypeError("nameTaken", name);

  const roster: string[] = [];
  for (const role of type.roles) {
    const roleName = role.name.trim();
    if (!roleName) throw new FleetTypeError("blankRole");
    if (roleName.length > MAX_ROLE_NAME) throw new FleetTypeError("roleTooLong", roleName);
    if (roster.some((other) => sameName(other, roleName))) throw new FleetTypeError("roleTwice", roleName);
    if (!isCount(role.maxAtOnce)) throw new FleetTypeError("badCount", roleName);
    roster.push(roleName);
  }
  const titles: string[] = [];
  for (const phase of type.phases) {
    const title = phase.title.trim();
    if (!title) throw new FleetTypeError("blankPhase");
    if (titles.some((other) => sameName(other, title))) throw new FleetTypeError("phaseTwice", title);
    const stray = phase.roles.find((named) => !roster.some((other) => sameName(other, named)));
    if (stray !== undefined) throw new FleetTypeError("unknownRole", `${title}: ${stray}`);
    titles.push(title);
  }
  if (!isCount(type.maxActive)) throw new FleetTypeError("badCount");
  // No repo here: the store does not know its folder. The editor checks that too, with the project's.
  const scratch = type.scratchFolder.trim();
  const refusal = scratchFolderRefusal(scratch);
  if (refusal) throw new FleetTypeError(refusal, scratch);

  const read = readFleetType({ ...type, name });
  if (!read) throw new FleetTypeError("blankName");
  return read;
}

export function createFleetTypesStore() {
  /** Reads under way, by project: two loads of one project read it once. */
  const reading = new Map<string, Promise<ProjectFleetTypes>>();

  return createStore<FleetTypesState>()((set, get) => {
    const of = (projectId: string): ProjectFleetTypes => get().byProject[projectId] ?? EMPTY_PROJECT_FLEET_TYPES;

    /** Puts a project's new types in the store at once, then saves them; the store is the truth while it saves. */
    const commit = async (projectId: string, next: ProjectFleetTypes) => {
      set((state) => ({ byProject: { ...state.byProject, [projectId]: next } }));
      await saveFleetTypes(projectId, next);
    };

    /**
     * The project read first: a change made before would overwrite what is saved. Each change then reads the types
     * after it, with no wait until its commit: two changes made in one go both count, neither computed from a state
     * the other replaced.
     */
    const loaded = async (projectId: string): Promise<void> => {
      await get().load(projectId);
      if (get().status[projectId] !== "ready") throw new FleetTypeError("notRead");
    };

    const find = (types: ProjectFleetTypes, id: string): FleetType => {
      const type = types.types.find((t) => t.id === id);
      if (!type) throw new FleetTypeError("notFound", id);
      return type;
    };

    return {
      byProject: {},
      status: {},

      load: (projectId) => {
        if (get().status[projectId] === "ready") return Promise.resolve(of(projectId));
        const under = reading.get(projectId);
        if (under) return under;
        set((state) => ({ status: { ...state.status, [projectId]: "loading" } }));
        const read = readSavedFleetTypes(projectId)
          .then((value) => {
            set((state) => ({ byProject: { ...state.byProject, [projectId]: value }, status: { ...state.status, [projectId]: "ready" } }));
            return value;
          })
          .catch((error: unknown) => {
            console.warn("fleet types not read", error);
            set((state) => ({ status: { ...state.status, [projectId]: "error" } }));
            return of(projectId);
          })
          .finally(() => reading.delete(projectId));
        reading.set(projectId, read);
        return read;
      },

      list: (projectId) => of(projectId).types,
      get: (projectId, id) => of(projectId).types.find((t) => t.id === id),
      byName: (projectId, name) => of(projectId).types.find((t) => sameName(t.name, name)),

      create: async (projectId, input) => {
        await loaded(projectId);
        const current = of(projectId);
        const type = checked(
          {
            description: "",
            playbook: "",
            roles: [],
            phases: [],
            switches: { ...GENERIC_SWITCHES },
            maxActive: null,
            reportsFolder: "",
            scratchFolder: "",
            templateId: null,
            ...input,
            id: crypto.randomUUID(),
          },
          current.types,
        );
        await commit(projectId, { types: [...current.types, type] });
        return type;
      },

      update: async (projectId, id, patch) => {
        await loaded(projectId);
        const current = of(projectId);
        const type = checked({ ...find(current, id), ...patch, id }, current.types);
        await commit(projectId, { types: current.types.map((t) => (t.id === id ? type : t)) });
        return type;
      },

      duplicate: async (projectId, id) => {
        await loaded(projectId);
        const current = of(projectId);
        const source = find(current, id);
        const copy = checked({ ...structuredClone(source), id: crypto.randomUUID(), name: freeTypeName(source.name, current.types) }, current.types);
        const at = current.types.indexOf(source) + 1;
        await commit(projectId, { types: [...current.types.slice(0, at), copy, ...current.types.slice(at)] });
        return copy;
      },

      remove: async (projectId, id) => {
        await loaded(projectId);
        const current = of(projectId);
        find(current, id);
        await commit(projectId, { types: current.types.filter((t) => t.id !== id) });
      },

      restore: async (projectId, type, at) => {
        await loaded(projectId);
        const current = of(projectId);
        if (current.types.some((t) => t.id === type.id)) return;
        const back = checked(type, current.types);
        await commit(projectId, { types: [...current.types.slice(0, at), back, ...current.types.slice(at)] });
      },
    };
  });
}

export const fleetTypesStore = createFleetTypesStore();

export function useFleetTypes<T>(selector: (state: FleetTypesState) => T): T {
  return useStore(fleetTypesStore, selector);
}
