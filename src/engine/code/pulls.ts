/**
 * A chat's pull requests, from the engine's row of the chat: its links, which stack on which, their state and checks.
 * Read only: nothing here writes to the host.
 */
import type { PullRequestCheck } from "../ported/pullRequestChecks";
import { chainsOf, currentOf, isOpen, keyOf, listOrder, visible, type PullLink, type PullState } from "./pullChains";

/** What the engine's `pullRequests.*` reads take. */
export interface PullRef {
  projectId: string;
  host?: string;
  repository: string;
  number: number;
}

/** What `pullRequests.stack` answers: a stack the host itself knows, its layers bottom to top. */
export interface PullStack {
  id: string;
  number: number;
  url: string;
  base: string;
  layers: { number: number; title?: string; isDraft?: boolean; headBranch: string; state: "open" | "closed" | "merged" }[];
}

export interface ChatPull {
  ref: PullRef;
  url: string;
  /** Null, as `state` and `checks`, until the engine has read it from the host. */
  title: string | null;
  state: "open" | "draft" | "merged" | "closed" | null;
  checks: "passing" | "failing" | "pending" | null;
  branch: { head: string; base: string } | null;
  /** 0 for the bottom of its stack. */
  depth: number;
  /** Said on the first line of a stack. */
  stack: { kind: "native" | "derived"; size: number } | null;
}

export interface ChatPulls {
  /** Stacks together, bottom first; the one touched last on top, the finished ones under the open. */
  list: ChatPull[];
  /** The one the chat is about now. */
  current: ChatPull | null;
  /** For a chat in a list: `stack` is its height, `others` how many more there are beside `current`. */
  badge: { state: "open" | "draft" | "merged" | "closed"; stack: number | null; others: number } | null;
}

type Rec = Record<string, unknown>;
const rec = (value: unknown): Rec | undefined => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Rec) : undefined);
const str = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
const oneOf = <T extends string>(value: unknown, all: readonly T[]): T | null => all.find((one) => one === value) ?? null;

const STATES: readonly PullState[] = ["open", "closed", "merged"];
const CHECKS = ["passing", "failing", "pending"] as const;

function snapshotOf(value: unknown): PullLink["snapshot"] {
  const read = rec(value);
  const state = oneOf(read?.state, STATES);
  if (!read || !state) return null;
  return {
    state,
    title: str(read.title) ?? "",
    headBranch: str(read.headBranch) ?? "",
    baseBranch: str(read.baseBranch) ?? "",
    isDraft: read.isDraft === true,
    updatedAt: str(read.updatedAt) ?? null,
    mergedAt: str(read.mergedAt) ?? null,
    closedAt: str(read.closedAt) ?? null,
    checksState: oneOf(read.checksState, CHECKS),
  };
}

function linkOf(value: unknown): PullLink | null {
  const read = rec(value);
  const host = str(read?.host);
  const repository = str(read?.repository);
  const url = str(read?.url);
  if (!read || !host || !repository || !url || typeof read.number !== "number") return null;
  const stack = rec(read.stack);
  const layers = stack && Array.isArray(stack.layers) ? stack.layers.flatMap((layer) => (typeof rec(layer)?.number === "number" ? [{ number: rec(layer)?.number as number }] : [])) : null;
  return {
    host,
    repository,
    number: read.number,
    url,
    source: str(read.source) ?? "",
    linkedAt: str(read.linkedAt) ?? "",
    snapshot: snapshotOf(read.snapshot),
    stack: stack && layers && str(stack.id) ? { id: str(stack.id) as string, layers } : null,
  };
}

/** The pull request of the chat's own branch, when no link stands for it and it was not unlinked. */
function branchLink(value: unknown, links: readonly PullLink[]): (PullLink & { projectId: string }) | null {
  const read = rec(value);
  const url = str(read?.url);
  const repository = str(read?.repository);
  const projectId = str(read?.projectId);
  if (!read || !url || !repository || !projectId || typeof read.number !== "number") return null;
  let host: string;
  try {
    host = new URL(url).host;
  } catch {
    return null;
  }
  const link = { host, repository, number: read.number, url, projectId, source: "branch", linkedAt: "", snapshot: null, stack: null };
  return links.some((other) => other.url === url || keyOf(other) === keyOf(link)) ? null : link;
}

/** `record`: the chat's row (`shell.records[threadId]`), or its own thread record. */
export function chatPulls(record: unknown): ChatPulls {
  const chat = rec(record);
  const links = (Array.isArray(chat?.pullRequests) ? chat.pullRequests : []).flatMap((value) => linkOf(value) ?? []);
  const own = branchLink(chat?.branchPullRequest, links);
  const all: PullLink[] = own ? [...links, own] : links;
  const projectId = str(chat?.projectId) ?? "";
  const toPull = (link: PullLink, depth: number, stack: ChatPull["stack"]): ChatPull => ({
    ref: { projectId: link === own ? own.projectId : projectId, host: link.host, repository: link.repository, number: link.number },
    url: link.url,
    title: link.snapshot?.title ?? null,
    state: link.snapshot === null ? null : link.snapshot.state === "open" && link.snapshot.isDraft ? "draft" : link.snapshot.state,
    checks: link.snapshot?.checksState ?? null,
    branch: link.snapshot ? { head: link.snapshot.headBranch, base: link.snapshot.baseBranch } : null,
    depth,
    stack,
  });
  const chains = chainsOf(all);
  const list = listOrder(chains).flatMap((chain) =>
    chain.layers.map((link, index) => toPull(link, chain.depths[index], index === 0 && chain.layers.length > 1 ? { kind: chain.kind, size: chain.layers.length } : null)),
  );
  const about = currentOf(all);
  if (!about) return { list, current: null, badge: null };

  const shown = visible(all);
  // Not read yet counts as open.
  const state = shown.every((link) => isOpen(link) && link.snapshot?.isDraft === true)
    ? "draft"
    : shown.some(isOpen)
      ? "open"
      : shown.every((link) => link.snapshot?.state === "merged")
        ? "merged"
        : "closed";
  return {
    list,
    current: list.find((pull) => pull.url === about.url) ?? null,
    badge: { state, stack: shown.length > 1 && chains.length === 1 ? shown.length : null, others: shown.length - 1 },
  };
}

export interface ChecksSummary {
  state: "passing" | "failing" | "pending" | null;
  failing: PullRequestCheck[];
  pending: PullRequestCheck[];
  needsApproval: PullRequestCheck[];
  passed: PullRequestCheck[];
}

export function checksSummary(checks: readonly PullRequestCheck[]): ChecksSummary {
  // A placeholder stands for checks the host could not list: nothing waits on it and it passes nothing.
  const real = checks.filter((check) => !check.placeholder);
  const failing = real.filter((check) => check.status === "failure" || check.status === "cancelled");
  const pending = real.filter((check) => check.status === "pending");
  const needsApproval = checks.filter((check) => check.status === "action-required");
  const passed = real.filter((check) => check.status === "success");
  const state = failing.length > 0 ? "failing" : pending.length + needsApproval.length > 0 ? "pending" : passed.length > 0 ? "passing" : null;
  return { state, failing, pending, needsApproval, passed };
}
