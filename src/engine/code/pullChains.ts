/*
 * Parts copied from upstream v0.1.16, packages/source-control-core/src/shared/threadPullRequests.ts and
 * packages/shared/src/threadPullRequests.ts, shortened: a link is named by its own host and repository.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
/** Which of a chat's pull requests stand on which, and which one the chat is about. */

export type PullState = "open" | "closed" | "merged";

export interface PullLink {
  host: string;
  repository: string;
  number: number;
  url: string;
  source: string;
  linkedAt: string;
  /** What the engine last read from the host; null before it did. */
  snapshot: {
    state: PullState;
    title: string;
    headBranch: string;
    baseBranch: string;
    isDraft: boolean;
    updatedAt: string | null;
    mergedAt?: string | null;
    closedAt?: string | null;
    checksState?: "passing" | "failing" | "pending" | null;
  } | null;
  /** A stack the host itself knows, layers bottom to top. */
  stack: { id: string; layers: readonly { number: number }[] } | null;
}

export interface PullChain {
  kind: "native" | "derived";
  layers: PullLink[];
  /** One per layer: 0 for the base. Siblings share a depth. */
  depths: number[];
}

export const keyOf = (link: Pick<PullLink, "host" | "repository" | "number">) => `${link.host.toLowerCase()}/${link.repository.toLowerCase()}#${link.number}`;

const time = (value: string | null | undefined) => Date.parse(value ?? "") || 0;
const updatedAt = (link: PullLink) => time(link.snapshot?.updatedAt ?? link.linkedAt);
const newest = (links: readonly PullLink[], read: (link: PullLink) => number) => Math.max(...links.map(read));
export const isOpen = (link: PullLink) => link.snapshot === null || link.snapshot.state === "open";

/** An unlinked member of a stack, or the branch's own pull request, stays as a mark so nothing brings it back. */
export const visible = (links: readonly PullLink[]) => links.filter((link) => link.source !== "stack-dismissed");

/** A pull request that landed on a branch before the one from that branch was linked is no layer on it. */
function landedBeforeLinked(link: PullLink, parent: PullLink): boolean {
  if (link.snapshot === null || link.snapshot.state === "open") return false;
  const landed = time(link.snapshot.mergedAt ?? link.snapshot.closedAt);
  const linked = time(parent.linkedAt);
  return landed > 0 && linked > 0 && landed < linked;
}

export function chainsOf(links: readonly PullLink[]): PullChain[] {
  const shown = visible(links);
  const chains: PullChain[] = [];
  const placed = new Set<string>();

  const native = new Map<string, PullLink[]>();
  for (const link of shown) {
    if (link.stack === null) continue;
    const key = `${link.host.toLowerCase()}/${link.repository.toLowerCase()}#stack:${link.stack.id}`;
    native.set(key, [...(native.get(key) ?? []), link]);
  }
  for (const members of native.values()) {
    // A saved snapshot can lag behind newer members of the same stack: the fullest order is taken.
    const numbers = new Set(members.map((member) => member.number));
    const covers = (layers: readonly { number: number }[]) => layers.filter((layer) => numbers.has(layer.number)).length;
    const [layers] = members.map((member) => member.stack?.layers ?? []).sort((a, b) => covers(b) - covers(a) || b.length - a.length);
    const order = new Map(layers.map((layer, index) => [layer.number, index]));
    members.sort((a, b) => (order.get(a.number) ?? layers.length) - (order.get(b.number) ?? layers.length));
    for (const member of members) placed.add(keyOf(member));
    chains.push({ kind: "native", layers: members, depths: members.map((_, index) => index) });
  }

  const rest = shown.filter((link) => !placed.has(keyOf(link)));
  const branch = (link: PullLink, name: string) => `${link.host.toLowerCase()}/${link.repository.toLowerCase()}:${name}`;
  // Two pull requests from one branch name no parent.
  const byHead = new Map<string, PullLink | null>();
  for (const link of rest) {
    if (link.snapshot === null) continue;
    const key = branch(link, link.snapshot.headBranch);
    byHead.set(key, byHead.has(key) ? null : link);
  }
  const parentOf = (link: PullLink) => {
    if (link.snapshot === null) return undefined;
    const parent = byHead.get(branch(link, link.snapshot.baseBranch));
    return parent == null || parent === link || landedBeforeLinked(link, parent) ? undefined : parent;
  };
  const children = new Map<string, PullLink[]>();
  for (const link of rest) {
    const parent = parentOf(link);
    if (parent) children.set(keyOf(parent), [...(children.get(keyOf(parent)) ?? []), link]);
  }
  for (const base of rest) {
    if (parentOf(base)) continue;
    const layers: PullLink[] = [];
    const depths: number[] = [];
    const pending = [{ link: base, depth: 0 }];
    for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
      const key = keyOf(next.link);
      // Two links of one identity would share a child list and go round for ever.
      if (placed.has(key)) continue;
      placed.add(key);
      layers.push(next.link);
      depths.push(next.depth);
      const above = children.get(key) ?? [];
      for (let index = above.length - 1; index >= 0; index--) pending.push({ link: above[index], depth: next.depth + 1 });
    }
    if (layers.length > 0) chains.push({ kind: "derived", layers, depths });
  }
  // A ring of branches has no base: each stands alone.
  for (const link of rest) if (!placed.has(keyOf(link))) chains.push({ kind: "derived", layers: [link], depths: [0] });
  return chains;
}

const fromTop = (chain: PullChain) =>
  chain.layers
    .map((link, index) => ({ link, index, depth: chain.depths[index] }))
    .sort((a, b) => b.depth - a.depth || b.index - a.index)
    .map((layer) => layer.link);

/** The pull request the chat is about now: the open one, the top of the open stack, else the one that changed last. */
export function currentOf(links: readonly PullLink[]): PullLink | null {
  const shown = visible(links);
  if (shown.length === 0) return null;
  const open = shown.filter(isOpen);
  if (open.length === 1) return open[0];
  const chains = chainsOf(links);
  if (open.length > 1) {
    const linked = (layers: PullLink[]) => newest(layers, (link) => time(link.linkedAt));
    const [top] = chains
      .map((chain) => fromTop(chain).filter(isOpen))
      .filter((layers) => layers.length > 0)
      .sort((a, b) => linked(b) - linked(a));
    return top[0];
  }
  if (chains.length === 1) return fromTop(chains[0])[0];
  return shown.reduce((latest, link) => (updatedAt(link) > updatedAt(latest) ? link : latest));
}

/** The chains as a list reads them: those with something open first, the one that changed last on top in each half. */
export function listOrder(chains: readonly PullChain[]): PullChain[] {
  const open = (chain: PullChain) => Number(chain.layers.some(isOpen));
  return [...chains].sort((a, b) => open(b) - open(a) || newest(b.layers, updatedAt) - newest(a.layers, updatedAt));
}
