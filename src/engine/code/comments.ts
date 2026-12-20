/*
 * Parts copied from T3 Code v0.1.16, apps/web/src/reviewCommentContext.ts and packages/shared/src/diffExcerpt.ts,
 * rewritten for dummyPlane's own diff rows.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
/**
 * A remark on lines of a diff, or of a file, that goes to the agent with the code it is about.
 */
import type { DiffLine } from "@/review/review";

export interface LineComment {
  id: string;
  path: string;
  of: "diff" | "file";
  /** The lines' numbers: `+2`, `-3 to -5` in a diff (by change), `L2 to L4` in a file. */
  range: string;
  /** What the person wrote; empty to quote the code alone. */
  note: string;
  /** Diff rows under their `@@` headers, or the file's own lines. */
  code: string;
  /** The first row it quoted, to find the nearest copy once the diff is read again. */
  at: number;
}

/** `from` and `to` are rows of `lines`, either way round. Null when they hold no line of code. */
export function commentOnDiff(_input: { id: string; path: string; lines: readonly DiffLine[]; from: number; to: number; note: string }): LineComment | null {
  throw new Error("commentOnDiff is not written yet");
}

export function commentOnFile(_input: { id: string; path: string; contents: string; startLine: number; endLine: number; note: string }): LineComment {
  throw new Error("commentOnFile is not written yet");
}

/** The rows a diff comment is about, in the same file's diff read again; null when its code is gone. */
export function followComment(_lines: readonly DiffLine[], _comment: LineComment): { from: number; to: number } | null {
  throw new Error("followComment is not written yet");
}

/** What the agent is sent. */
export function commentsMessage(_comments: readonly LineComment[]): string {
  throw new Error("commentsMessage is not written yet");
}
