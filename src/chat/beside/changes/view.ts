import type { Changes } from "@/engine/code/changes";
import type { LineComment } from "@/engine/code/comments";
import { followComment } from "@/engine/code/comments";
import type { FileChange } from "@/engine/code/patch";
import { parseDiff } from "@/review/review";

/* What the changes beside a chat read out of the engine's answer: no store, no call. */

/** A changed file as the pane lists it. `repo`: the other repository it is in, "" for the chat's own folder. */
export interface ShownFile extends FileChange {
  id: string;
  repo: string;
  name: string;
  folder: string;
  /** From the chat's folder: what the agent is told. */
  fullPath: string;
}

/** The files of one repository; `name` is "" for the chat's own folder. */
export interface FileGroup {
  name: string;
  files: ShownFile[];
}

/** A remark kept for a chat, on one file of one reading of its changes. */
export interface KeptComment {
  comment: LineComment;
  fileId: string;
  /** Which reading it was written under: only that one, read again, can say its code is gone. */
  scope: string;
}

/** Which changes a reading is of: one turn's or all of them, with or without the spaces. */
export const scopeOf = (turn: number | null, hideSpaces: boolean): string => `${turn ?? "all"}:${hideSpaces ? "no-spaces" : "spaces"}`;

function shownFile(file: FileChange, repo: string): ShownFile {
  const slash = file.path.lastIndexOf("/");
  return {
    ...file,
    id: `${repo}\n${file.path}`,
    repo,
    name: file.path.slice(slash + 1),
    folder: slash < 0 ? "" : file.path.slice(0, slash),
    fullPath: repo ? `${repo}/${file.path}` : file.path,
  };
}

/** The chat's own folder first, then the other repositories it reaches, those with changes. */
export function groupsOf(changes: Changes): FileGroup[] {
  const own = { name: "", files: changes.files.map((file) => shownFile(file, "")) };
  const others = changes.repositories.map((repo) => ({ name: repo.name || repo.relativePath, files: repo.files.map((file) => shownFile(file, repo.relativePath)) }));
  return [own, ...others].filter((group) => group.files.length > 0);
}

export const filesOf = (groups: readonly FileGroup[]): ShownFile[] => groups.flatMap((group) => group.files);

export const truncatedOf = (changes: Changes): boolean => changes.truncated || changes.repositories.some((repo) => repo.truncated);

export function figuresOf(files: readonly Pick<ShownFile, "additions" | "deletions">[]) {
  return files.reduce<{ files: number; additions: number; deletions: number }>((sum, file) => ({ files: sum.files + 1, additions: sum.additions + file.additions, deletions: sum.deletions + file.deletions }), { files: 0, additions: 0, deletions: 0 });
}

/** The comments whose code is not in the changes they were written under, read again. */
export function goneOf(comments: readonly KeptComment[], files: readonly ShownFile[], scope: string): ReadonlySet<string> {
  const gone = comments
    .filter((kept) => kept.scope === scope)
    .filter((kept) => {
      const file = files.find((one) => one.id === kept.fileId);
      return !file || followComment(parseDiff(file.patch).lines, kept.comment) === null;
    });
  return new Set(gone.map((kept) => kept.comment.id));
}
