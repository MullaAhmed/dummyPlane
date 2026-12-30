/**
 * What an error of a chat is, told by its words. One reading for the canvas card (`@/chat/plainError`) and for the page's
 * own Chat view (t3/bridge.ts, built from this file): it names the kind, each says it in the app's words. No import: the
 * page's build has none of the app's.
 */
export type ErrorKind = "unreached" | "notFound" | "notStarted" | "notSignedIn" | "model" | "busy" | "restoreRefused";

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

/** The model picked is refused to this account, or is no model: the CLI's own line of an answer of the model's service. */
const MODEL = /^API Error: 4\d\d\b[^\n]*\bmodel\b[^\n]*\bnot (?:available|found|exist|supported)\b|^There's an issue with the selected model\b/i;
/** The model's service is down or overloaded: nothing of the person's to put right. */
const BUSY = /^API Error: (?:5\d\d\b|Overloaded\b)/i;

/** Files not put back: another chat's folder is in the way (`./restoreBlock.ts` says it before; the engine knows more). */
const RESTORE_REFUSED = /\bFile restore requires an isolated worktree\b/;

/** Null for one the app does not know: it is shown in its own words. */
export function errorKind(raw: string): ErrorKind | null {
  if (UNREACHED.test(raw)) return "unreached";
  if (NOT_FOUND.test(raw)) return "notFound";
  if (NOT_STARTED.test(raw)) return "notStarted";
  if (NOT_SIGNED_IN.test(raw)) return "notSignedIn";
  if (MODEL.test(raw)) return "model";
  if (BUSY.test(raw)) return "busy";
  if (RESTORE_REFUSED.test(raw)) return "restoreRefused";
  return null;
}

const bare = (words: string) => words.replace(/\s+/g, " ").trim();

/** An agent's CLI writes what stopped it as a reply too, and the engine makes an error of it: the same words, twice. */
export const sameWords = (reply: string, error: string): boolean => bare(error) !== "" && bare(reply) === bare(error);
