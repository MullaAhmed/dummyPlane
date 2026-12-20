/** The worktree settings of a project: its own, else everywhere's, else the project file's, else the built-in ones. */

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

export function resolveSettings(
  _stored: StoredWorktreeSettings,
  _project: string,
  _file?: WorktreeOverrides,
): { settings: WorktreeSettings; sources: Record<keyof WorktreeSettings, SettingSource> } {
  throw new Error("resolveSettings is not written yet");
}

/** The project's own settings replaced by `patch`; null or an empty one leaves it none. */
export function patchProject(_stored: StoredWorktreeSettings, _project: string, _patch: WorktreeOverrides | null): StoredWorktreeSettings {
  throw new Error("patchProject is not written yet");
}
