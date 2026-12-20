/**
 * What the chat view lists, made from a chat's state by a pure function: the engine's order, the steps between two
 * messages in one row, sub-agents and the plan on rows of their own. What `ChatState` does not hold comes beside it,
 * keyed by the id of the entry it belongs to, so that an entry keeps giving the row its place.
 */
import type { ChatMessage, ChatNotice, ChatRequestLine, ChatState, ChatTool } from "./reducer";

export type FeedRow =
  | { kind: "message"; id: string; entry: ChatMessage }
  /**
   * The steps between two messages, folded into one row; live while its run works. A progress message folded away
   * with them stays in `steps` under its own id: `type` "assistant_message", `title` its words. A live row with no
   * step is the run's "Thinking": shown only while the run has nothing else to show.
   */
  | { kind: "work"; id: string; run: number; steps: ChatTool[]; live: boolean; files: number; ms: number | null }
  /** Neighbouring sub-agents of one run. */
  | { kind: "agents"; id: string; run: number; agents: FeedAgent[] }
  | { kind: "notice"; id: string; entry: ChatNotice }
  | { kind: "request"; id: string; entry: ChatRequestLine }
  | { kind: "plan"; id: string; steps: { title: string; state: "todo" | "doing" | "done" }[] };

export interface FeedAgent {
  id: string;
  title: string;
  status: "running" | "done" | "failed";
  childThreadId: string | null;
}

export interface FeedInput {
  state: ChatState;
  /** Entries of type "subagent": `title` and `childThreadId` of the turn item (`turn-item.updated`). The status is the entry's. */
  agents?: Readonly<Record<string, { title: string; childThreadId: string | null }>>;
  /** Entries of type "todo_list": the `steps` of the turn item (`turn-item.updated`), or of its plan (`plan.updated`). */
  plans?: Readonly<Record<string, readonly { text: string; status: "pending" | "running" | "completed" }[]>>;
  /** `startedAt` and `completedAt` of an entry's turn item (`turn-item.updated`). `ChatEntry.at` is a place, not a time. */
  times?: Readonly<Record<string, { startedAt: string | null; completedAt: string | null }>>;
  /** Entries of type "file_change": the `changes[].path` of the turn item. Without it, the entry's `fileName` is the one file. */
  changes?: Readonly<Record<string, readonly string[]>>;
}

/** `previous`: the rows of the last call. A row nothing changed in is that same object. */
export function feedOf(_input: FeedInput, _previous?: readonly FeedRow[]): FeedRow[] {
  throw new Error("feedOf is not written yet");
}
