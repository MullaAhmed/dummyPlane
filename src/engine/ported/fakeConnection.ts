import { EngineCallError, type EngineConnection, type EngineStream } from "../connection";

interface FakeStream {
  tag: string;
  payload: unknown;
  at: number;
  cancelled: boolean;
  /** Delivers one value. */
  give: (value: unknown) => void;
  /** Ends it as the engine does: with nothing, or with the failure's cause. */
  end: (cause?: unknown) => void;
}

/** A connection to no engine, for the ported tests: the test gives its streams their values and loses it by hand. */
export class FakeConnection implements EngineConnection {
  closed = false;
  readonly streams: FakeStream[] = [];
  private listeners: ((reason: string) => void)[] = [];
  private readonly broken: ((error: EngineCallError) => void)[] = [];

  call<T = unknown>(): Promise<T> {
    return Promise.resolve(undefined as T);
  }

  stream(tag: string, payload: unknown, onValue: (value: unknown) => void): EngineStream {
    let over = false;
    let resolve: () => void = () => undefined;
    let reject: (error: unknown) => void = () => undefined;
    const done = new Promise<void>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    const stream: FakeStream = {
      tag,
      payload,
      at: Date.now(),
      cancelled: false,
      give: (value) => {
        if (!over) onValue(value);
      },
      end: (cause) => {
        if (over) return;
        over = true;
        if (cause === undefined) resolve();
        else reject(new EngineCallError("The engine ended the stream", cause));
      },
    };
    this.streams.push(stream);
    this.broken.push((error) => {
      if (over) return;
      over = true;
      reject(error);
    });
    return {
      done,
      cancel: () => {
        if (over) return;
        over = true;
        stream.cancelled = true;
        resolve();
      },
    };
  }

  onClose(listener: (reason: string) => void): () => void {
    this.listeners.push(listener);
    return () => {
      this.listeners = this.listeners.filter((one) => one !== listener);
    };
  }

  /** The socket closes by itself: what is pending rejects, then the close is heard, as `client.ts` does it. */
  lose(reason: string) {
    if (this.closed) return;
    this.closed = true;
    for (const fail of this.broken) fail(new EngineCallError(`The engine's connection closed: ${reason}`));
    for (const listener of [...this.listeners]) listener(reason);
  }

  close() {
    this.lose("");
  }
}
