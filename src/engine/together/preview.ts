/*
 * Parts copied from upstream v0.1.16, packages/client-runtime/src/state/subagentDisplay.ts and subagentRuntime.ts,
 * changed: a cut is made between graphemes by `Intl.Segmenter`.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
/// <reference lib="es2022.intl" />
/** A sub-agent's words as short plain text. */

const PREVIEW = 280;
const TITLE = 80;
const CHILD_TASK_ENDED = /^Child task ended with status\b/i;
const ENDED = new Set(["completed", "failed", "cancelled", "interrupted"]);

/** `text` when it is at most `limit` long, else its start cut between two graphemes, at `limit - room` or before. */
function cut(text: string, limit: number, room: number, mark: string): string {
  if (text.length <= limit) return text;
  let kept = "";
  for (const { segment } of new Intl.Segmenter().segment(text)) {
    if (kept.length + segment.length > limit - room) break;
    kept += segment;
  }
  return `${kept.trimEnd()}${mark}`;
}

interface Words {
  status: string;
  result?: string | null;
  progress?: string | null;
}

/** Its progress while it works, its result once done, the other when that one is empty. */
export function detailPreview({ status, result, progress }: Words): string | null {
  const [preferred, other] = ENDED.has(status) ? [result, progress] : [progress, result];
  const words = (preferred?.trim() || other?.trim() || "").replace(/\s+/g, " ");
  return cut(words, PREVIEW, 0, "…") || null;
}

/**
 * Markdown as the text it stands for, lines kept. Headings and bullets are read line by line, so this runs before
 * anything joins the lines.
 */
function markdownText(markdown: string): string {
  return (
    markdown
      .replace(/!?\[([^\]]+)\]\((?:\\.|[^\\()]|\((?:\\.|[^\\()])*\))*\)/g, "$1")
      .replace(/^[ \t]*[-*][ \t]+/gm, "")
      .replace(/^[ \t]{0,3}#{1,6}[ \t]+(?=\S)/gm, "")
      // Odd parts are code spans, where `*` and `_` are literal.
      .split(/(`[^`\n]+`)/)
      .map((part, index) =>
        index % 2 === 1
          ? part.slice(1, -1)
          : part
              .replace(/`/g, "")
              // Delimiters must hug words, which leaves globs, products and snake_case alone.
              .replace(/(?<![\w*\\/])(\*{2,3})(?=[^\s*/])([^\n]+?)(?<=[^\s*/])\1(?![\w*/])/g, "$2")
              .replace(/(?<![\w*\\/])([*_])(?=[\p{L}\p{N}"'(])([^*_\n]+?)(?<=[^\s*_/])\1(?![\w*/])/gu, "$2"),
      )
      .join("")
  );
}

/** The one line of a sub-agent's progress or result, as plain text; null for nothing, the engine's placeholder too. */
export function cardPreview({ status, result, progress }: Words): string | null {
  const preview = detailPreview({ status, result: result && markdownText(result), progress: progress && markdownText(progress) });
  return preview === null || CHILD_TASK_ENDED.test(preview) ? null : preview;
}

/** Its title as a person reads it, else the start of what it was asked. */
export function displayTitle(title: string | null, prompt: string): string {
  const named = title?.replace(/^Subagent:\s*/i, "").trim();
  if (!named) return cut(prompt.trim().split(/\r?\n/)[0], TITLE, 3, "...");
  // A path of the CLI's own names the task by its last part.
  const last = /^\/root\/(?:[^/]+\/)*([^/]+)\/?$/.exec(named)?.[1];
  const words = last?.replace(/[_\s]+/g, " ").trim();
  return words ? words.replace(/(^|\s)\S/g, (letter) => letter.toUpperCase()) : named;
}
