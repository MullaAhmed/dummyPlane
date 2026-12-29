import { listen, type UnlistenFn } from "@/host";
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
  /** Never Rust's: a chat's last turn failed, and why (`@/engine/agentState`). */
  failed?: string;
}

export interface ActivitySnapshot {
  hooksAvailable: boolean;
  activities: ActivityEvent[];
  /** The sessions running subagents when the page loaded. */
  subagents: { nodeId: string; running: number }[];
  /** What the Claude sessions' last turns left running when the page loaded (`BackgroundEvent`). */
  background?: BackgroundEvent[];
}

/**
 * Mirrors Rust's `BackgroundEvent`: what a Claude session's last turn left running behind it, its background tasks
 * (shells, agents) and crons, from its `Stop` hook. Null once its session or process ended: nothing is known again.
 */
export interface BackgroundEvent {
  nodeId: string;
  running: number | null;
}

export function onAgentBackground(handler: (event: BackgroundEvent) => void): Promise<UnlistenFn> {
  return listen<BackgroundEvent>("agent-background", (event) => handler(event.payload));
}

/** Mirrors Rust's `WithoutEvent`, at each launch: what of the project's setup it went without, not approved by the user. */
export interface WithoutEvent {
  nodeId: string;
  /** Each thing by its kind and its name, in one sentence; null when it lacks nothing that is the person's to approve. */
  line: string | null;
  /** One of them may refuse a call: nothing checks at this start what it checks. */
  refuses: boolean;
  /** The app could not read its own approvals: the user may well have approved them. */
  fault: boolean;
  /** git did not say which subfolders have skills, so that one nobody looked at may be in use; with or without a `line`. */
  unsearched: boolean;
}

export function onAgentWithout(handler: (event: WithoutEvent) => void): Promise<UnlistenFn> {
  return listen<WithoutEvent>("agent-without", (event) => handler(event.payload));
}

/**
 * Mirrors Rust's `Why`: the person's hooks off, nothing heard from a Claude terminal, the app's add-on not loaded; a
 * Codex terminal whose Codex is not yet seen to take the delete check, started with the check off, started by hand in a shell, or that could not be given it.
 */
export type GuardFault = "hooksOff" | "unheard" | "noAddon" | "codexUnchecked" | "codexOff" | "codexByHand" | "codexNotGiven";

/** Mirrors Rust's `UnheardEvent`: what is wrong with a Claude terminal's guard, or nothing any more (`why` null). */
export interface UnheardEvent {
  nodeId: string;
  why: GuardFault | null;
}

export function onAgentUnheard(handler: (event: UnheardEvent) => void): Promise<UnlistenFn> {
  return listen<UnheardEvent>("agent-unheard", (event) => handler(event.payload));
}

/** What was said of the terminals when the page loaded. */
export const agentUnheardSnapshot = () => call<UnheardEvent[]>("agent_unheard_snapshot");

/** The dialog a wait was on left the screen with no key typed (`@/agents/answeredDialogs`). */
export const agentAnswered = (nodeId: string) => call<void>("agent_answered", { nodeId });

export const agentActivitySnapshot = () => call<ActivitySnapshot>("agent_activity_snapshot");

export function onAgentActivity(handler: (event: ActivityEvent) => void): Promise<UnlistenFn> {
  return listen<ActivityEvent>("agent-activity", (event) => handler(event.payload));
}

/** Mirrors Rust's `WorkplaceEvent`: the checkout an agent works in now, as its tool calls say, told when it changes. */
export interface WorkplaceEvent {
  nodeId: string;
  /** Its top folder, forward slashes. */
  folder: string;
  /** The conversation it says so in; null for a chat of the engine, which has only one. */
  sessionId: string | null;
}

export function onAgentWorkplace(handler: (event: WorkplaceEvent) => void): Promise<UnlistenFn> {
  return listen<WorkplaceEvent>("agent-workplace", (event) => handler(event.payload));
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
