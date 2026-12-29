// The finished sub-agents of a family, in the client's list. "Done" never put a row away there, only Settled does, so a
// family of 25 sub-agents that had all reported was 25 full rows over the chats still at work. They fold into one line at
// the end of their group ("17 finished"), and once the family's main chat is settled they stand in Settled with it.
//
// Nothing is written: where a sub-agent stands is read from how it and its main chat stand now, so a new message brings
// its row back, and the main chat coming back brings them all, with no session touched.

/** What the page's list knows of a chat, of what is read here. */
export interface Finishable {
  readonly id: string;
  readonly group?: { readonly id: string } | null | undefined;
  readonly latestRun?: { readonly status?: string } | null | undefined;
  readonly settledOverride?: string | null | undefined;
  readonly settledAt?: string | null | undefined;
  readonly unsettledAt?: string | null | undefined;
  readonly pinnedAt?: string | null | undefined;
}

export interface Rest<T> {
  readonly pinned: readonly T[];
  readonly active: readonly T[];
  readonly settled: readonly T[];
  /** The chats that stand under their group's "N finished", in the order they list. */
  readonly folded: ReadonlySet<string>;
  /** The chats in Settled for their main chat's sake, each with it: null while the page has not loaded it. */
  readonly withRoot: ReadonlyMap<string, T | null>;
}

/** Below this, a finished sub-agent keeps its own row: a line that hides one row saves none. */
const FOLDS_FROM = 2;

/** The threads above `id`, the nearest first: who spawned it, who spawned that one, up to the main chat. */
function above(id: string, parents: ReadonlyMap<string, string>): string[] {
  const found: string[] = [];
  for (let at = parents.get(id); at !== undefined && at !== id && !found.includes(at); at = parents.get(at)) found.push(at);
  return found;
}

/**
 * `statusOf`: what a chat's row says, the waits only the app knows of included (`./needsYou.ts`). `carded`: whether a
 * chat has a card on the canvas. `open`: the chat on screen, which keeps its row.
 */
export function restOf<T extends Finishable>(
  list: { readonly pinned: readonly T[]; readonly active: readonly T[]; readonly settled: readonly T[]; readonly threads: readonly T[] },
  { parents, carded, statusOf, open }: { parents: ReadonlyMap<string, string>; carded: (id: string) => boolean; statusOf: (chat: T) => string; open: string | null },
): Rest<T> {
  const same: Rest<T> = { pinned: list.pinned, active: list.active, settled: list.settled, folded: new Set(), withRoot: new Map() };
  const standing = [...list.pinned, ...list.active];
  if (!standing.some((chat) => parents.has(chat.id))) return same;

  // Finished: its last run came to its end, and its row says nothing else. A chat never sent anything, or stopped, is not.
  const done = new Set(standing.filter((chat) => parents.has(chat.id) && chat.latestRun?.status === "completed" && statusOf(chat) === "ready").map((chat) => chat.id));
  // One whose own sub-agent is still up keeps its row above it.
  for (const chat of standing) if (!done.has(chat.id)) for (const id of above(chat.id, parents)) done.delete(id);
  if (done.size === 0) return same;

  const byId = new Map(list.threads.map((chat) => [chat.id, chat]));
  const inSettled = new Set(list.settled.map((chat) => chat.id));
  const withRoot = new Map<string, T | null>();
  for (const chat of standing) {
    // A pin is the person's word that it stays up.
    if (!done.has(chat.id) || chat.pinnedAt != null) continue;
    const rootId = above(chat.id, parents).at(-1)!;
    const root = byId.get(rootId);
    // The page loads older settled chats in pages, and leaves out no other: a main chat with a card that it does not hold is settled.
    if (root ? !inSettled.has(rootId) : !carded(rootId)) continue;
    // The person took this one out of Settled since: it stays out until the main chat is settled again.
    if (chat.settledOverride === "active" && !(root?.settledAt && chat.unsettledAt && Date.parse(chat.unsettledAt) < Date.parse(root.settledAt))) continue;
    withRoot.set(chat.id, root ?? null);
  }

  const folded = new Set<string>();
  const foldIn = (rows: readonly T[]): readonly T[] => {
    const left = rows.filter((chat) => !withRoot.has(chat.id));
    const groups = new Map<string, T[]>();
    for (const chat of left) if (chat.group) groups.set(chat.group.id, [...(groups.get(chat.group.id) ?? []), chat]);
    const folds = new Map<string, T[]>();
    for (const [id, members] of groups) {
      const at = members.filter((chat) => done.has(chat.id) && chat.id !== open);
      if (at.length < FOLDS_FROM) continue;
      folds.set(id, at);
      for (const chat of at) folded.add(chat.id);
    }
    if (folds.size === 0) return left.length === rows.length ? rows : left;
    // The page lists a group's members in a row: the finished ones go after the last of them, in the order they had.
    return left.flatMap((chat) => {
      if (!chat.group || !folds.has(chat.group.id)) return [chat];
      const members = groups.get(chat.group.id)!;
      const own = folded.has(chat.id) ? [] : [chat];
      return members.at(-1) === chat ? [...own, ...folds.get(chat.group.id)!] : own;
    });
  };
  const pinned = foldIn(list.pinned);
  const active = foldIn(list.active);

  if (withRoot.size === 0) return { pinned, active, settled: list.settled, folded, withRoot };
  // Each family right after its main chat; one whose main chat is not loaded after all that is, where that one will come.
  const families = new Map<string | null, T[]>();
  for (const chat of standing) {
    if (!withRoot.has(chat.id)) continue;
    const root = withRoot.get(chat.id)?.id ?? null;
    families.set(root, [...(families.get(root) ?? []), chat]);
  }
  const settled = [...list.settled.flatMap((chat) => [chat, ...(families.get(chat.id) ?? [])]), ...(families.get(null) ?? [])];
  return { pinned, active, settled, folded, withRoot };
}
