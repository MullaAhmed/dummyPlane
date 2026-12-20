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

export function matchesTitle(_title: string, _query: string): boolean {
  throw new Error("matchesTitle is not written yet");
}

/** Where the query's words are, in the text as written. */
export function matchRanges(_text: string, _query: string): TextRange[] {
  throw new Error("matchRanges is not written yet");
}

export function rankChats(_chats: readonly ListChat[], _query: string, _now: number, _projectName?: (chat: ListChat) => string): ChatHit[] {
  throw new Error("rankChats is not written yet");
}

export function rankCommands(_commands: readonly AppCommand[], _query: string): AppCommand[] {
  throw new Error("rankCommands is not written yet");
}

export function rankMessages(_hits: readonly MessageHit[], _chats: Readonly<Record<string, ListChat>>, _query: string, _now: number): MessageHit[] {
  throw new Error("rankMessages is not written yet");
}

/** Everything at once; the group with the best match first. */
export function searchAll(_input: {
  query: string;
  chats: Readonly<Record<string, ListChat>>;
  commands: readonly AppCommand[];
  messages: readonly MessageHit[];
  now: number;
  projectName?: (chat: ListChat) => string;
}): { chats: ChatHit[]; commands: AppCommand[]; messages: MessageHit[]; order: ("chats" | "commands" | "messages")[] } {
  throw new Error("searchAll is not written yet");
}
