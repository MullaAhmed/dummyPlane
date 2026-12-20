import { messageOf, type EngineConnection } from "./connection";

/** Where the link to the engine stands, for every chat of the app at once. */
export type EngineLink =
  /** No chat wants the engine: nothing is tried. */
  | { phase: "off" }
  /** An attempt is under way. `attempt` counts the waits since the engine was last held, from 1. */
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

const FIRST_WAIT = 250;
const LONGEST_WAIT = 30_000;
/** A connection held this long was a good one: the next loss waits the shortest time again. */
const HELD = 30_000;

/** The wait before the `count`th new try, from 1: 250 ms, doubled each time, 30 s at most. */
export const waitBefore = (count: number) => Math.min(FIRST_WAIT * 2 ** (count - 1), LONGEST_WAIT);

/** Keeps the app linked to the engine while a chat wants it. */
export function superviseEngine(deps: SupervisorDeps): EngineSupervisor {
  let link: EngineLink = { phase: "off" };
  let connection: EngineConnection | null = null;
  let listeners: ((link: EngineLink) => void)[] = [];
  let generation = 0;
  let waits = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let probed: EngineConnection | null = null;
  /** The attempt under way: one that was let go (a release) changes nothing when it ends. */
  let attempt: object | null = null;

  const publish = (next: EngineLink) => {
    link = next;
    for (const listener of [...listeners]) listener(next);
  };

  /** The one timer is either the wait before a try, or the time a connection must hold to count as good. */
  const after = (ms: number, what: () => void) => {
    clearTimeout(timer);
    timer = setTimeout(what, ms);
  };

  const wait = (error: string | null) => {
    waits += 1;
    after(waitBefore(waits), () => void connect());
    publish({ phase: "waiting", attempt: waits, error });
  };

  const hold = (next: EngineConnection) => {
    connection = next;
    generation += 1;
    after(HELD, () => (waits = 0));
    next.onClose(() => {
      // Let go of already: released, or replaced because it no longer answered.
      if (connection !== next) return;
      connection = null;
      wait(null);
    });
    publish({ phase: "connected", generation });
  };

  async function connect(): Promise<void> {
    clearTimeout(timer);
    const mine = (attempt = {});
    publish({ phase: "connecting", attempt: Math.max(waits, 1) });
    let next: EngineConnection;
    try {
      next = await deps.connect();
    } catch (error) {
      if (attempt !== mine) return;
      attempt = null;
      if (deps.isBlocked(error)) publish({ phase: "blocked", error });
      else wait(messageOf(error));
      return;
    }
    if (attempt !== mine) return next.close();
    attempt = null;
    // Closed between its opening and here: its close went unheard.
    if (next.closed) return wait(null);
    hold(next);
  }

  return {
    get link() {
      return link;
    },
    get connection() {
      return connection;
    },
    onChange(listener) {
      listeners.push(listener);
      return () => {
        listeners = listeners.filter((one) => one !== listener);
      };
    },
    want() {
      if (link.phase === "off") void connect();
    },
    release() {
      clearTimeout(timer);
      attempt = null;
      waits = 0;
      const held = connection;
      connection = null;
      held?.close();
      if (link.phase !== "off") publish({ phase: "off" });
    },
    retryNow() {
      if (link.phase !== "waiting" && link.phase !== "blocked") return;
      waits = 0;
      void connect();
    },
    wake() {
      if (link.phase === "waiting") return void connect();
      const asked = connection;
      if (!asked || probed === asked) return;
      probed = asked;
      deps.probe(asked).then(
        () => {
          if (probed === asked) probed = null;
        },
        () => {
          if (probed === asked) probed = null;
          if (connection !== asked) return;
          connection = null;
          asked.close();
          void connect();
        },
      );
    },
  };
}
