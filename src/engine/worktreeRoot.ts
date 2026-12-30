/**
 * The one way a folder nothing on a canvas holds yet may start a chat from the Chat view: the first message of a chat in
 * a worktree just made, where the agents' folder is outside the project (`./clientRoots.ts` knows projects, canvases and
 * open cards only). Git is asked, never the page: the folder must be a worktree it lists for the repository of a project
 * of dummyPlane's, in a folder dummyPlane makes worktrees in (`worktrees_names`), itself and nothing above or under it.
 */
import { projectPathOf } from "@/store/places";
import { worktreeNames } from "@/worktrees/ipc";
import { projectOfPlace } from "./cardsAnywhere";
import { folderKey, isKnownFolder, stepsOut } from "./clientRoots";

/** The project's folder `path` is a worktree of, asked from the engine's project at `root`; null for any other folder. */
export async function worktreeRoot(path: string, root: string | undefined): Promise<string | null> {
  const key = folderKey(path);
  // The repository asked about is one of dummyPlane's own, whatever the engine's project says.
  if (stepsOut(key) || !root || !isKnownFolder(root)) return null;
  const project = projectPathOf(projectOfPlace(root));
  if (!project) return null;
  const listed = await worktreeNames(project).catch((error: unknown) => {
    console.warn("the worktrees could not be listed", error);
    return [];
  });
  return listed.some((one) => folderKey(one.path) === key) ? project : null;
}
