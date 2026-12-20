/**
 * The engine's reads behind a chat's changes and pull requests. Reads only: nothing here writes to a repository or to
 * its host. A failed read is an answer with its reason, never a throw.
 */
import { EngineCallError, messageOf, type EngineConnection } from "../connection";
import type { PullRequestChecks, PullRequestDetail } from "../ported/pullRequestChecks";
import { changesOf, type Changes } from "./changes";
import type { PullRef, PullStack } from "./pulls";
import { restoreList, type RestoreList } from "./restore";

export type Read<T> = { ok: true; value: T } | { ok: false; message: string; reason?: string };

type Connection = EngineConnection | null;

type Rec = Record<string, unknown>;
const rec = (value: unknown): Rec | undefined => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Rec) : undefined);

/** The engine's own name for a refusal (`provider-unsupported`, a failure's tag), when it gave one. */
function reasonOf(error: unknown): string | undefined {
  const cause = error instanceof EngineCallError && Array.isArray(error.cause) ? error.cause : [];
  for (const part of cause) {
    const failure = rec(rec(part)?.error);
    const reason = failure?.reason ?? failure?._tag;
    if (typeof reason === "string") return reason;
  }
  return undefined;
}

async function read<T>(connection: Connection, tag: string, payload: object, as: (value: unknown) => T): Promise<Read<T>> {
  if (!connection) return { ok: false, message: "The engine is not connected", reason: "not-connected" };
  try {
    return { ok: true, value: as(await connection.call(tag, payload)) };
  } catch (error) {
    const reason = reasonOf(error);
    return { ok: false, message: messageOf(error), ...(reason ? { reason } : {}) };
  }
}

/** What turns `from` to `to` changed. */
const between = (connection: Connection, threadId: string, from: number, to: number, ignoreWhitespace: boolean) =>
  read(connection, "orchestration.getTurnDiff", { threadId, fromTurnCount: from, toTurnCount: to, ignoreWhitespace }, changesOf);

/** One turn's changes, `turn` as `turnsOf` numbers it. */
export function readTurnChanges(connection: Connection, { threadId, turn, ignoreWhitespace }: { threadId: string; turn: number; ignoreWhitespace: boolean }): Promise<Read<Changes>> {
  // From the number before even where a rewind left no such turn: the engine then takes the snapshot before this one.
  return between(connection, threadId, turn - 1, turn, ignoreWhitespace);
}

/** All the chat changed up to turn `toTurn`, the latest for all of it. */
export function readAllChanges(connection: Connection, { threadId, toTurn, ignoreWhitespace }: { threadId: string; toTurn: number; ignoreWhitespace: boolean }): Promise<Read<Changes>> {
  return read(connection, "orchestration.getFullThreadDiff", { threadId, toTurnCount: toTurn, ignoreWhitespace }, changesOf);
}

/**
 * What restoring the files to the end of turn `toTurn` (0: the chat's start) would touch; `latestTurn` is the last of
 * `turnsOf`. Spaces count here: a file changed only in them is restored like any other.
 */
export async function readRestoreList(
  connection: Connection,
  { threadId, worktreePath, toTurn, latestTurn }: { threadId: string; worktreePath: string | null; toTurn: number; latestTurn: number },
): Promise<Read<RestoreList>> {
  // The engine refuses to restore files in a folder a chat does not have to itself.
  if (!worktreePath) return { ok: false, message: "Files can only be restored in a chat with its own worktree", reason: "no-worktree" };
  const [before, since, uncommitted] = await Promise.all([
    toTurn > 0 ? readAllChanges(connection, { threadId, toTurn, ignoreWhitespace: false }) : null,
    latestTurn > toTurn ? between(connection, threadId, toTurn, latestTurn, false) : null,
    read(connection, "review.getDiffPreview", { cwd: worktreePath, sourceKind: "working-tree", metadataOnly: true, ignoreWhitespace: false }, (value) => value),
  ]);
  // A list missing a part would say too little is lost: all of it, or why not.
  if (before && !before.ok) return before;
  if (since && !since.ok) return since;
  if (!uncommitted.ok) return uncommitted;
  return { ok: true, value: restoreList({ before: before?.value ?? null, since: since?.value ?? null, uncommitted: uncommitted.value }) };
}

export const readPullDetail = (connection: Connection, ref: PullRef) => read(connection, "pullRequests.detail", ref, (value) => value as PullRequestDetail);

/** Null when the host reports none. Newer ones join a detail with `resolvePullRequestDetailChecks`. */
export const readPullChecks = (connection: Connection, ref: PullRef) => read(connection, "pullRequests.checks", ref, (value) => (value ?? null) as PullRequestChecks | null);

export const readPullStack = (connection: Connection, ref: PullRef) => read(connection, "pullRequests.stack", ref, (value) => (value ?? null) as PullStack | null);
