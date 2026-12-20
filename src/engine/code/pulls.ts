/**
 * A chat's pull requests, from the engine's row of the chat: its links, which stack on which, their state and checks.
 * Read only: nothing here writes to the host.
 */
import type { PullRequestCheck } from "../ported/pullRequestChecks";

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

/** `record`: the chat's row (`shell.records[threadId]`), or its own thread record. */
export function chatPulls(_record: unknown): ChatPulls {
  throw new Error("chatPulls is not written yet");
}

export interface ChecksSummary {
  state: "passing" | "failing" | "pending" | null;
  failing: PullRequestCheck[];
  pending: PullRequestCheck[];
  needsApproval: PullRequestCheck[];
  passed: PullRequestCheck[];
}

export function checksSummary(_checks: readonly PullRequestCheck[]): ChecksSummary {
  throw new Error("checksSummary is not written yet");
}
