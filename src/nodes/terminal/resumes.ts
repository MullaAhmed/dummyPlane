import { can } from "@/agents/capabilities";
import type { TerminalPayload } from "@/nodes/types";
import { canResume } from "./launch";

/**
 * Whether a terminal's CLI takes its conversation up again by choice (the ⋯ menu's Resume the session and New session):
 * the capability table says it resumes (`resume`) and the terminal holds the conversation's id (`canResume`), given when
 * it started (Claude, Gemini, Grok Build) or learnt once the CLI saved it (Codex). Without one there is nothing to take up,
 * and Restart, which starts anew, is the one way. Nothing here reads a CLI's own session files: Resume takes up the
 * conversation the terminal holds, and there is no picker.
 */
export const resumes = (payload: TerminalPayload): boolean => canResume(payload);

/** Latest in the folder: only where the CLI's own "continue" is built. */
export const continuesLatest = (payload: TerminalPayload): boolean => resumes(payload) && can(payload.agent, "continue");
