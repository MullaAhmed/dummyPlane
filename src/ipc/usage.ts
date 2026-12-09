import { listen, type UnlistenFn } from "@tauri-apps/api/event";

/** What a Claude session's status line was given, as Claude Code sends it. */
export interface StatusEvent {
  nodeId: string;
  status: unknown;
  /**
   * The Claude account the terminal is logged in to now, an opaque id read from its `.claude.json` (Claude's status
   * line names none): it changes with a `/login`. Absent when that file names none.
   */
  account?: string;
}

export function onClaudeStatus(handler: (event: StatusEvent) => void): Promise<UnlistenFn> {
  return listen<StatusEvent>("claude-status", (event) => handler(event.payload));
}

/** One of a Codex plan's windows, as its rollout names it (`agents::codex_usage`). */
export interface CodexWindow {
  usedPercent: number;
  /** How long it is: 300 (5 hours), 10080 (a week), 43200 (30 days). */
  windowMinutes: number;
  /** Epoch milliseconds. */
  resetsAt: number | null;
}

/** What a Codex thread's rollout said at the end of a turn: the plan's windows and the thread's tokens so far. */
export interface CodexUsageEvent {
  nodeId: string;
  sessionId: string;
  planType: string | null;
  primary: CodexWindow | null;
  secondary: CodexWindow | null;
  tokens: { input: number; cachedInput: number; output: number; reasoning: number; total: number } | null;
  contextWindow: number | null;
}

export function onCodexUsage(handler: (event: CodexUsageEvent) => void): Promise<UnlistenFn> {
  return listen<CodexUsageEvent>("codex-usage", (event) => handler(event.payload));
}

/** What a Gemini conversation has used, read from its session file at the end of a turn (`agents::gemini_usage`). */
export interface GeminiUsageEvent {
  nodeId: string;
  sessionId: string;
  tokens: { input: number; output: number; cached: number; thoughts: number; tool: number; total: number };
  model: string | null;
}

export function onGeminiUsage(handler: (event: GeminiUsageEvent) => void): Promise<UnlistenFn> {
  return listen<GeminiUsageEvent>("gemini-usage", (event) => handler(event.payload));
}
