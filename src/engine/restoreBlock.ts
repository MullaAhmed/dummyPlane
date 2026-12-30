/**
 * Whether the engine would refuse to put a chat's files back, asked before either view offers it: its own rule (t3
 * 0.1.16, `orchestrationV2.isCheckpointRestoreIsolated`). It refuses while another chat that is not deleted, an archived
 * one too, works in a folder that holds this chat's worktree, stands in it, or is it; this chat's own sub-agents that
 * have finished aside. dummyPlane's worktrees stand in the project by default, so one chat in the project's folder is
 * enough. The engine also looks at what the app cannot see (a side chat that touched nothing, a session still open):
 * where it refuses all the same, its refusal is said in the app's words (`./errorKinds.ts`) and nothing has changed.
 */
import { folderKey } from "./clientRoots";
import { archiveRead, everyRow, loadArchive } from "./manage/live";
import { shellStore } from "./roster";

type Raw = Readonly<Record<string, unknown>>;
type Projects = Readonly<Record<string, { workspaceRoot?: unknown }>>;

const text = (value: unknown): string | null => (typeof value === "string" && value !== "" ? value : null);
const lineageOf = (row: Raw | undefined) => (row?.lineage ?? {}) as Raw;
/** `inner` is `outer`, or stands in it. */
const holds = (outer: string, inner: string) => inner === outer || inner.startsWith(`${outer}/`);

/** Whether `row` is a sub-agent of `threadId`, or of one of its sub-agents. */
function ownSubagent(row: Raw, threadId: string, rows: Readonly<Record<string, Raw>>): boolean {
  const seen = new Set<unknown>();
  for (let at: Raw | undefined = row; at && !seen.has(at.id); ) {
    seen.add(at.id);
    const { relationshipToParent, parentThreadId } = lineageOf(at);
    if (relationshipToParent !== "subagent" || typeof parentThreadId !== "string") return false;
    if (parentThreadId === threadId) return true;
    at = rows[parentThreadId];
  }
  return false;
}

/** Whether another chat of `rows` keeps the engine from putting back the files of `threadId`, a chat with a worktree. */
export function sharesFolder(threadId: string, rows: Readonly<Record<string, Raw>>, projects: Projects): boolean {
  const worktree = text(rows[threadId]?.worktreePath);
  if (!worktree) return false;
  const own = folderKey(worktree);
  return Object.entries(rows).some(([id, row]) => {
    if (id === threadId || row.deletedAt) return false;
    const theirs = text(row.worktreePath);
    if (theirs && folderKey(theirs) === own && !row.activeRunId && ownSubagent(row, threadId, rows)) return false;
    // One with no worktree works in its project's folder; with no project known, the engine takes it to be in the way.
    const folder = theirs ?? text(projects[text(row.projectId) ?? ""]?.workspaceRoot);
    if (!folder) return true;
    const key = folderKey(folder);
    return holds(own, key) || holds(key, own);
  });
}

let reading: Promise<void> | null = null;

/** The archive read, once; asked again after a failure. */
export function readForRestore(): Promise<void> {
  if (archiveRead()) return Promise.resolve();
  reading ??= loadArchive()
    .catch((error: unknown) => console.warn("the archive could not be read", error))
    .finally(() => (reading = null));
  return reading;
}

/**
 * Why the files of chat `threadId` cannot be put back: another chat is in the way, or the archive is not read yet (it is
 * asked for then), when nothing is offered and no reason given. Null where the engine would do it, and for a chat with no
 * worktree, which is offered nothing anyway.
 */
export function restoreBlockOf(threadId: string): "shared" | "unread" | null {
  const { records, projects } = shellStore.getState().shell;
  if (!text(records[threadId]?.worktreePath)) return null;
  if (!archiveRead()) {
    void readForRestore();
    return "unread";
  }
  return sharesFolder(threadId, everyRow(), projects) ? "shared" : null;
}
