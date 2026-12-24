/** What only the interface knows of who uses a worktree, for the question of which may be removed. */

/** A chat as the engine lists it. */
export interface KnownChat {
  title: string;
  worktreePath: string | null;
  branch: string | null;
  /** The folder of the engine's project the chat is in: a chat started in a worktree's own folder has no worktree path. */
  root: string | null;
}

/** A terminal open now: its node is saved a moment after it changes, so the app is told of it directly. */
export interface KnownOpen {
  node: string;
  who: string;
  folder: string;
}

export interface Known {
  /** Every chat, the archived too; null when they could not be read, which is not the same as none. */
  chats: KnownChat[] | null;
  /** The slugs of the missions a Fleet still holds. */
  missions: string[];
  /** A mission is being launched: its worktrees are being made. */
  launching: boolean;
  open: KnownOpen[];
}

type Raw = Readonly<Record<string, unknown>>;
const str = (value: unknown) => (typeof value === "string" ? value : null);

/**
 * `listed`: the engine's rows of the chats in its list, null before it came. `archived`: the archived ones, null when
 * they could not be read. `slugs`: `liveSlugs`' answer. `open`: the terminals on the canvas. `roots`: each engine project's
 * folder, by its id.
 */
export function knownFrom(
  listed: readonly Raw[] | null,
  archived: readonly Raw[] | null,
  slugs: string[] | "launching",
  open: KnownOpen[] = [],
  roots: Readonly<Record<string, string>> = {},
): Known {
  const chats =
    listed && archived
      ? [...listed, ...archived].map((row) => ({ title: str(row.title) ?? "a chat", worktreePath: str(row.worktreePath), branch: str(row.branch), root: roots[str(row.projectId) ?? ""] ?? null }))
      : null;
  return { chats, missions: slugs === "launching" ? [] : slugs, launching: slugs === "launching", open };
}
