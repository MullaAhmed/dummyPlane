/**
 * What a chat changed: one turn's or all of it, as the engine's diff answer says, and the list of turns from the
 * checkpoints the chat already holds.
 */
import type { ChatState } from "../reducer";
import type { TurnDiffTreeNode } from "../ported/turnDiffTree";
import type { Patch } from "./patch";

/** One folder's changes: the files in the order to review them, and as a tree. */
export interface ChangeSet extends Patch {
  tree: TurnDiffTreeNode[];
}

export interface Changes extends ChangeSet {
  /** Folders the chat reaches with a Git history of their own; their paths are relative to each. */
  repositories: (ChangeSet & { name: string; relativePath: string })[];
}

/** `result`: what `orchestration.getTurnDiff` or `getFullThreadDiff` answered. */
export function changesOf(_result: unknown): Changes {
  throw new Error("changesOf is not written yet");
}

export interface Turn {
  /** The number the diff calls name it by: its run's. Rises by gaps after a rewind. */
  turn: number;
  runId: string;
  status: "ready" | "missing" | "error";
  /** `kind` is the engine's, which says "modified" for every file: the turn's diff says added or deleted. */
  files: { path: string; kind: string; additions: number; deletions: number }[];
  /** More than `files.length` when the engine sent only the first ones. */
  fileCount: number;
  assistantMessageId: string | null;
  completedAt: string;
}

/** The chat's turns, oldest first. A rewound one is not among them. */
export function turnsOf(_chat: Pick<ChatState, "records" | "entries">): Turn[] {
  throw new Error("turnsOf is not written yet");
}
