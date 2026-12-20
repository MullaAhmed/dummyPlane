/** The one module that talks to the engine about many chats: a change shows at once and is taken back if refused. */
import type { Change, Command } from "./change";
import type { ListChat } from "./chat";
import type { Step } from "./order";
import type { MessageHit } from "./search";

export interface ChangeDeps {
  chats: () => Readonly<Record<string, ListChat>>;
  subscribe: (listener: () => void) => () => void;
  send: (threadId: string, command: Command) => Promise<void>;
  now?: () => Date;
}

export interface ChangeResult {
  done: string[];
  refused: { id: string; words: string }[];
  /** Null when nothing was done or none of it can be undone. */
  undo: (() => Promise<ChangeResult>) | null;
}

export interface Changes {
  /** The chats with what was asked and not yet seen in the list. */
  view(): Readonly<Record<string, ListChat>>;
  change(ids: readonly string[], change: Change): Promise<ChangeResult>;
  apply(steps: readonly Step[]): Promise<ChangeResult>;
  subscribe(listener: () => void): () => void;
  stop(): void;
}

export function createChanges(_deps: ChangeDeps): Changes {
  throw new Error("createChanges is not written yet");
}

export function searchMessages(_call: (tag: string, payload: unknown) => Promise<unknown>, _query: string): Promise<MessageHit[]> {
  throw new Error("searchMessages is not written yet");
}
