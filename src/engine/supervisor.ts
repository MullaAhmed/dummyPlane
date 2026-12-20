import type { EngineConnection } from "./connection";

/** Where the link to the engine stands, for every chat of the app at once. */
export type EngineLink =
  /** No chat wants the engine: nothing is tried. */
  | { phase: "off" }
  /** An attempt is under way; `attempt` counts from 1 since the engine was last held. */
  | { phase: "connecting"; attempt: number }
  /** `generation` grows by one with each connection: a stream opened on an earlier one is over. */
  | { phase: "connected"; generation: number }
  /** Between two attempts. `error` is null while nothing has failed yet: the connection was only lost. */
  | { phase: "waiting"; attempt: number; error: string | null }
  /** No attempt can help before the person does something: no engine installed, or its folder held by another. */
  | { phase: "blocked"; error: unknown };

export interface EngineSupervisor {
  readonly link: EngineLink;
  /** The connection of this moment, null while there is none. */
  readonly connection: EngineConnection | null;
  /** Hears each change of `link`, once; returns the unsubscribe. */
  onChange(listener: (link: EngineLink) => void): () => void;
  /** A chat wants the engine from now on: connects, and connects again whenever the connection is lost. */
  want(): void;
  /** Nobody wants it any more: the connection is closed, and nothing more is tried. */
  release(): void;
  /** The person asked: the next attempt is now, a block or a wait notwithstanding. */
  retryNow(): void;
  /** The PC woke, or the window came back: a live connection is asked whether it still answers, a wait is cut short. */
  wake(): void;
}

export interface SupervisorDeps {
  /** Starts the engine, or finds it running, and opens a connection that is set up. */
  connect: () => Promise<EngineConnection>;
  /** Resolves when the connection answers; rejects when it does not. */
  probe: (connection: EngineConnection) => Promise<void>;
  /** A failure no new attempt can mend. */
  isBlocked: (error: unknown) => boolean;
}

/** Keeps the app linked to the engine while a chat wants it. */
export function superviseEngine(_deps: SupervisorDeps): EngineSupervisor {
  throw new Error("superviseEngine is not written yet");
}
