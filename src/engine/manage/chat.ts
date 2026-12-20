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

type Raw = Readonly<Record<string, unknown>>;
const rec = (value: unknown): Raw | undefined => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Raw) : undefined);
const str = (value: unknown): string | null => (typeof value === "string" ? value : null);
const num = (value: unknown): number => (typeof value === "number" && Number.isFinite(value) ? value : 0);
const records = (value: unknown): Raw[] => (Array.isArray(value) ? value.map(rec).filter((one): one is Raw => one !== undefined) : []);

/** Work the agent waits for. A command or a monitor it left running (a dev server) holds nothing unless marked. */
const holds = (task: Raw) => task.awaited === true || task.kind === "subagent" || task.kind === "background_task";

function readOpens(value: unknown): ListChat["opens"] {
  const opens = rec(value);
  if (!opens) return null;
  const picks = records(opens.picks).map((pick) => ({ query: str(pick.query) ?? "", at: num(pick.at) }));
  return { openedAt: num(opens.openedAt), score: num(opens.score), picks };
}

export function readChat(raw: Raw): ListChat | null {
  const id = str(raw.id);
  if (!id) return null;
  const status = str(raw.status) ?? "idle";
  const lineage = rec(raw.lineage);
  const request = rec(raw.pendingRuntimeRequest);
  const group = rec(raw.group);
  const tasks = records(raw.pendingBackgroundTasks);
  const asked = tasks.filter((task) => task.needsUserAction === true).map((task) => str(task.needsUserActionAt) ?? "");
  return {
    id,
    projectId: str(raw.projectId) ?? "",
    title: str(raw.title) ?? "",
    branch: str(raw.branch),
    status: str(raw.activityRunStatus) ?? status,
    createdAt: str(raw.createdAt) ?? "",
    updatedAt: str(raw.updatedAt) ?? "",
    latestRunId: str(raw.latestRunId),
    runRequestedAt: str(raw.latestRunRequestedAt),
    runStartedAt: str(raw.latestRunStartedAt),
    runCompletedAt: str(raw.latestRunCompletedAt),
    userWroteAt: str(raw.latestUserAuthoredMessageAt),
    messagedAt: str(raw.latestUserMessageAt),
    request: request ? { kind: str(request.kind) ?? "", createdAt: str(request.createdAt), blocking: request.blocking !== false } : null,
    held: status !== "failed" && tasks.some(holds),
    askedAt: asked.sort().pop() ?? null,
    lastVisitedAt: str(raw.lastVisitedAt),
    opens: readOpens(raw.opens),
    pinnedAt: str(raw.pinnedAt),
    pinOrderKey: str(raw.pinOrderKey),
    activeOrderKey: str(raw.activeOrderKey),
    activeOrderAt: str(raw.activeOrderAt),
    settled: raw.settledOverride === "settled",
    settledAt: str(raw.settledAt),
    unsettledAt: str(raw.unsettledAt),
    snoozedAt: str(raw.snoozedAt),
    snoozedUntil: str(raw.snoozedUntil),
    autoSettle: str(raw.autoSettleDisabledAt) === null,
    archivedAt: str(raw.archivedAt),
    deletedAt: str(raw.deletedAt),
    tags: Array.isArray(raw.tags) ? raw.tags.filter((tag): tag is string => typeof tag === "string") : [],
    group: group && str(group.id) ? { id: str(group.id) ?? "", name: str(group.name) ?? "" } : null,
    parentId: str(lineage?.parentThreadId),
    inside: lineage?.relationshipToParent === "subagent" || lineage?.sideChat === true || lineage?.workflowStep === true,
    delegatedFrom: str(rec(raw.delegatedFrom)?.threadId),
  };
}

const read = new WeakMap<Raw, ListChat | null>();

/** A row that did not change keeps its object. */
export function chatsOf(rows: Readonly<Record<string, Raw>>): Record<string, ListChat> {
  const chats: Record<string, ListChat> = {};
  for (const raw of Object.values(rows)) {
    let chat = read.get(raw);
    if (chat === undefined) read.set(raw, (chat = readChat(raw)));
    if (chat) chats[chat.id] = chat;
  }
  return chats;
}
