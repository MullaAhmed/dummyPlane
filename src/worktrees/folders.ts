import { agentsFolderStore } from "./agentsFolder";
import { projectKey } from "./projectSettings";

/** The last part of a path, however it is written. */
export const fileName = (path: string) => path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() ?? path;

/** A path as the interface shows it. */
export const shownPath = (path: string) => path.replace(/\\/g, "/").replace(/\/+$/, "");

/** The folder where a project's agents work, as the app said it last; before it did, the default. */
export const worktreesFolder = (project: string) => shownPath(agentsFolderStore.getState().folders[projectKey(project)]?.folder ?? `${shownPath(project)}/.dummyplane/worktrees`);
