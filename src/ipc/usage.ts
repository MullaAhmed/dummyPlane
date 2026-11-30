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
