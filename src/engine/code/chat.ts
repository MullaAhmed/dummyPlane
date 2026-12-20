/**
 * Part 7 by node, which is what a screen holds: a chat's changes, its turns, its pull requests and what restoring its
 * files would touch. Reads only; `./calls.ts` sends them.
 */
import { nodesStore, terminalOf } from "@/store/nodes";
import { chatOf } from "../chatStore";
import { rewindable } from "../chatView";
import { engineLink } from "../link";
import { shellStore } from "../roster";
import { readAllChanges, readPullChecks, readPullDetail, readPullStack, readRestoreList, readTurnChanges, type Read } from "./calls";
import type { Changes } from "./changes";
import { turnAt, turnsOf } from "./changes";
import { chatPulls, type ChatPulls, type PullRef } from "./pulls";
import type { RestoreList } from "./restore";

const threadOf = (nodeId: string) => terminalOf(nodesStore.getState().nodes[nodeId])?.engine?.threadId ?? "";

const latestTurn = (nodeId: string) => turnsOf(chatOf(nodeId)).slice(-1)[0]?.turn ?? 0;

/** From the engine's list, which has every chat whether it was opened or not, else the open chat's own record. */
export const pullsOfChat = (nodeId: string): ChatPulls => chatPulls(shellStore.getState().shell.records[threadOf(nodeId)] ?? chatOf(nodeId).records.thread);

/** One turn's changes, `turn` as `turnsOf(chat)` numbers it. */
export const turnChangesOfChat = (nodeId: string, turn: number, ignoreWhitespace: boolean): Promise<Read<Changes>> =>
  readTurnChanges(engineLink.connection, { threadId: threadOf(nodeId), turn, ignoreWhitespace });

/** All the chat changed. */
export const allChangesOfChat = (nodeId: string, ignoreWhitespace: boolean): Promise<Read<Changes>> =>
  readAllChanges(engineLink.connection, { threadId: threadOf(nodeId), toTurn: latestTurn(nodeId), ignoreWhitespace });

/** What going back to before the message `messageId` with its files would touch. */
export async function restoreListOfChat(nodeId: string, messageId: string): Promise<Read<RestoreList>> {
  const chat = chatOf(nodeId);
  const target = rewindable(chat)[messageId];
  const at = chat.records.thread?.worktreePath;
  const worktreePath = typeof at === "string" ? at : null;
  // A chat with no worktree of its own restores nothing whatever its checkpoints: that is the reason to say, below.
  if (!target || (worktreePath !== null && !target.files)) return { ok: false, message: "The files of this message cannot be restored", reason: "no-checkpoint" };
  return readRestoreList(engineLink.connection, {
    threadId: threadOf(nodeId),
    worktreePath,
    toTurn: turnAt(chat, target.to.checkpointId),
    latestTurn: latestTurn(nodeId),
  });
}

export const pullDetail = (ref: PullRef) => readPullDetail(engineLink.connection, ref);
export const pullChecks = (ref: PullRef) => readPullChecks(engineLink.connection, ref);
export const pullStack = (ref: PullRef) => readPullStack(engineLink.connection, ref);
