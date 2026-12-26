/**
 * What a page of the whole app in a browser and dummyPlane say to each other, over one WebSocket at `/dp/app`
 * (docs/design/web-access.md, "The app's socket"; src-tauri/src/chat_client/app_bridge). JSON in text frames, told apart by
 * `t`. Binary frames are kept for terminals: until then one closes the socket.
 */

/** Raised when a message changes in a way an older page would read wrongly: a page of another one reloads itself. */
export const WIRE_VERSION = 1;
export const WIRE_PATH = "/dp/app";

/** What a paired browser may use. The socket opens only for one that has `app`. */
export type Right = "chats" | "app" | "terminals";

// ---- page to PC ----

/** Runs a command of the allowlist. `args`: the command's own, by the names the app's own `call` gives them. */
export interface CallFrame {
  t: "call";
  /** The page's number for it, used once on a socket. */
  id: number;
  command: string;
  args: Record<string, unknown>;
}

/** A word for the window, `body` being the follower's and the leader's affair. 64 KB at most: a longer one closes the socket. */
export interface DocToApp {
  t: "doc";
  body: unknown;
}

/**
 * Something the window is asked to do, or what became of what it was asked (`src/follower/actWire.ts`). Rust reads `act` and
 * `args` into a closed list and takes the browser from its cookie. 64 KB at most, as a word.
 */
export interface ActFrame {
  t: "act";
  /** A UUID of the page's making: the window does what has one id once. */
  id: string;
  act: string;
  args: object;
}

export type PageFrame = CallFrame | DocToApp | ActFrame;

// ---- PC to page ----

/** The first frame of every connection. */
export interface HelloFrame {
  t: "hello";
  wire: number;
  /** This connection's number, as the window knows it: another after each reconnection. */
  page: number;
  /** dummyPlane's version. */
  version: string;
  rights: Right[];
}

/**
 * The answer to a call: one for each, in any order. `bytes` (base64) in place of `value` for a command that answers bytes;
 * the app's own window gets an `ArrayBuffer` there.
 */
export type AnswerFrame = { t: "answer"; id: number } & (
  | { ok: true; value: unknown }
  | { ok: true; bytes: string }
  | { ok: false; error: CallError }
);

/**
 * Why a call failed. `kind` is the app's own (`AppError`), `text` for a command whose error is words alone (the window gets
 * the bare `message` there), or one of the door's, for a call that was not run:
 * - `refused`: never for a browser, whatever its rights; `later`: not built yet; `unknown`: no such command;
 * - `right`: this browser may not; `arguments`: they are not the command's; `outside`: a folder, project or setting that is
 *   not open to a browser; `busy`: too many calls under way.
 */
export interface CallError {
  kind: string;
  message: string;
}
export const DOOR_ERRORS = ["refused", "later", "unknown", "right", "arguments", "outside", "busy"] as const;

/**
 * One of the app's events, as the window hears it. They come from the hello on and none is kept: after a reconnection,
 * read again what they keep up to date (`agent_activity_snapshot` and the like).
 */
export interface EventFrame {
  t: "event";
  name: AppEventName;
  payload: unknown;
}

export const APP_EVENTS = [
  "agent-activity",
  "agent-background",
  "agent-memory",
  "agent-process",
  "agent-subagent",
  "agent-subagents",
  "agent-unheard",
  "agent-workplace",
  "subagent-output",
  "subagent-session-ended",
  "pty-exit",
  "claude-status",
  "codex-usage",
  "gemini-usage",
  "full-auto",
] as const;
export type AppEventName = (typeof APP_EVENTS)[number];

/** A word of the window's to this page, in the order it said them. Rust carries it unread and keeps none. */
export interface DocToPage {
  t: "doc";
  body: unknown;
}

/** An act Rust refused, so the window never heard of it: `kind` is one of `DOOR_ERRORS`. What the window says of one is a `doc`. */
export interface ActRefused {
  t: "acted";
  id: string;
  error: CallError;
}

export type AppFrame = HelloFrame | AnswerFrame | EventFrame | DocToPage | ActRefused;

// ---- the window's side ----

/** What the window hears of the pages: the Tauri event `app-bridge-told`, for the main window alone. */
export type BridgeTold = { page: number; kind: "arrived" | "left" } | { page: number; kind: "doc"; body: unknown }
  /** `browser`: the paired one the page is in, by Rust's word. */
  | { page: number; kind: "act"; browser: { id: string; name: string }; id: string; act: string; args: object };
export const BRIDGE_TOLD = "app-bridge-told";

/** What it says to them: the command `app_bridge_say`, `page` null for every one of them. */
export interface BridgeSay {
  page: number | null;
  body: unknown;
}
