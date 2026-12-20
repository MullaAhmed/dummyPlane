/*
 * Code from T3 Code v0.1.16, apps/web/src/components/chat/threadFind.ts (the count and the steps), for dummyPlane.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */

/**
 * Find in a chat: where the words asked for stand in its entries, read as they are shown rather than as they are
 * written, and the steps from one match to the next. The search runs on every key press: the Markdown is read with one
 * pass of each kind, no pattern going over the same text again and again.
 */
import type { ChatEntry } from "./reducer";

export interface FindMatch {
  entryId: string;
  /** Which match of that entry's text, from 0. */
  occurrence: number;
}

/** A link or an image, shown as its label. */
const LINK = /!?\[([^[\]]*)\]\([^()\s]*(?:\([^()\s]*\)[^()\s]*)*(?:\s+"[^"]*")?\)/g;
/** The marks a block starts with: quote, heading, list. */
const BLOCK_MARKS = /^\s*(?:(?:>|(?:#{1,6}|[-*+]|\d{1,9}[.)])(?=\s))\s*)*/;
const FENCE = /^\s*(`{3,}|~{3,})/;
const WORD = /[\p{L}\p{N}]/u;

/** `text` without the emphasis and strike marks that pair up; one left alone is shown, so it stays. */
function unmarked(text: string): string {
  const open: Record<string, { at: number; length: number }[]> = {};
  const cut = new Set<number>();
  const drop = (from: number, length: number) => {
    for (let at = from; at < from + length; at += 1) cut.add(at);
  };
  for (const match of text.matchAll(/\*+|_+|~{2,}/g)) {
    let at = match.index ?? 0;
    let { length } = match[0];
    const mark = match[0][0];
    const before = text.charAt(at - 1);
    const after = text.charAt(at + length);
    // `_` inside a word is part of a name (`my_file_name`), not a mark.
    const closes = /\S/.test(before) && !(mark === "_" && WORD.test(after));
    const opens = /\S/.test(after) && !(mark === "_" && WORD.test(before));
    const stack = open[mark] ?? (open[mark] = []);
    while (closes && length > 0 && stack.length > 0) {
      const opener = stack[stack.length - 1];
      const paired = Math.min(opener.length, length);
      opener.length -= paired;
      drop(opener.at + opener.length, paired);
      drop(at, paired);
      at += paired;
      length -= paired;
      if (opener.length === 0) stack.pop();
    }
    if (opens && length > 0) stack.push({ at, length });
  }
  return cut.size === 0 ? text : text.split("").filter((_, at) => !cut.has(at)).join("");
}

/** A paragraph as shown. Code and escaped signs are set aside first: what looks like a mark in them is text. */
function inline(text: string): string {
  // Where the backtick runs of each length start, so a span's end is found without reading on for it each time.
  const runs = new Map<number, { starts: number[]; next: number }>();
  for (const match of text.matchAll(/`+/g)) {
    const of = runs.get(match[0].length) ?? { starts: [], next: 0 };
    of.starts.push(match.index ?? 0);
    runs.set(match[0].length, of);
  }
  const held: string[] = [];
  const token = /\\[!-/:-@[-`{-~]|`+/g;
  let bare = "";
  let from = 0;
  for (let match = token.exec(text); match; match = token.exec(text)) {
    const [mark] = match;
    let literal: string | undefined = mark[0] === "\\" ? mark[1] : undefined;
    let end = match.index + mark.length;
    const of = mark[0] === "`" ? runs.get(mark.length) : undefined;
    if (of) {
      while (of.next < of.starts.length && of.starts[of.next] <= match.index) of.next += 1;
      const close = of.starts[of.next];
      if (close !== undefined) {
        literal = text.slice(end, close);
        end = close + mark.length;
      }
    }
    if (literal === undefined) continue;
    bare += `${text.slice(from, match.index)}\u0000${held.push(literal) - 1}\u0000`;
    from = token.lastIndex = end;
  }
  bare += text.slice(from);
  return unmarked(bare.replace(LINK, "$1")).replace(/\u0000(\d+)\u0000/g, (_, index) => held[Number(index)] ?? "");
}

/** A reply's Markdown as the words on screen: a paragraph's lines run on, blocks stand apart, code is as written. */
function shown(markdown: string): string {
  const blocks: string[] = [];
  let paragraph: string[] = [];
  let fence = "";
  const flush = () => {
    if (paragraph.length > 0) blocks.push(inline(paragraph.join(" ")));
    paragraph = [];
  };
  for (const line of markdown.split("\n")) {
    const mark = FENCE.exec(line)?.[1];
    if (fence) {
      if (mark?.startsWith(fence) && line.trim() === mark) fence = "";
      else blocks.push(line);
    } else if (mark) {
      flush();
      fence = mark;
    } else {
      const text = line.replace(BLOCK_MARKS, "").trim();
      // A blank line, a list item or a heading ends the paragraph before it.
      if (!text || text.length < line.trim().length) flush();
      if (text) paragraph.push(text);
    }
  }
  flush();
  return blocks.join("\n");
}

/** What an entry reads as in the chat: the person's own words are shown as typed, a tool by its one-line label. */
function readable(entry: ChatEntry): string {
  if (entry.kind === "message") return entry.role === "user" ? entry.text : shown(entry.text);
  if (entry.kind === "notice") return entry.text;
  if (entry.kind === "request") return "";
  const file = entry.type === "file_change" ? entry.fileName?.split(/[\\/]/).pop() : undefined;
  return entry.title || file || entry.toolName || entry.input || "";
}

/**
 * Every match of `query`, case ignored, in the chat's order: in messages (a reply's Markdown marks and link targets left
 * out), in the titles of tool lines and in notices. A blank query matches nothing.
 */
export function findInChat(entries: readonly ChatEntry[], query: string): FindMatch[] {
  const wanted = query.toLowerCase();
  if (!wanted.trim()) return [];
  const found: FindMatch[] = [];
  for (const entry of entries) {
    const text = readable(entry).toLowerCase();
    let occurrence = 0;
    for (let at = text.indexOf(wanted); at >= 0; at = text.indexOf(wanted, at + wanted.length)) {
      found.push({ entryId: entry.id, occurrence });
      occurrence += 1;
    }
  }
  return found;
}

const clamp = (index: number, total: number) => Math.max(0, Math.min(Math.trunc(index) || 0, total - 1));

/** The match `by` steps from `index`, round both ends; 0 when there is none. */
export function stepMatch(index: number, total: number, by: 1 | -1): number {
  return total <= 0 ? 0 : (clamp(index, total) + by + total) % total;
}

/** "2/5" for the second of five, "0/0" with no match. An index past the last (the chat changed) reads as the last. */
export function matchCount(index: number, total: number): string {
  return total <= 0 ? "0/0" : `${clamp(index, total) + 1}/${total}`;
}
