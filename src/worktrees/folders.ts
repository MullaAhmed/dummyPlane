/** The last part of a path, however it is written. */
export const fileName = (path: string) => path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? path;

/** The folder a project's worktrees are in. */
export const worktreesFolder = (project: string) => `${project.replace(/\\/g, "/").replace(/\/+$/, "")}.worktrees`;
