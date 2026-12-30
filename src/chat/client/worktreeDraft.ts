/**
 * A new chat in a worktree just made, asked for from the Chat view: the person stays there, on the page's own empty field,
 * told the folder and the branch (the Sidebar.tsx patch). Its card comes with the first message, as for any chat the page
 * starts (`@/engine/clientGate` launch).
 */
import { projectOfPlace } from "@/engine/cardsAnywhere";
import { shellStore } from "@/engine/roster";
import { folderKey } from "@/engine/clientRoots";
import { projectIdOf, projectPathOf } from "@/store/places";
import { screenTabId, screenWorkspaces } from "@/store/screen";
import { isCanvas } from "@/store/workspaces";
import { chatViewStore } from "../chatViewStore";
import { clientTiedStore, tellClient } from "./bridge";
import { keepWorktreeWords } from "./worktreeWords";

/** False where the view is not what the person looks at, or its page cannot take the folder: the card is shown then. */
export function draftInView({ workspaceId, branch, cwd, words }: { workspaceId: string; branch: string; cwd: string; words: string }): boolean {
  const tab = screenWorkspaces().find((one) => one.id === screenTabId());
  if (!chatViewStore.getState().open || !tab || !isCanvas(tab) || !clientTiedStore.getState().tied) return false;
  const project = projectIdOf(workspaceId);
  const root = folderKey(projectPathOf(project));
  const theirs = Object.values(shellStore.getState().shell.projects).filter(({ workspaceRoot }) => typeof workspaceRoot === "string" && projectOfPlace(workspaceRoot) === project);
  // The repository's own, before one of a folder inside it.
  const found = theirs.find(({ workspaceRoot }) => folderKey(workspaceRoot as string) === root) ?? theirs[0];
  if (!found) return false;
  keepWorktreeWords(cwd, words);
  tellClient({ dp: "newChatIn", projectId: found.id, branch, worktreePath: cwd });
  return true;
}
