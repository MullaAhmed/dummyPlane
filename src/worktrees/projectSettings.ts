/** The worktree settings of a project: its own, else everywhere's, else the project file's, else the built-in ones. */
import { createStore } from "zustand";

export interface WorktreeSettings {
  /** Empty: the project's default branch. */
  baseBranch: string;
  /** Put before a new branch's name; empty: none. */
  branchPrefix: string;
}

export type WorktreeOverrides = Partial<WorktreeSettings>;

export interface StoredWorktreeSettings {
  everywhere: WorktreeOverrides;
  /** By `projectKey`. */
  projects: Readonly<Record<string, WorktreeOverrides>>;
}

export type SettingSource = "project" | "everywhere" | "file" | "default";

export const emptySettings: StoredWorktreeSettings = { everywhere: {}, projects: {} };

const builtIn: WorktreeSettings = { baseBranch: "", branchPrefix: "" };

/** A project's folder however it is written. */
export const projectKey = (folder: string) => folder.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

export function resolveSettings(
  stored: StoredWorktreeSettings,
  project: string,
  file: WorktreeOverrides = {},
): { settings: WorktreeSettings; sources: Record<keyof WorktreeSettings, SettingSource> } {
  const layers: [SettingSource, WorktreeOverrides][] = [
    ["project", stored.projects[projectKey(project)] ?? {}],
    ["everywhere", stored.everywhere],
    ["file", file],
  ];
  const settings = { ...builtIn };
  const sources: Record<keyof WorktreeSettings, SettingSource> = { baseBranch: "default", branchPrefix: "default" };
  for (const key of Object.keys(builtIn) as (keyof WorktreeSettings)[]) {
    const found = layers.find(([, values]) => typeof values[key] === "string");
    if (!found) continue;
    sources[key] = found[0];
    settings[key] = found[1][key]!;
  }
  return { settings, sources };
}

/** The project's own settings replaced by `patch`; null or an empty one leaves it none. */
export function patchProject(stored: StoredWorktreeSettings, project: string, patch: WorktreeOverrides | null): StoredWorktreeSettings {
  const projects = { ...stored.projects };
  if (patch && Object.keys(patch).length > 0) projects[projectKey(project)] = patch;
  else delete projects[projectKey(project)];
  return { ...stored, projects };
}

const KEY = "dp.worktrees";

function load(): StoredWorktreeSettings {
  try {
    const read = JSON.parse(localStorage.getItem(KEY) ?? "null") as Partial<StoredWorktreeSettings> | null;
    return { everywhere: read?.everywhere ?? {}, projects: read?.projects ?? {} };
  } catch {
    return emptySettings;
  }
}

export const worktreeSettingsStore = createStore<{ stored: StoredWorktreeSettings }>()(() => ({ stored: load() }));

export function saveWorktreeSettings(stored: StoredWorktreeSettings): void {
  worktreeSettingsStore.setState({ stored });
  localStorage.setItem(KEY, JSON.stringify(stored));
}
