/** The one module that talks to the engine about many chats: a change shows at once and is taken back if refused. */
import { applyChange, commandOf, shows, undoOf, type Change, type Command } from "./change";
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
  /** The chats with what was asked and not yet seen in the list. The same object while nothing changed. */
  view(): Readonly<Record<string, ListChat>>;
  change(ids: readonly string[], change: Change): Promise<ChangeResult>;
  apply(steps: readonly Step[]): Promise<ChangeResult>;
  subscribe(listener: () => void): () => void;
  stop(): void;
}

interface Pending {
  step: Step;
  was: ListChat;
  command: Command;
  at: string;
  /** When the engine took it; null while it has not answered. */
  accepted: number | null;
}

/** A change the engine took and the list never showed is let go after this: the list is what is so. */
const GIVE_UP_MS = 15_000;

export function createChanges(deps: ChangeDeps): Changes {
  let pending: readonly Pending[] = [];
  const listeners = new Set<() => void>();
  const clock = () => deps.now?.() ?? new Date();
  const tell = () => {
    for (const listener of listeners) listener();
  };

  let shown: { chats: Readonly<Record<string, ListChat>>; pending: readonly Pending[]; view: Readonly<Record<string, ListChat>> } | null = null;
  const view = () => {
    const chats = deps.chats();
    if (pending.length === 0) return chats;
    if (shown?.chats !== chats || shown.pending !== pending) {
      const next = { ...chats };
      for (const { step, at } of pending) if (next[step.id]) next[step.id] = applyChange(next[step.id], step.change, at);
      shown = { chats, pending, view: next };
    }
    return shown.view;
  };

  /** Lets go of what the list shows by now. A later change shown means the earlier ones of that chat went in before it. */
  const arrived = () => {
    const chats = deps.chats();
    const now = clock().getTime();
    const caughtUp = new Set<string>();
    const kept = [...pending].reverse().filter(({ step, accepted }) => {
      if (accepted === null) return true;
      const chat = chats[step.id];
      if (!chat || now - accepted >= GIVE_UP_MS || shows(chat, step.change)) caughtUp.add(step.id);
      return !caughtUp.has(step.id);
    });
    if (kept.length !== pending.length) pending = kept.reverse();
  };
  const unhear = deps.subscribe(() => {
    arrived();
    tell();
  });

  async function apply(steps: readonly Step[]): Promise<ChangeResult> {
    const at = clock().toISOString();
    const chats = { ...view() };
    const mine: Pending[] = [];
    for (const step of steps) {
      const was = chats[step.id];
      if (!was || shows(was, step.change)) continue;
      chats[step.id] = applyChange(was, step.change, at);
      mine.push({ step, was, command: commandOf(was, step.change), at, accepted: null });
    }
    pending = [...pending, ...mine];
    tell();

    const done: string[] = [];
    const refused: ChangeResult["refused"] = [];
    const taken = new Set<Pending>();
    const ids = [...new Set(mine.map((one) => one.step.id))];
    // One chat's steps go one after another, different chats side by side.
    await Promise.all(
      ids.map(async (id) => {
        const own = mine.filter((one) => one.step.id === id);
        for (let index = 0; index < own.length; index += 1) {
          const one = own[index];
          try {
            await deps.send(id, one.command);
          } catch (error) {
            refused.push({ id, words: error instanceof Error ? error.message : String(error) });
            const dropped = own.slice(index);
            pending = pending.filter((other) => !dropped.includes(other));
            tell();
            return;
          }
          one.accepted = clock().getTime();
          taken.add(one);
          arrived();
          tell();
        }
        done.push(id);
      }),
    );

    const back = mine
      .filter((one) => taken.has(one))
      .reverse()
      .flatMap((one) => undoOf(one.was, one.step.change, one.at).map((change): Step => ({ id: one.step.id, change })));
    let used = false;
    const undo = () => {
      if (used) return Promise.resolve<ChangeResult>({ done: [], refused: [], undo: null });
      used = true;
      // A snooze that ran out meanwhile would be refused.
      return apply(back.filter(({ change }) => change.type !== "snooze" || Date.parse(change.until) > clock().getTime()));
    };
    return { done, refused, undo: back.length > 0 ? undo : null };
  }

  return {
    view,
    apply,
    change: (ids, change) => apply(ids.map((id) => ({ id, change }))),
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    stop: unhear,
  };
}

/** The engine searches the messages; it takes two letters at least. */
export async function searchMessages(call: (tag: string, payload: unknown) => Promise<unknown>, query: string): Promise<MessageHit[]> {
  const wanted = query.trim().slice(0, 200);
  if (wanted.length < 2) return [];
  const answer = (await call("orchestration.searchThreads", { query: wanted, limit: 50 })) as { matches?: unknown } | null;
  if (!Array.isArray(answer?.matches)) return [];
  return answer.matches.flatMap((match: Partial<MessageHit> | null) =>
    typeof match?.threadId === "string" && typeof match.snippet === "string"
      ? [{ threadId: match.threadId, source: String(match.source ?? ""), snippet: match.snippet, quality: typeof match.quality === "number" ? match.quality : 1 }]
      : [],
  );
}
