/**
 * The engine's reads behind a chat's changes and pull requests. Reads only: nothing here writes to a repository or to
 * its host. A failed read is an answer with its reason, never a throw.
 */
import type { EngineConnection } from "../connection";
import type { PullRequestChecks, PullRequestDetail } from "../ported/pullRequestChecks";
import type { Changes } from "./changes";
import type { PullRef, PullStack } from "./pulls";
import type { RestoreList } from "./restore";

export type Read<T> = { ok: true; value: T } | { ok: false; message: string; reason?: string };

type Connection = EngineConnection | null;

export function readTurnChanges(_connection: Connection, _input: { threadId: string; turn: number; ignoreWhitespace: boolean }): Promise<Read<Changes>> {
  throw new Error("readTurnChanges is not written yet");
}

export function readAllChanges(_connection: Connection, _input: { threadId: string; toTurn: number; ignoreWhitespace: boolean }): Promise<Read<Changes>> {
  throw new Error("readAllChanges is not written yet");
}

export function readRestoreList(
  _connection: Connection,
  _input: { threadId: string; worktreePath: string | null; toTurn: number; latestTurn: number },
): Promise<Read<RestoreList>> {
  throw new Error("readRestoreList is not written yet");
}

export function readPullDetail(_connection: Connection, _ref: PullRef): Promise<Read<PullRequestDetail>> {
  throw new Error("readPullDetail is not written yet");
}

export function readPullChecks(_connection: Connection, _ref: PullRef): Promise<Read<PullRequestChecks | null>> {
  throw new Error("readPullChecks is not written yet");
}

export function readPullStack(_connection: Connection, _ref: PullRef): Promise<Read<PullStack | null>> {
  throw new Error("readPullStack is not written yet");
}
