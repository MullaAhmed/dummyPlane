import { call } from "./invoke";

/** A saved Claude conversation of the default account. Mirrors Rust's `ClaudeSession`. */
export interface ClaudeSession {
  id: string;
  /** The folder it was started in, as its transcript says. */
  cwd?: string;
  /** Its first message of the person's, on one line, cut. */
  first?: string;
  modifiedMs: number;
  size: number;
  /** Started by an engine (`"entrypoint":"t3-code"`): a chat's own session, never a terminal's. */
  engine?: boolean;
}

/** Makes the transcript of session `sessionId` recent again, as Claude's own `--resume` does. False: none found. */
export const claudeSessionTouch = (sessionId: string) => call<boolean>("claude_session_touch", { sessionId });

/** Whether a running `claude` holds session `sessionId`. */
export const claudeSessionLive = (sessionId: string) => call<boolean>("claude_session_live", { sessionId });

/** Session `sessionId`: its folder, its first message, whether an engine started it; null when no transcript of it is found. */
export const claudeSessionInfo = (sessionId: string) => call<ClaudeSession | null>("claude_session_info", { sessionId });

/** What session `sessionId` says from `since` (ISO) on: a terminal view's turns, their times and words. Null: no transcript. */
export interface SessionTurns {
  turns: number;
  from: string | null;
  to: string | null;
  text: string;
}
export const claudeSessionTurns = (sessionId: string, since: string) => call<SessionTurns | null>("claude_session_turns", { sessionId, since });

/** The conversation the Claude in terminal `nodeId` runs now, as its session record says; null when it says none. */
export const claudeTerminalSession = (nodeId: string) => call<string | null>("claude_terminal_session", { nodeId });

/** The saved sessions: of `cwd` when given, holding all `words` when given, newest first. */
export const claudeSessionsList = (query: { cwd?: string; words?: string; limit?: number; engines?: boolean } = {}) =>
  call<ClaudeSession[]>("claude_sessions_list", { cwd: query.cwd ?? null, words: query.words ?? null, limit: query.limit ?? null, engines: query.engines ?? null });
