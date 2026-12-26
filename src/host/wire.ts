/**
 * What a page of the whole app in a browser and dummyPlane say to each other, over one WebSocket at `/dp/app`
 * (docs/design/web-access.md, "The app's socket"; src-tauri/src/chat_client/app_bridge). JSON in text frames, told apart by
 * `t`. Terminals' bytes travel in binary frames ("Terminals", below).
 */

import type { Changed } from "@/leader/changed";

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

/** A change made on a canvas or a board (`src/follower/editWire.ts`), read into a closed list as an act is. 64 KB at most. */
export interface EditFrame {
  t: "edit";
  /** A UUID of the page's making: the window makes what has one id once. The pieces of a long drawing go under its own. */
  id: string;
  edit: string;
  args: object;
}

/**
 * Shows a terminal from here on, under a number the page chooses (0 to 2^32 - 1); one in use is taken over. Answered by
 * binary frames: how it may be typed into, then its whole screen, or that it does not run. 24 at once for each page.
 */
export interface WatchFrame {
  t: "watch";
  stream: number;
  nodeId: string;
}
export interface UnwatchFrame {
  t: "unwatch";
  stream: number;
}

export type PageFrame = CallFrame | DocToApp | ActFrame | EditFrame | WatchFrame | UnwatchFrame;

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

/** An act or an edit Rust refused, so the window never heard of it: `kind` is one of `DOOR_ERRORS`. What the window says of one is a `doc`. */
export interface ActRefused {
  t: "acted";
  id: string;
  error: CallError;
}

export type AppFrame = HelloFrame | AnswerFrame | EventFrame | DocToPage | ActRefused;

// ---- Terminals, in binary frames ----

/*
 * Every number is little endian. A frame to the page: a kind (1 byte), the stream (u32), then what `TO_PAGE` says; one from
 * it: a kind, the stream, the turn (u32) it was typed in, then what `FROM_PAGE` says, 64 KB in all at most.
 *
 * - `replay` is the whole screen: reset the terminal, set its size, write the bytes. It comes first, and again whenever
 *   the page fell too far behind. The size is the PC's: never set one, and fit the letters to it instead.
 * - What xterm answers to a program's queries (its `onData` while it writes) is not to be sent: the PC answers them. Those
 *   that come are dropped.
 * - `standing` says whether this browser may type now, and the turn. Send the turn last heard with each key: what was typed
 *   under another one is dropped, so that a key on its way never answers a question that came meanwhile. It is told again
 *   whenever it changes, and when something was not typed. Do not keep keys to send them later. It changes at an ordinary
 *   question too, which a browser may answer: a message whose text was pasted just before it is then left unsent.
 * - A browser that types or watches more than a person can is read more slowly, and is shown 48 terminals at most over all
 *   its pages (`tooMany`).
 */
export const TO_PAGE = {
  /** columns u16, rows u16, the bytes */
  replay: 1,
  /** the bytes */
  output: 2,
  /** columns u16, rows u16 */
  size: 3,
  /** why (`ENDED`) u8: nothing more comes under this number */
  ended: 4,
  /** the turn u32, why not (`HELD`) u8 */
  standing: 5,
} as const;
export const ENDED = { notRunning: 0, tooMany: 1 } as const;
export const HELD = {
  no: 0,
  /** Never in this kind of terminal: an agent dummyPlane cannot tell enough of. */
  viewOnly: 1,
  /** Its session is not known to be open: it starts, it has left, or its Claude Code is too old to say. */
  starting: 2,
  /** A question that only the person at the PC answers waits there, or what they allowed still runs. */
  question: 3,
  /** This browser has no right to type. */
  noRight: 4,
  /** A dialog of the agent's own is open, and dummyPlane does not know what it asks: it is closed at the PC. */
  dialog: 5,
} as const;
export const FROM_PAGE = {
  /** the bytes xterm gives */
  keys: 1,
  /** a text in UTF-8: pasted, then Enter */
  message: 2,
  /** nothing: the agent's own key to stop its turn */
  interrupt: 3,
} as const;

// ---- the window's side ----

/** What the window hears of the pages: the Tauri event `app-bridge-told`, for the main window alone. */
export type BridgeTold = { page: number; kind: "arrived" | "left" } | { page: number; kind: "doc"; body: unknown }
  /** `browser`: the paired one the page is in, by Rust's word. */
  | { page: number; kind: "act"; browser: { id: string; name: string }; id: string; act: string; args: object }
  | { page: number; kind: "edit"; browser: { id: string; name: string }; id: string; edit: string; args: object }
  /** What a browser changed without the window (src-tauri/src/chat_client/app_bridge/changes.rs), once it was. */
  | { kind: "changed"; browser: { id: string; name: string }; change: Changed };
export const BRIDGE_TOLD = "app-bridge-told";

/** What it says to them: the command `app_bridge_say`, `page` null for every one of them. */
export interface BridgeSay {
  page: number | null;
  body: unknown;
}
