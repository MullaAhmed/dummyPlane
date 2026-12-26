/*
 * What a browser may ask dummyPlane's window to do, and what the window answers (docs/design/web-whole-app.md, "The
 * bridge"). An act is a name and checked fields, never how it is done: the window does it with the code its own buttons
 * use, and judges it by how things stand at that moment, as a browser may be behind. Rust reads each into a closed list
 * of its own before the window hears of it (src-tauri/src/chat_client/app_bridge/acts.rs), with the browser it is from.
 *
 * Each has an id of the page's making, and the window runs an id once: a page whose connection was cut asks what became
 * of it (`became`) and is told, or told that it will never run.
 */
import type { ArrangeLayout } from "@/agents/arrangeLayout";
import type { ThemeChoice } from "@/app/theme";
import type { AgentId } from "@/ipc/pty";
import type { Mission } from "@/mission/mission";

/** The CLIs a browser may start: agents alone, never a shell or a command. */
export type Cli = Exclude<AgentId, "ollama" | "shell" | "custom">;

/** The settings a browser may set, and their values: Rust and the window have the same short list. */
export interface SettingValues {
  "ui.theme": ThemeChoice;
  "ui.copyOnSelect": boolean;
  "canvas.autoArrange": boolean;
  "canvas.arrangeLayout": ArrangeLayout;
  "notifications.native": boolean;
  "notifications.follow": boolean;
  "notifications.finish": boolean;
  "notifications.cornerWidget": boolean;
}
export type SettingKey = keyof SettingValues;

export interface ActArgs {
  /** A message of the person's to an agent that is a chat. */
  message: { nodeId: string; text: string };
  /** Allow or Deny, of an ordinary approval: `acceptForSession`, for the rest of the chat. */
  approve: { nodeId: string; threadId: string; requestId: string; decision: "accept" | "acceptForSession" | "decline" };
  /** The answers to a question's card, by question; null lets the agent go on without. */
  reply: { nodeId: string; threadId: string; requestId: string; answers: Record<string, string | string[]> | null };
  /** A chat's work, or a terminal's process. */
  stop: { nodeId: string };
  /** Of a chat alone: stopped, to go on later. */
  pause: { nodeId: string };
  resume: { nodeId: string };
  restart: { nodeId: string };
  /** `also`: those of its sub-agents that close with it. `working`: the person was told that it, or one of them, works. */
  close: { nodeId: string; also: string[]; working: boolean };
  /**
   * A new agent of the person's on a canvas. Nothing here says how it runs, as nothing may: its folder, preset, account,
   * model and mode are the ones the window gives an agent started there.
   */
  launch: { canvasId: string; agent: Cli };
  /** The go-ahead of a Fleet's plan. `plan`: the one the person read (`planMark`), as another may stand there by now. */
  goAhead: { nodeId: string; plan: string };
  /** The answer to a Fleet's question to land, which `at` names: work on the person's own branch, never pushed. */
  land: { nodeId: string; at: number; yes: boolean };
  /** `was`: what the person saw it at, as someone may have set it since. */
  setting: { [Key in SettingKey]: { key: Key; value: SettingValues[Key]; was: SettingValues[Key] } }[SettingKey];
}
/** `value` with the keys of its objects in one order: Rust, which carries the documents, sorts them. */
const inOrder = (_: string, value: unknown): unknown =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : value;

/**
 * What a go-ahead says yes to, in a few characters: the same for the same mission, wherever it is read. All of it, a field
 * added later too, but what says no more of what will run: where it stands, why its last start failed, and the agents its
 * Fleet has beside the plan.
 */
export function planMark({ state: _state, error: _error, adHoc: _adHoc, ...asked }: Mission): string {
  const text = JSON.stringify(asked, inOrder);
  let [a, b] = [5381, 52711];
  for (let i = 0; i < text.length; i++) {
    a = (a * 33) ^ text.charCodeAt(i);
    b = (b * 31 + text.charCodeAt(i)) | 0;
  }
  return `${text.length}-${(a >>> 0).toString(36)}-${(b >>> 0).toString(36)}`;
}

export type ActName = keyof ActArgs;

/** What a page asks: an act, or what became of those it had no answer to. */
export type Asked = { [Name in ActName]: { act: Name; args: ActArgs[Name] } }[ActName] | { act: "became"; args: { ids: string[] } };

export type ActState =
  /** The window has it, and is at it. */
  | { state: "running" }
  /** A question about it is open on the PC, which only someone there may answer. */
  | { state: "waiting" }
  /** `made`: the node it made. */
  | { state: "done"; made?: string }
  /** It was not done, and why, in words to show. */
  | { state: "refused"; why: string }
  /** The window never had it, and will not run it any more. */
  | { state: "lost" };

/** What the window says of an act, to the pages that asked. `run`: the run of the window, as the documents' `epoch`. */
export type Acted = { acted: string; run: string } & ActState;

export const settled = ({ state }: ActState): boolean => state === "done" || state === "refused" || state === "lost";

export const isActed = (body: unknown): body is Acted => typeof body === "object" && body !== null && typeof (body as { acted?: unknown }).acted === "string";
