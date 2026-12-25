import { AGENTS } from "@/agents/catalog";
import { messages } from "@/i18n";
import { chatMessages } from "./messages";

/** An error the app knows, in plain words: what happened, and what the person can do. Its raw words stay a press away. */
export interface PlainError {
  title: string;
  next: string;
}

/** The link to the engine: `src/engine/client.ts`, and the browser's own words under it. */
const UNREACHED = /^(?:ticket request failed: |ticket reply |The engine's (?:WebSocket|connection) |The engine did not answer in time)/;
/** The agent's program is not on this PC: Node's words, and those of the agent's own kit. */
const NOT_FOUND = /\bspawn (?:"?[^\n"]*[\\/])?claude(?:\.\w+)?"? ENOENT\b|\(`claude`\) was not found on PATH|\bClaude Code (?:native binary|executable) not found\b/i;

/** A turn whose agent did not start: all the engine says of it (t3 0.1.16), the reason being in its own log. */
const NOT_STARTED = /^The provider could not start this turn\b/;

/**
 * The agent's program has no sign-in: its own words send the person to \`/login\`, which a chat cannot run. Only those
 * words, or "Not logged in" opening the line: a tool's own "you are not logged in to …" keeps its words.
 */
const NOT_SIGNED_IN = /\brun \/login(?![\w/-]|\.\w)|^(?:Claude(?: Code)? is )?not logged in(?=\s*(?:[·.:,]|$))/i;

/** Null for an error the app does not know: it is shown in its own words, never behind a vague sentence. */
export function plainError(raw: string): PlainError | null {
  const t = messages(chatMessages).plainErrors;
  if (UNREACHED.test(raw)) return t.unreached;
  if (NOT_FOUND.test(raw)) return t.notFound(AGENTS.claude.label);
  if (NOT_STARTED.test(raw)) return t.notStarted(AGENTS.claude.label);
  if (NOT_SIGNED_IN.test(raw)) return t.notSignedIn(AGENTS.claude.label);
  return null;
}
