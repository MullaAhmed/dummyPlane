import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { call } from "./invoke";

export type Activity = "idle" | "working" | "waiting";

/** Mirrors Rust's `ActivityEvent`; `since` is a wall-clock time in ms. */
export interface ActivityEvent {
  nodeId: string;
  activity: Activity;
  since: number;
  /** What a waiting agent says it waits for, cleaned by Rust; untrusted, plain text only. */
  message?: string;
  /** Claude exited and the terminal is back at its shell: no agent is there until one reports again. */
  left?: boolean;
}

export interface ActivitySnapshot {
  hooksAvailable: boolean;
  activities: ActivityEvent[];
  /** The sessions running subagents when the page loaded. */
  subagents: { nodeId: string; running: number }[];
}

export const agentActivitySnapshot = () => call<ActivitySnapshot>("agent_activity_snapshot");

export function onAgentActivity(handler: (event: ActivityEvent) => void): Promise<UnlistenFn> {
  return listen<ActivityEvent>("agent-activity", (event) => handler(event.payload));
}

/** Mirrors Rust's `PromptEvent`: the user sent the agent a prompt, of which `prompt` is the start (empty when its hook gave none). */
export interface PromptEvent {
  nodeId: string;
  /** Untrusted: the user's own words, or what was pasted. */
  prompt: string;
}

export function onAgentPrompt(handler: (event: PromptEvent) => void): Promise<UnlistenFn> {
  return listen<PromptEvent>("agent-prompt", (event) => handler(event.payload));
}
