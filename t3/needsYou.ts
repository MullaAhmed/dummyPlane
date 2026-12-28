// The chat list says what the chat's card says: a chat that waits for the person, or whose last turn failed, keeps its mark
// and its full strength until that is settled, seen or not. The page let a failure go once the chat was opened, and drew
// an approval like a chat already read. Read by the patches of threadStatus.ts, threadShell.ts, Sidebar.logic.ts,
// Sidebar.tsx, SidebarThreadRow.tsx and ArchivedThreadsPanel.tsx, through the bridge.

/** What the page's rows know of a chat's last turn, and whether the person settled the chat. */
interface Row {
  latestRun?: { status?: string } | null;
  settledOverride?: string | null;
}

/** The last turn failed and nothing came after: the card says Failed. A chat the person settled is done with. */
export const stillFailed = (row: Row): boolean => row.latestRun?.status === "failed" && row.settledOverride !== "settled";

/** What a row says, from what it would say of a chat not looked at: a failure stays, of a chat not settled. */
export function rowStatus<T extends string>(status: T, row: Row): T | "failed" {
  return status === "ready" && stillFailed(row) ? "failed" : status;
}

const NEEDS = new Set(["approval", "input", "request", "failed"]);

/** Whether a row of this status needs the person: it never steps back. */
export const needsYou = (status: string): boolean => NEEDS.has(status);

/**
 * The threads that wait for the person by the app's word alone: a question of the Library or the setup, a sign-in, a report that it is blocked, a question the
 * last reply ends on, a plan that is ready. The engine knows nothing of these, and the card says Waiting. The same list while it says the same.
 */
export function waitsHeard() {
  let last: readonly string[] = [];
  return (agents: Iterable<{ threadId: string; waiting?: string; asks?: unknown; blocked?: unknown; plan?: true }>): readonly string[] => {
    const next = [...agents].filter((agent) => agent.waiting !== undefined || agent.asks !== undefined || agent.blocked !== undefined || agent.plan === true).map((agent) => agent.threadId).sort();
    if (next.length !== last.length || next.some((id, i) => id !== last[i])) last = next;
    return last;
  };
}
