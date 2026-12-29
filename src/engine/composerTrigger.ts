/*
 * Code from upstream v0.1.16, packages/shared/src/composerTrigger.ts, cut down for dummyPlane.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */

/**
 * Which menu the word at the cursor opens in the message field: files (`@`), commands (`/`) or skills (`$`, or another
 * currency sign). Runs on every key press: it reads the one word only, and no pattern here backtracks over it twice.
 */

export interface Trigger {
  kind: "file" | "command" | "skill";
  /** What is typed after the sign, up to the cursor. */
  query: string;
  /** The text a choice replaces: from the sign to the cursor. */
  from: number;
  to: number;
}

/** Full-width and Arabic punctuation: languages that write no space around a word write a sign right after these. */
const MARK = String.raw`(?=[\u3000-\u303F\uFF00-\uFFEF\u060C\u061B\u061F\u06D4])[\p{P}\p{S}]`;
const SKILL = new RegExp(String.raw`(?:^|(?<=${MARK}))\p{Sc}((?:(?!${MARK})\S)*)$`, "u");
const FILE = new RegExp(String.raw`(?:^|(?<=${MARK}))@((?:(?!${MARK}@)\S)*)$`, "u");

// News writes millions, billions and trillions as `$40mn`, `£1.2bn` and `$3tn`.
const AMOUNT = String.raw`[0-9][0-9,._]*(?:[kK]|[mMbBtT]n?|[eE][0-9]+)?`;
const MONEY = new RegExp(String.raw`^\.?${AMOUNT}(?:[-–]\p{Sc}?(?:${AMOUNT})?)?(?:\+[A-Za-z]*|%)?(?:\/(?:[0-9]+(?:\.[0-9]+)?)?[A-Za-z]*)*$`, "u");
/** The punctuation a sentence may put after an amount. */
const AFTER_AMOUNT = `.,;:!?)*~"'«“‘‹’”»›…`;

/** `$5`, `€9.99`, `$20/month`, `($5)`. The punctuation is cut by hand: as part of the pattern it backtracks. */
function isMoney(query: string): boolean {
  let end = query.length;
  while (end > 0 && AFTER_AMOUNT.includes(query[end - 1])) end -= 1;
  return MONEY.test(query.slice(0, end));
}

/** `@table.tsx:266-271` already names its lines: there is no file left to look for. */
const NAMES_LINES = /[^:]:\d+(?:-\d+)?[^\w/\\]*$/u;

/** A second slash makes the whole word a path, even with the cursor before it. */
function isPath(text: string, start: number, cursor: number): boolean {
  let end = cursor;
  while (end < text.length && !/\s/.test(text[end])) end += 1;
  return /[/\\]/.test(text.slice(start + 1, end));
}

/** Null for a path, an amount of money, a sign inside a word, a file already named with its lines, or a finished word. */
export function triggerAt(text: string, cursor: number): Trigger | null {
  const to = Math.max(0, Math.min(text.length, cursor));
  let start = to;
  while (start > 0 && !/\s/.test(text[start - 1])) start -= 1;
  const word = text.slice(start, to);
  const found = (kind: Trigger["kind"], at: number, query: string): Trigger => ({ kind, query, from: start + at, to });

  if (word.startsWith("/")) return isPath(text, start, to) ? null : found("command", 0, word.slice(1));
  const skill = SKILL.exec(word);
  if (skill) return isMoney(skill[1]) ? null : found("skill", skill.index, skill[1]);
  const file = FILE.exec(word);
  return file && !NAMES_LINES.test(file[1]) ? found("file", file.index, file[1]) : null;
}
