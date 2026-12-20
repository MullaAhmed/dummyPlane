import type { LineComment } from "@/engine/code/comments";
import type { FileGroup, KeptComment } from "./view";

/**
 * What the changes pane draws and what it asks for, apart from where it comes from (`useChanges` reads the engine; a
 * story or a test fills it by hand).
 */
export interface ChangesShown {
  /** The agent's name, for "Send to …". */
  name: string;
  /** The turns that changed something, the newest first. */
  turns: readonly number[];
  /** The one shown; null for all the chat changed. */
  turn: number | null;
  hideSpaces: boolean;
  /**
   * `reading`: no answer for this scope yet. `noTurns`: the chat has done no turn. `noRepo`: its folder is not a Git
   * repository. A scope read again keeps its `ready` changes on screen until the new ones are here.
   */
  state: "reading" | "failed" | "noTurns" | "noRepo" | "ready";
  /** Why it failed: the engine's words, and `not-connected` when it is not. With `ready`, a later read that failed. */
  problem?: { message: string; reason?: string };
  groups: readonly FileGroup[];
  truncated: boolean;
  /** Nothing to show because only spaces changed. */
  spacesOnly: boolean;
  /** Which reading this is: a comment written now is kept under it. */
  scope: string;
  comments: readonly KeptComment[];
  /** Comments of this scope whose code is gone. */
  gone: ReadonlySet<string>;
  sending: boolean;
  /** The last send did not arrive. */
  notSent: boolean;
}

export interface ChangesActions {
  pickTurn: (turn: number | null) => void;
  setHideSpaces: (hide: boolean) => void;
  refresh: () => void;
  /** A comment is being written: nothing is read again meanwhile. */
  setWriting: (writing: boolean) => void;
  keep: (fileId: string, comment: LineComment) => void;
  remove: (commentId: string) => void;
  send: () => void;
}
