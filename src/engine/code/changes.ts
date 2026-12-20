/**
 * What a chat changed: one turn's or all of it, as the engine's diff answer says, and the list of turns from the
 * checkpoints the chat already holds.
 */
import { orderDiffFilesForReview } from "../ported/diffFileOrder";
import { buildTurnDiffTree, type TurnDiffTreeNode } from "../ported/turnDiffTree";
import type { ChatState } from "../reducer";
import { splitPatch, type FileChange, type Patch } from "./patch";

/** One folder's changes: the files in the order to review them, and as a tree. */
export interface ChangeSet extends Patch {
  /** Folders and names in alphabetical order; `files` is in the order to review them. */
  tree: TurnDiffTreeNode[];
}

export interface Changes extends ChangeSet {
  /** Folders the chat reaches with a Git history of their own; their paths are relative to each. */
  repositories: (ChangeSet & { name: string; relativePath: string })[];
}

type Rec = Record<string, unknown>;
const rec = (value: unknown): Rec | undefined => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Rec) : undefined);
const str = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
const num = (value: unknown): number | undefined => (typeof value === "number" && Number.isFinite(value) ? value : undefined);
const list = (value: unknown): Rec[] => (Array.isArray(value) ? value.map(rec).filter((one): one is Rec => one !== undefined) : []);

/** A file's added and removed lines, which say what it imports and so what to read before it. */
const changed = (file: FileChange, sign: "+" | "-") => file.patch.split("\n").flatMap((line) => (line.startsWith(sign) ? [line.slice(1)] : []));

function changeSet(diff: unknown): ChangeSet {
  const { files, truncated } = splitPatch(str(diff) ?? "");
  const read = files.map((file) => ({ file, additionLines: changed(file, "+"), deletionLines: changed(file, "-") }));
  const ordered = orderDiffFilesForReview(read, (one) => one.file.path).map((one) => one.file);
  return { files: ordered, truncated, tree: buildTurnDiffTree(ordered) };
}

/** `result`: what `orchestration.getTurnDiff` or `getFullThreadDiff` answered. */
export function changesOf(result: unknown): Changes {
  const answer = rec(result);
  const repositories = list(answer?.repositories).map((one) => ({ name: str(one.name) ?? "", relativePath: str(one.relativePath) ?? "", ...changeSet(one.diff) }));
  return { ...changeSet(answer?.diff), repositories };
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
export function turnsOf(chat: Pick<ChatState, "records" | "entries">): Turn[] {
  // The entries are in order: the last reply set for a run is its last.
  const replies = new Map<number, string>();
  for (const entry of chat.entries) if (entry.kind === "message" && entry.role === "assistant") replies.set(entry.run, entry.id);
  const turns = Object.values(chat.records.checkpoints).flatMap((checkpoint): Turn[] => {
    const turn = num(checkpoint.appRunOrdinal);
    const runId = str(checkpoint.runId);
    const { status } = checkpoint;
    // A baseline and a repository's own checkpoint close no turn; a rewind leaves the undone ones `stale`.
    if (turn === undefined || runId === undefined || (status !== "ready" && status !== "missing" && status !== "error")) return [];
    const files = list(checkpoint.files).map((file) => ({ path: str(file.path) ?? "", kind: str(file.kind) ?? "", additions: num(file.additions) ?? 0, deletions: num(file.deletions) ?? 0 }));
    const fileCount = num(rec(checkpoint.filesTotal)?.count) ?? files.length;
    return [{ turn, runId, status, files, fileCount, assistantMessageId: replies.get(turn) ?? null, completedAt: str(checkpoint.capturedAt) ?? "" }];
  });
  return turns.sort((a, b) => a.turn - b.turn);
}

/** The turn a checkpoint closes, as a rewind's target names it: 0 for the chat's start. */
export function turnAt(chat: Pick<ChatState, "records">, checkpointId: string): number {
  return num(chat.records.checkpoints[checkpointId]?.appRunOrdinal) ?? 0;
}
