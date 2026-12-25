/**
 * The one folder where a project's agents work, their worktrees and their temporary files, as the app says it
 * (`src-tauri/src/worktrees/home.rs`): the person's choice for the project, else for every project, else
 * `.dummyplane/worktrees` in the project.
 */
import { createStore } from "zustand";
import { call } from "@/ipc/invoke";
import { agentActivityStore } from "@/store/agentActivity";
import { nodeNameOf, nodesStore, terminalOf } from "@/store/nodes";
import { projectKey } from "./projectSettings";

export interface AgentsFolder {
  /** The folder in use, whole. */
  folder: string;
  /** What was chosen for this project, and for every project; null: nothing. */
  project: string | null;
  everywhere: string | null;
  /** The folder without any choice. */
  default: string;
  /** The folder with every project's choice alone. */
  shared: string;
}

/** By `projectKey`: what the app answered last. */
export const agentsFolderStore = createStore<{ folders: Readonly<Record<string, AgentsFolder>> }>()(() => ({ folders: {} }));

function took(project: string, folder: AgentsFolder): AgentsFolder {
  // A choice for every project moves the others too: they are asked again when they are next shown.
  const { folders } = agentsFolderStore.getState();
  const same = folders[projectKey(project)]?.everywhere === folder.everywhere;
  agentsFolderStore.setState({ folders: { ...(same ? folders : {}), [projectKey(project)]: folder } });
  return folder;
}

export const readAgentsFolder = async (project: string) => took(project, await call<AgentsFolder>("worktrees_folder", { project }));

/** The person's choice; null goes back to the default. Rejects with why when the folder cannot be one. */
export const chooseAgentsFolder = async (project: string, everywhere: boolean, folder: string | null) =>
  took(project, await call<AgentsFolder>("worktrees_folder_set", { project, everywhere, folder }));

/** A folder of temporary files, an agent's or a task's. */
export interface ScratchFolder {
  name: string;
  path: string;
  bytes: number;
  atLeast: boolean;
  /** The last change in it, in milliseconds; null when it cannot be read. */
  changed: number | null;
  /** The agents at work that hold it. */
  heldBy: string[];
  /** It changed minutes ago while agents work, and nothing says whose it is. */
  fresh: boolean;
}

/** The agents at work now (working, or waiting for the person): what they use is never removed. */
export function atWork(): { node: string; name: string; title: string }[] {
  const { activities } = agentActivityStore.getState();
  return Object.entries(nodesStore.getState().nodes).flatMap(([node, record]) => {
    const activity = activities[node]?.activity;
    if (activity !== "working" && activity !== "waiting") return [];
    return [{ node, name: nodeNameOf(record) || node, title: terminalOf(record)?.title ?? "" }];
  });
}

export const scratchFolders = (project: string) => call<ScratchFolder[]>("worktrees_scratch", { project, atWork: atWork() });
export const removeScratch = (project: string, path: string) => call<void>("worktrees_scratch_remove", { project, path, atWork: atWork() });
