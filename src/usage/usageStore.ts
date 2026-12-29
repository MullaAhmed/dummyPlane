import { createStore, useStore } from "zustand";
import { onClaudeStatus, type StatusEvent } from "@/ipc/usage";
import { layLimits, nodeSession, readStatus, type Limits, type NodeAccount, type SessionUsage } from "./usage";

interface UsageState {
  /** Each Claude session of this run of the app, by its session id. */
  sessions: Record<string, SessionUsage>;
  /**
   * The plan's limits of each Claude account, by its opaque id ("" when unknown), as the latest status lines from it
   * gave them: after a `/login`, the new account's never merge with the old one's. Joined with the engine's (`./plans.ts`).
   */
  accountLimits: Record<string, Limits>;
  /** The account each terminal's Claude reported from last (`@/ipc/usage`), and the limits it reported last. */
  nodeAccounts: Record<string, TerminalAccount>;
  /** When each terminal last started Claude: what it reported before belongs to an earlier run. */
  launchedAt: Record<string, number>;
  apply: (event: StatusEvent, now: number) => void;
}

export interface TerminalAccount extends NodeAccount {
  /** The limits its process reported last, whatever the account: what it still holds until its next answer. */
  last: Limits | null;
}

/** What the status lines of dummyPlane's Claude sessions report; kept in memory. */
export const usageStore = createStore<UsageState>()((set) => ({
  sessions: {},
  accountLimits: {},
  nodeAccounts: {},
  launchedAt: {},
  apply: (event, now) => {
    const { session, limits } = readStatus(event.status, event.nodeId, now);
    if (!session) return;
    const known = usageStore.getState().sessions[session.sessionId];
    if (known?.before) session.before = known.before;
    else if (!known && resumedNodes.delete(event.nodeId)) {
      // The first report of a resumed launch: what it already holds was spent before dummyPlane opened it.
      session.before = { costUsd: session.costUsd, apiMs: session.apiMs, wallMs: session.wallMs, linesAdded: session.linesAdded, linesRemoved: session.linesRemoved };
    }
    const account = event.account ?? "";
    set((s) => {
      const node = s.nodeAccounts[event.nodeId];
      const laid = limits && layLimits(s.accountLimits[account] ?? null, limits, node?.last ?? null, s.launchedAt[event.nodeId] !== undefined);
      // After a `/login`, nothing until the new account's first answer: the old account's limits it repeats are left out.
      const any = laid && (laid.fiveHour || laid.sevenDay || laid.models.length);
      const accountLimits = any ? { ...s.accountLimits, [account]: laid } : s.accountLimits;
      const since = node && node.account !== account ? now : (node?.since ?? 0);
      const terminal: TerminalAccount = { account, at: now, since, last: limits ?? node?.last ?? null };
      return { sessions: { ...s.sessions, [session.sessionId]: session }, accountLimits, nodeAccounts: { ...s.nodeAccounts, [event.nodeId]: terminal } };
    });
  },
}));

/** Terminals launched with `--resume` or `--continue`, waiting for the first report of their session. */
const resumedNodes = new Set<string>();

/**
 * A Claude launch that picks a conversation up: its first report is the baseline. A heuristic, since a report
 * that comes after the first answer already includes some of this run's spending.
 */
export function markResumedLaunch(nodeId: string) {
  resumedNodes.add(nodeId);
}

/**
 * A terminal starts Claude (any mode): its earlier reports no longer say what it uses, and its new process holds no
 * limits of an account before.
 */
export function markLaunch(nodeId: string, now = Date.now()) {
  usageStore.setState((s) => {
    const node = s.nodeAccounts[nodeId];
    const nodeAccounts = node ? { ...s.nodeAccounts, [nodeId]: { ...node, last: null } } : s.nodeAccounts;
    return { launchedAt: { ...s.launchedAt, [nodeId]: now }, nodeAccounts };
  });
}

export function useUsage<T>(selector: (state: UsageState) => T): T {
  return useStore(usageStore, selector);
}

/** What the terminal's current run of Claude last reported; nothing before its first status line. */
export function useNodeSession(nodeId: string): SessionUsage | undefined {
  return useUsage((s) => nodeSession(s.sessions, nodeId, s.launchedAt[nodeId]));
}

/**
 * The folder the terminal's current run of Claude was launched in, as its status line says; null before its first
 * status line. A text, not the session: a panel that reads it doesn't render again at every status line.
 */
export function useNodeFolder(nodeId: string): string | null {
  return useUsage((s) => nodeSession(s.sessions, nodeId, s.launchedAt[nodeId])?.folder ?? null);
}

/** The folder the terminal's current run of Claude works in now, as its status line says; null before its first one, or when it says none. */
export function useNodeCwd(nodeId: string): string | null {
  return useUsage((s) => nodeSession(s.sessions, nodeId, s.launchedAt[nodeId])?.cwd ?? null);
}

/** For the app's whole life: every status line updates the usage. */
export async function installUsage() {
  await onClaudeStatus((event) => usageStore.getState().apply(event, Date.now()));
}
