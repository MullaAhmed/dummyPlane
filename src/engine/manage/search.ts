/*
 * Search over chats, messages and commands, to the cases of upstream v0.1.16's packages/shared/src/paletteSearch.ts
 * and packages/client-runtime/src/state/threadSearch.ts, written anew and smaller.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { scoreQueryMatch } from "../ported/searchRanking";
import type { ListChat } from "./chat";

export interface TextRange {
  start: number;
  end: number;
}

export interface ChatHit {
  chat: ListChat;
  score: number;
  ranges: TextRange[];
}

export interface AppCommand {
  id: string;
  title: string;
  keywords?: readonly string[];
}

export interface MessageHit {
  threadId: string;
  source: string;
  snippet: string;
  quality: number;
}

const DAY = 24 * 60 * 60_000;
const HALF_LIFE = 14 * DAY;
/** How well a word matches a place: whole, the start of a word, or inside one. */
const WHOLE = 1;
const START = 0.8;
const INSIDE = 0.3;

const plain = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[‘’]/g, "'").replace(/[“”]/g, '"');

/** `text` folded, and where each folded unit stands in the text as written. */
function fold(text: string) {
  let folded = "";
  const at: number[] = [];
  for (let index = 0; index < text.length; index += 1) {
    for (const unit of plain(text[index]).split("")) {
      folded += unit;
      at.push(index);
    }
  }
  return { folded, at };
}

const LETTER = /[\p{L}\p{N}\p{M}]/u;

/** A word starts here: after a space or a mark, at a capital of camel case, or where digits begin. */
function startsWord(text: string, index: number): boolean {
  const before = text[index - 1];
  const here = text[index];
  if (index === 0 || index >= text.length || !LETTER.test(before) || !LETTER.test(here)) return true;
  if (/\d/.test(here)) return !/\d/.test(before);
  if (!/\p{Lu}/u.test(here)) return false;
  return /\p{Ll}/u.test(before) || (/\p{Lu}/u.test(before) && /\p{Ll}/u.test(text[index + 1] ?? ""));
}

/** The best place of `word` (folded) in `text`; a word under three letters is not looked for inside others. */
function find(text: string, word: string): { quality: number; range: TextRange } | null {
  const { folded, at } = fold(text);
  let best: { quality: number; range: TextRange } | null = null;
  for (let from = folded.indexOf(word); word && from >= 0; from = folded.indexOf(word, from + 1)) {
    const start = at[from];
    let end = at[from + word.length - 1] + 1;
    while (/\p{M}/u.test(text[end] ?? "")) end += 1;
    const atStart = startsWord(text, start) || !LETTER.test(word[0]);
    const quality = atStart ? (startsWord(text, end) ? WHOLE : START) : word.length >= 3 ? INSIDE : 0;
    if (quality > (best?.quality ?? 0)) best = { quality, range: { start, end } };
  }
  return best;
}

const spaced = (text: string) => plain(text).replace(/\s+/g, " ").trim();

/** A query in double quotes is one phrase of whole words; else each word is looked for by itself. */
function termsOf(query: string): { words: string[]; phrase: boolean } {
  const wanted = spaced(query);
  const phrase = /^"(.+)"$/.exec(wanted)?.[1];
  return phrase ? { words: [phrase.trim()], phrase: true } : { words: wanted.split(" ").filter(Boolean), phrase: false };
}

export function matchesTitle(title: string, query: string): boolean {
  const { words, phrase } = termsOf(query);
  const text = spaced(title);
  return words.every((word) => (phrase ? find(text, word)?.quality === WHOLE : text.includes(word)));
}

/** Where the query's words are, in the text as written. */
export function matchRanges(text: string, query: string): TextRange[] {
  return termsOf(query)
    .words.flatMap((word) => find(text, word)?.range ?? [])
    .sort((a, b) => a.start - b.start);
}

const listed = (chat: ListChat) => !chat.inside && chat.archivedAt === null && chat.deletedAt === null;

const activityAt = (chat: ListChat) =>
  Math.max(0, ...[chat.createdAt, chat.userWroteAt, chat.messagedAt, chat.runCompletedAt].map((iso) => (iso ? Date.parse(iso) || 0 : 0)));

const picked = (chat: ListChat, query: string) => (chat.opens?.picks.some((pick) => spaced(pick.query) === spaced(query)) ? 1 : 0);

/** How much a chat is used and how lately, under 4: what decides between equal matches. */
function use(chat: ListChat, now: number): number {
  const recent = (moment: number) => 0.5 ** (Math.max(0, now - moment) / HALF_LIFE);
  const opened = chat.opens ? (Math.min(chat.opens.score, 12) * recent(chat.opens.openedAt)) / 6 : 0;
  return recent(activityAt(chat)) + opened + (chat.pinnedAt ? 0.01 : 0) - (chat.settled ? 0.01 : 0);
}

/** Each word in the title or the project's name; those in neither, all in one other place. Null when they are not. */
function textMatch(chat: ListChat, words: string[], phrase: boolean, project: string): number | null {
  const inTitle = words.map((word) => find(chat.title, word)?.quality ?? 0);
  if (phrase) return inTitle[0] === WHOLE ? WHOLE : null;
  const inProject = words.map((word) => (find(project, word)?.quality ?? 0) / 2);
  const missing = words.filter((_word, at) => !inTitle[at] && !inProject[at]);
  const places = [chat.branch ?? "", chat.tags.join(" "), chat.group?.name ?? ""];
  if (missing.length > 0 && !places.some((place) => missing.every((word) => find(place, word)))) return null;
  return words.reduce((sum, _word, at) => sum + Math.max(inTitle[at], inProject[at], 0.2), 0) / (words.length || 1);
}

export function rankChats(chats: readonly ListChat[], query: string, now: number, projectName?: (chat: ListChat) => string): ChatHit[] {
  const { words, phrase } = termsOf(query);
  return chats
    .filter(listed)
    .flatMap((chat) => {
      const quality = words.length === 0 ? 0 : textMatch(chat, words, phrase, projectName?.(chat) ?? "");
      if (quality === null) return [];
      return { chat, score: picked(chat, query) * 1000 + quality * 100 + use(chat, now), ranges: matchRanges(chat.title, query) };
    })
    .sort((a, b) => b.score - a.score || a.chat.id.localeCompare(b.chat.id));
}

/** By name first, then by keyword; typed loosely ("nchat") a name still matches. */
export function rankCommands(commands: readonly AppCommand[], query: string): AppCommand[] {
  const wanted = spaced(query);
  if (!wanted) return [...commands];
  // Lower is better.
  const match = (value: string, after: number) => {
    const score = scoreQueryMatch({ value: spaced(value), query: wanted, exactBase: 0, prefixBase: 10, boundaryBase: 20, includesBase: 40, fuzzyBase: 100 });
    return score === null ? Number.POSITIVE_INFINITY : after + score;
  };
  return commands
    .map((command) => ({ command, best: Math.min(match(command.title, 0), ...(command.keywords ?? []).map((keyword) => match(keyword, 1000))) }))
    .filter(({ best }) => Number.isFinite(best))
    .sort((a, b) => a.best - b.best)
    .map(({ command }) => command);
}

export function rankMessages(hits: readonly MessageHit[], chats: Readonly<Record<string, ListChat>>, query: string, now: number): MessageHit[] {
  // What the person wrote outranks the agent saying the same.
  const weight = (hit: MessageHit) => picked(chats[hit.threadId], query) * 10 + hit.quality + (hit.source === "user" ? 0.15 : 0);
  return hits
    .filter((hit) => chats[hit.threadId] && listed(chats[hit.threadId]))
    .sort((a, b) => weight(b) - weight(a) || use(chats[b.threadId], now) - use(chats[a.threadId], now));
}

/** Everything at once; the group with the best match first. */
export function searchAll(input: {
  query: string;
  chats: Readonly<Record<string, ListChat>>;
  commands: readonly AppCommand[];
  messages: readonly MessageHit[];
  now: number;
  projectName?: (chat: ListChat) => string;
}): { chats: ChatHit[]; commands: AppCommand[]; messages: MessageHit[]; order: ("chats" | "commands" | "messages")[] } {
  const { query, now } = input;
  const chats = rankChats(Object.values(input.chats), query, now, input.projectName);
  const commands = rankCommands(input.commands, query);
  // A chat found by its title is not listed again for its messages.
  const titled = new Set(chats.map((hit) => hit.chat.id));
  const messages = rankMessages(
    input.messages.filter((hit) => !titled.has(hit.threadId)),
    input.chats,
    query,
    now,
  );
  const { words } = termsOf(query);
  const named = (title: string) => words.reduce((sum, word) => sum + (find(title, word)?.quality ?? 0.2), 0) / (words.length || 1);
  // On a tie: commands, then chats, then messages.
  const groups = [
    { group: "commands" as const, best: commands.length > 0 ? named(commands[0].title) : -1 },
    { group: "chats" as const, best: chats.length > 0 ? named(chats[0].chat.title) : -1 },
    { group: "messages" as const, best: messages.length > 0 ? messages[0].quality / 2 : -1 },
  ];
  const order = groups
    .filter((one) => one.best >= 0)
    .sort((a, b) => b.best - a.best)
    .map((one) => one.group);
  return { chats, commands, messages, order };
}
