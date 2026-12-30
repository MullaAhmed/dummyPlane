/**
 * The words typed in "New chat in a worktree", for a chat asked from the Chat view: its card comes only with its first
 * message, and is titled by them as one placed from the canvas is. Kept by folder until then, over a restart too, as the
 * page keeps its draft.
 */
import { folderKey } from "@/engine/clientRoots";

const KEY = "dp.worktree.words";

function kept(): Record<string, string> {
  try {
    const read = JSON.parse(localStorage.getItem(KEY) ?? "{}") as unknown;
    return read && typeof read === "object" ? (read as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function write(all: Record<string, string>) {
  try {
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch {
    // No storage: the card takes the default title.
  }
}

export function keepWorktreeWords(cwd: string, words: string) {
  if (words.trim()) write({ ...kept(), [folderKey(cwd)]: words.trim() });
}

/** The words kept for a chat of folder `cwd`, if any. */
export function worktreeWords(cwd: string): string | undefined {
  const words = kept()[folderKey(cwd)];
  return typeof words === "string" ? words : undefined;
}

/** Its chat has its card: the words are used. */
export function forgetWorktreeWords(cwd: string) {
  const { [folderKey(cwd)]: _used, ...rest } = kept();
  write(rest);
}
