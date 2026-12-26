/**
 * Full auto's commands (src-tauri/src/commands/full_auto.rs). Its state is held by the running app alone and is off at
 * every start. Turning it on puts a native question of Rust's own before the person, which no page can answer: what
 * comes back is what they chose. Only the Settings row and the title bar's mark call these; no MCP tool, no page of
 * The chat page and nothing under src/mcp reaches them (`fullAuto.test.ts`).
 */
import { call } from "./invoke";

/** One call Full auto let through. */
export interface FullAutoPassed {
  /** Milliseconds since 1970. */
  at: number;
  node: string;
  tool: string;
  /** What it did, as dummyPlane would have asked it. */
  what: string;
}

export interface FullAutoState {
  on: boolean;
  /** Since when it is on, in milliseconds since 1970. */
  since: number | null;
  /** What went on since it was last turned on, the oldest first. */
  passed: FullAutoPassed[];
}

/** The window hears this when it turns on or off. */
export const FULL_AUTO_CHANGED = "full-auto";
/** And this for each call let through. */
export const FULL_AUTO_PASSED = "full-auto-passed";

export const fullAutoState = () => call<FullAutoState>("full_auto_state");
/** The native question, then on if the person says yes: the state as it is after their answer. */
export const fullAutoTurnOn = () => call<FullAutoState>("full_auto_turn_on");
export const fullAutoTurnOff = () => call<FullAutoState>("full_auto_turn_off");
/** What the app sees of its agents (`@/engine/fullAutoModes`): Rust lets Full auto apply only where both say auto. */
export const fullAutoScopes = (chats: Record<string, boolean>, lines: Record<string, boolean>, busy: string[], atWork: { node: string; name: string; title: string }[]) => call<void>("full_auto_scopes", { chats, lines, busy, atWork });
