// The chat list says what the chat's card says: a chat that waits for the person, or whose last turn failed, keeps its mark
// and its full strength until that is settled, seen or not. The page let a failure go once the chat was opened, and drew
// an approval like a chat already read. Read by the patches of threadStatus.ts, threadShell.ts, Sidebar.logic.ts,
// Sidebar.tsx, SidebarThreadRow.tsx and ArchivedThreadsPanel.tsx, through the bridge.

import type { DotState } from "../src/nodes/terminal/StatusDot";

/** The state words both views say, the app's own (`stateWords`, src/agents/messages.ts): the app sends them over the bridge. */
export interface StateWords {
  ready: string;
  working: string;
  waiting: string;
  failed: string;
}
export const STATE_WORDS: StateWords = { ready: "Ready", working: "Working", waiting: "Waiting", failed: "Failed" };

/** A chat's state as both views say it: the word, and the mark's shape (`StatusDot`). */
export interface Stand {
  word: string;
  dot: DotState;
}

/** The app's words that tell of now. Its words of a chat at rest (Ready, Done, Asleep, Stopped) may lag behind the page. */
const NOW: ReadonlySet<DotState> = new Set(["working", "waiting", "error"]);

/**
 * The one table: what a row of the page's list says of a chat, from the page's own status and the app's word for the
 * same chat (`said`: what the Agents panel and the card say, so Done only after a report). The page's status wins only
 * where the app has not heard yet, or has no word of this chat (a canvas not read). Null: the page says its own (its
 * connection's state, a usage limit).
 */
export function standOf(status: string, said: Stand | undefined, words: StateWords): Stand | null {
  const now = said && NOW.has(said.dot) ? said : undefined;
  switch (status) {
    case "approval":
    case "input":
    case "request":
      return now ?? { word: words.waiting, dot: "waiting" };
    case "failed":
      return now ?? { word: words.failed, dot: "error" };
    case "preparing":
    case "working":
      return now ?? { word: words.working, dot: "working" };
    // The page's own "waiting" is for another chat or for work behind it, not for the person.
    case "waiting":
      return said ?? { word: words.working, dot: "working" };
    case "ready":
      return said ?? { word: words.ready, dot: "idle" };
    case "limited":
      return now ?? null;
    default:
      return null;
  }
}

/**
 * The one dot at the start of a row, as the card's: the state's shape, whatever word stands at the right. The page's own
 * words (its connection's state, a usage limit) take the nearest of the card's shapes.
 */
export const dotOf = (status: string, said: Stand | undefined, words: StateWords): DotState => standOf(status, said, words)?.dot ?? (status === "limited" ? "waiting" : "starting");

/**
 * Whether a chat may fold away as finished (`./finished.ts`) hangs on this: the page's status, or what the app alone knows
 * of it now. A sub-agent whose run ended well and whose report says it failed is not at rest: its row says Failed.
 */
export const statusNow = (status: string, said: Stand | undefined): string => (status === "ready" && said && NOW.has(said.dot) ? said.dot : status);

/** The chats of which the app says so, as one string: it differs only when one comes or goes. */
export const nowKey = (agents: Iterable<{ threadId: string; said?: Stand }>): string =>
  [...agents].filter(({ said }) => said && NOW.has(said.dot)).map(({ threadId }) => threadId).sort().join(" ");

/** Only what asks for the person takes a colour, as on the card (`wordInk`, src/nodes/terminal/pill.ts). */
export const inkOf = (dot: DotState): string => (dot === "waiting" ? "text-warning-foreground" : dot === "error" ? "text-error-foreground" : "text-muted-foreground");

/** The classes that draw a state's mark (./parts.css): a row's dot, and beside the word where a list has no dot. */
export const markOf = (dot: DotState): string => `dp-state dp-state-${dot}`;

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
