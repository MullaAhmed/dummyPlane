/** One chat of the list, read from the engine's whole row (`shell.records`, `shell.archived`). Times are the engine's ISO strings. */

export interface ChatGroup {
  id: string;
  name: string;
}

export interface ListChat {
  id: string;
  projectId: string;
  title: string;
  branch: string | null;
  /** `idle`, or the status of what works: the latest run's, or background activity's. */
  status: string;
  createdAt: string;
  updatedAt: string;
  latestRunId: string | null;
  runRequestedAt: string | null;
  runStartedAt: string | null;
  runCompletedAt: string | null;
  /** The last message the person wrote; `messagedAt` also moves on wakes and agents' messages. */
  userWroteAt: string | null;
  messagedAt: string | null;
  /** What it waits on the person for. */
  request: { kind: string; createdAt: string | null; blocking: boolean } | null;
  /** Background work the agent waits on holds it, though no run is under way. */
  held: boolean;
  /** Since when a background task waits on the person (a sign-in link). */
  askedAt: string | null;
  lastVisitedAt: string | null;
  opens: { openedAt: number; score: number; picks: readonly { query: string; at: number }[] } | null;
  pinnedAt: string | null;
  pinOrderKey: string | null;
  activeOrderKey: string | null;
  activeOrderAt: string | null;
  settled: boolean;
  settledAt: string | null;
  unsettledAt: string | null;
  snoozedAt: string | null;
  snoozedUntil: string | null;
  autoSettle: boolean;
  archivedAt: string | null;
  deletedAt: string | null;
  tags: readonly string[];
  group: ChatGroup | null;
  parentId: string | null;
  /** A sub-agent, a side chat or a workflow's step: seen inside its parent, never in the list. */
  inside: boolean;
  /** The chat that handed this task over: hidden with it. */
  delegatedFrom: string | null;
}

export function readChat(_raw: Readonly<Record<string, unknown>>): ListChat | null {
  throw new Error("readChat is not written yet");
}

/** A row that did not change keeps its object. */
export function chatsOf(_records: Readonly<Record<string, Readonly<Record<string, unknown>>>>): Record<string, ListChat> {
  throw new Error("chatsOf is not written yet");
}
