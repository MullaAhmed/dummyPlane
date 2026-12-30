import { AGENTS } from "@/agents/catalog";
import { errorKind, type ErrorKind } from "@/engine/errorKinds";
import { messages } from "@/i18n";
import { chatMessages } from "./messages";

/** An error the app knows, in plain words: what happened, and what the person can do. Its raw words stay a press away. */
export interface PlainError {
  title: string;
  next: string;
}

/** Null for an error the app does not know: it is shown in its own words, never behind a vague sentence. */
export function plainError(raw: string): PlainError | null {
  const kind = errorKind(raw);
  return kind && errorWords()[kind];
}

/** What each kind of error is called, and what to do about it. */
export function errorWords(): Record<ErrorKind, PlainError> {
  const t = messages(chatMessages).plainErrors;
  const cli = AGENTS.claude.label;
  return { unreached: t.unreached, notFound: t.notFound(cli), notStarted: t.notStarted(cli), notSignedIn: t.notSignedIn(cli), model: t.model, busy: t.busy, restoreRefused: t.restoreRefused };
}
