/**
 * The folders of dummyPlane's own, where the Chat view's client may make a project or open an editor
 * (the review of 4e251b29, F5): a project's, a workspace's own, an open chat's or terminal's (a worktree dummyPlane
 * made is one). The proxy sends a path as the disk resolves it; one outside all of them is refused, and so is one it
 * could not resolve to any of them.
 */
import { projectsStore } from "@/store/projects";
import { nodesStore, sessionOf } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { ownFolder } from "@/store/workspaceFolder";

/** A path to compare: one kind of slash, no trailing one, no `\\?\`, a Windows drive's case undone. */
export function folderKey(path: string): string {
  const plain = path.replace(/^\\\\\?\\/, "").replace(/\\/g, "/").replace(/\/+$/, "");
  return /^[a-zA-Z]:/.test(plain) ? plain.toLowerCase() : plain;
}

/** Every folder of dummyPlane's own. */
export function knownFolders(): string[] {
  const projects = projectsStore.getState().projects.map((project) => project.path);
  const workspaces = workspacesStore.getState().workspaces.map((workspace) => ownFolder(workspace));
  const { nodes, isClosed } = nodesStore.getState();
  const chats = Object.entries(nodes).flatMap(([id, record]) => (isClosed(id) ? [] : [sessionOf(record)?.cwd]));
  return [...projects, ...workspaces, ...chats].flatMap((folder) => (folder ? [folderKey(folder)] : [])).filter((folder) => folder.length > 3);
}

/** A path with a part that steps out or stands for nothing (`..`, `.`, an empty one): it is never compared (N1). */
const stepsOut = (key: string) => key.replace(/^\/\//, "").replace(/^\//, "").split("/").some((part) => part === "" || part === "." || part === "..");

/** `path` is one of those folders, or inside one. */
export function isKnownFolder(path: string, folders: readonly string[] = knownFolders()): boolean {
  const key = folderKey(path);
  if (stepsOut(key)) return false;
  return folders.some((folder) => key === folder || key.startsWith(`${folder}/`));
}
