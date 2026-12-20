import type { EngineSupervisor } from "./supervisor";

export interface Follow {
  tag: string;
  /** Read at each subscribe: a stream taken up again may ask from where it stopped. */
  payload: () => unknown;
  onValue: (value: unknown) => void;
  /** The engine refused this subscribe (an `Exit` whose cause is a `Fail`): said once per connection, not tried again on it. */
  onRefused?: (error: unknown) => void;
}

/**
 * A stream that outlives its connection: opened on the connection of the moment, again on the next one, and again on the
 * same one when the engine breaks it (a `Die`), after a wait that doubles from 250 ms to 30 s. Returns what stops it.
 */
export function followStream(_supervisor: EngineSupervisor, _follow: Follow): () => void {
  throw new Error("followStream is not written yet");
}
