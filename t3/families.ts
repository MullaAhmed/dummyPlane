// A family of agents in the client's list: a parent, then its sub-agents, each followed by its own. On the canvas a
// sub-agent always joins its parent's group (src/agents/spawn.ts), which is a thread group here (src/chat/chatGroups.ts),
// so the page's own group heading folds the family. The page orders a group's members by its order keys, the oldest first when none
// was set; this puts each family's members in the order of the family tree, in the places the page gave them, so the group
// stays where it is. A group the person arranged by dragging (a member with an order key) keeps their order.

/**
 * The sub-agents under a thread, the nearest first, each with the thread that spawned it: what the page's Subagents panel lists
 * beside the engine's own (the patch of `useDescendantSubagentShells`). The engine knows a dummyPlane sub-agent as a chat
 * like any other; only the app knows who spawned it.
 */
export function familyUnder(threadId: string, parents: ReadonlyMap<string, string>): [child: string, parent: string][] {
  const children = new Map<string, string[]>();
  for (const [child, parent] of parents) children.set(parent, [...(children.get(parent) ?? []), child]);
  const found: [string, string][] = [];
  const seen = new Set([threadId]);
  const queue = [threadId];
  for (const parent of queue)
    for (const child of children.get(parent) ?? []) {
      if (seen.has(child)) continue;
      seen.add(child);
      found.push([child, parent]);
      queue.push(child);
    }
  return found;
}

interface Row {
  readonly id: string;
  readonly group?: { readonly id: string } | null | undefined;
  readonly activeOrderKey?: string | null | undefined;
}

/**
 * `parents`: each sub-agent's thread → the thread of the agent that spawned it, as the app says (`./listed.ts`). The same
 * array when nothing moves, so the page draws nothing again.
 */
export function inFamilyOrder<T extends Row>(rows: readonly T[], parents: ReadonlyMap<string, string>): readonly T[] {
  if (parents.size === 0) return rows;
  const slots = new Map<string, number[]>();
  rows.forEach((row, index) => {
    if (row.group) slots.set(row.group.id, [...(slots.get(row.group.id) ?? []), index]);
  });
  let out: T[] | null = null;
  for (const indexes of slots.values()) {
    const members = indexes.map((index) => rows[index]!);
    if (members.length < 2 || members.some((row) => row.activeOrderKey != null)) continue;
    const ids = new Set(members.map((row) => row.id));
    const parentOf = (row: T) => {
      const parent = parents.get(row.id);
      return parent && parent !== row.id && ids.has(parent) ? parent : undefined;
    };
    const children = new Map<string, T[]>();
    for (const row of members) {
      const parent = parentOf(row);
      if (parent) children.set(parent, [...(children.get(parent) ?? []), row]);
    }
    if (children.size === 0) continue;
    const ordered: T[] = [];
    const seen = new Set<string>();
    const place = (row: T) => {
      if (seen.has(row.id)) return;
      seen.add(row.id);
      ordered.push(row);
      for (const child of children.get(row.id) ?? []) place(child);
    };
    for (const row of members) if (!parentOf(row)) place(row);
    // A loop of parents (never made): its members keep their places after the rest.
    for (const row of members) place(row);
    if (ordered.every((row, i) => row === members[i])) continue;
    out ??= [...rows];
    indexes.forEach((index, i) => (out![index] = ordered[i]!));
  }
  return out ?? rows;
}
