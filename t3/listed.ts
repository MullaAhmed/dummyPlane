// What the client's thread list shows inside dummyPlane: the canvas's agents alone. The canvas and the Chat view are
// two views of the same agents, so a thread whose card was closed (a finished sub-agent, a chat the person closed) is
// not listed, however the engine keeps it; it is not deleted, and can be opened again from the canvas.
//
// T3 hides a thread from its lists when its key is in `delegatedUnderParent` (a task shown under its parent): the
// patch on `useDelegatedUnderParent` (t3/manifest.json) hands its lists that set widened by `offCanvas`, so no list
// module of T3's is changed.

/** T3's key of a thread (`threadKey` in client-runtime): its environment and its id, joined by a NUL. */
const threadOfKey = (key: string) => key.slice(key.indexOf("\u0000") + 1);

/** The threads with a card, and the sessions of the terminal agents (their imported threads, `import:<instance>:<session>`). */
export interface Listed {
  threads: ReadonlySet<string>;
  sessions: ReadonlySet<string>;
  /** Each sub-agent's thread → its parent's (`./families.ts`). */
  parents: ReadonlyMap<string, string>;
}

export function isListed(listed: Listed, threadId: string): boolean {
  if (listed.threads.has(threadId)) return true;
  if (!threadId.startsWith("import:")) return false;
  return listed.sessions.has(threadId.split(":").slice(2).join(":"));
}

/** T3's own set, with every thread the canvas has no card for: those its lists leave out. */
class OffCanvas extends Set<string> {
  constructor(
    delegated: ReadonlySet<string>,
    private readonly listed: Listed,
  ) {
    super(delegated);
  }
  override has(key: string): boolean {
    return super.has(key) || !isListed(this.listed, threadOfKey(key));
  }
  // T3 asks `size > 0` before it asks `has`.
  override get size(): number {
    return Math.max(1, super.size);
  }
}

/** The set T3's lists hide, for `delegated` (T3's own) and what the app said is on the canvas; T3's own while it said nothing. */
export function offCanvas(delegated: ReadonlySet<string>, listed: Listed | null): ReadonlySet<string> {
  return listed ? new OffCanvas(delegated, listed) : delegated;
}

export const sameListed = (a: Listed | null, b: Listed) =>
  a !== null &&
  a.threads.size === b.threads.size &&
  a.sessions.size === b.sessions.size &&
  a.parents.size === b.parents.size &&
  [...b.threads].every((id) => a.threads.has(id)) &&
  [...b.sessions].every((id) => a.sessions.has(id)) &&
  [...b.parents].every(([id, parent]) => a.parents.get(id) === parent);

/**
 * How many threads with a card the list has not loaded yet: what T3's "N more" under its older settled threads may
 * count (it counts every thread of the engine). Never more than T3's own count.
 */
export function unloadedListed(listed: Listed, loaded: Iterable<{ readonly id: string }>, theirs: number): number {
  const seen = new Set<string>();
  for (const thread of loaded) seen.add(thread.id);
  let count = 0;
  for (const id of listed.threads) if (!seen.has(id)) count += 1;
  return Math.min(count, theirs);
}
