import type { EngineConnection, EngineStream } from "./connection";
import { waitBefore, type EngineSupervisor } from "./supervisor";

export interface Follow {
  tag: string;
  /** Read at each subscribe: a stream taken up again may ask from where it stopped. */
  payload: () => unknown;
  onValue: (value: unknown) => void;
  /** The engine refused this subscribe (an `Exit` whose cause is a `Fail`): said once per connection, not tried again on it. */
  onRefused?: (error: unknown) => void;
  /** It keeps breaking on one connection (a `Die`, time after time): said once per connection, while it goes on trying. */
  onBroken?: (error: unknown) => void;
}

/** A stream that broke this often on one connection does not mend by itself soon: it is said. */
const SAID_AFTER = 3;

/** The engine's own answer to the request, not something that broke in it or on the way. */
function isRefusal(error: unknown): boolean {
  const cause = typeof error === "object" && error !== null ? (error as { cause?: unknown }).cause : undefined;
  const tags = Array.isArray(cause) ? cause.map((part) => (part as { _tag?: unknown } | null)?._tag) : [];
  return tags.includes("Fail") && !tags.includes("Die");
}

/**
 * A stream that outlives its connection: opened on the connection of the moment, again on the next one, and again on the
 * same one when the engine breaks it (a `Die`), after a wait that doubles from 250 ms to 30 s. Returns what stops it.
 */
export function followStream(supervisor: EngineSupervisor, follow: Follow): () => void {
  let connection: EngineConnection | null = null;
  let stream: EngineStream | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let ends = 0;
  /** The stream of this moment: an earlier one is not heard any more, whatever it still says. */
  let current: object | null = null;

  const open = () => {
    const on = connection;
    if (!on) return;
    const mine = (current = {});
    const live = () => current === mine && !on.closed;
    const again = () => {
      ends += 1;
      timer = setTimeout(open, waitBefore(ends));
    };
    stream = on.stream(follow.tag, follow.payload(), (value) => {
      if (live()) follow.onValue(value);
    });
    stream.done.then(
      () => {
        if (live()) again();
      },
      (error: unknown) => {
        // Cut by its connection: the next one takes it up.
        if (!live()) return;
        if (isRefusal(error)) return follow.onRefused?.(error);
        again();
        if (ends === SAID_AFTER) follow.onBroken?.(error);
      },
    );
  };

  const take = () => {
    if (supervisor.connection === connection) return;
    clearTimeout(timer);
    current = null;
    connection = supervisor.connection;
    ends = 0;
    open();
  };

  const unhear = supervisor.onChange(take);
  take();
  return () => {
    unhear();
    clearTimeout(timer);
    current = null;
    connection = null;
    stream?.cancel();
  };
}
