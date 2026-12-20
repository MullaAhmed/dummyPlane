/**
 * The engine's WebSocket, as the rest of `@/engine` uses it (`./client.ts` makes one). The engine speaks Effect RPC over
 * JSON frames (D:/temp/t3/engine/PROTOCOL.md): a call ends with one `Exit`, a stream sends `Chunk`s until its `Exit`.
 */
export interface EngineConnection {
  /** One call: resolves with the `Exit`'s value, rejects with an `EngineCallError` on a failure or a closed socket. */
  call<T = unknown>(tag: string, payload: unknown): Promise<T>;
  /** A stream: `onValue` hears each value of each chunk, in order (a value sent as JSON text arrives parsed). */
  stream(tag: string, payload: unknown, onValue: (value: unknown) => void): EngineStream;
  /** Hears the socket close, once, with why when it is known; returns the unsubscribe. */
  onClose(listener: (reason: string) => void): () => void;
  close(): void;
  readonly closed: boolean;
  /** Where the engine answers over HTTP, for the files it is sent. */
  readonly url?: string;
}

export interface EngineStream {
  /** Resolves when the engine ends the stream or it is cancelled; rejects like `call` on a failure or a closed socket. */
  done: Promise<void>;
  /** Interrupts the stream on the engine's side: no value is heard after, and `done` resolves. */
  cancel(): void;
}

/** A call or a stream the engine failed, or that a closed socket cut. `cause` is the engine's own, as it sent it. */
export class EngineCallError extends Error {
  readonly cause: unknown;

  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = "EngineCallError";
    this.cause = cause;
  }
}

/** The engine's words as they may be shown: it names itself by its maker's product, which never reaches the screen. */
export const ownWords = (text: string) =>
  text
    .replace(/\b([Tt]he) T3 Code(?: server)?\b/g, "$1 engine")
    .replace(/(^|[.!?]\s+)T3 Code(?: server)?\b/g, "$1The engine")
    .replace(/\bT3 Code(?: server)?\b/g, "the engine");

/** A failure's own words, whatever was thrown: an `Error`, or the plain string a Tauri command rejects with. */
export const messageOf = (error: unknown) => ownWords(error instanceof Error ? error.message : String(error));
