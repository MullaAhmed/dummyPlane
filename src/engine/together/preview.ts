/*
 * Parts copied from T3 Code v0.1.16, packages/client-runtime/src/state/subagentDisplay.ts and subagentRuntime.ts,
 * changed: a cut is made between graphemes by `Intl.Segmenter`.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
/** A sub-agent's words as short plain text. */

export function detailPreview(_input: { status: string; result?: string | null; progress?: string | null }): string | null {
  throw new Error("detailPreview is not written yet");
}

export function cardPreview(_input: { status: string; result?: string | null; progress?: string | null }): string | null {
  throw new Error("cardPreview is not written yet");
}

export function displayTitle(_title: string | null, _prompt: string): string {
  throw new Error("displayTitle is not written yet");
}
