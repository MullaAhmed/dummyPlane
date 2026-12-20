import { EngineCallError, ownWords, type EngineConnection, type EngineStream } from "./connection";

/**
 * The part of `WebSocket` this client uses, so a test hands in a fake. The DOM event types are the real ones: that keeps
 * the browser's own `WebSocket` assignable to it without a cast.
 */
export interface WebSocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: Event) => void) | null;
  onmessage: ((event: MessageEvent) => void) | null;
  onerror: ((event: Event) => void) | null;
  onclose: ((event: CloseEvent) => void) | null;
}

export interface EngineClientDeps {
  fetch?: typeof fetch;
  WebSocket?: new (url: string) => WebSocketLike;
}

/** How long each step of a connection may take. An engine that answers nothing would hold the link for good. */
const CONNECT_LIMIT = 20_000;

/** `step`, or a failure once the limit passed; `late` lets go of what it was waiting on. */
function within<T>(step: Promise<T>, late: () => void = () => {}): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      late();
      reject(new EngineCallError("The engine did not answer in time"));
    }, CONNECT_LIMIT);
    step.then(resolve, reject).finally(() => clearTimeout(timer));
  });
}

/** How much of the engine's text (a failed ticket's body, a cause with no message) goes into an error: enough to read, not a page. */
const CAUSE_CHARS = 300;

/** An engine failure's own words: the first string `message` found depth-first, else the cause as JSON, cut short. */
export function causeMessage(cause: unknown): string {
  const found = firstMessage(cause, new Set());
  if (found !== null) return ownWords(found);
  let text: string | undefined;
  try {
    text = JSON.stringify(cause);
  } catch {
    // A cause with a cycle or a BigInt has no JSON; its plain text still says something.
  }
  return (text ?? String(cause)).slice(0, CAUSE_CHARS);
}

function firstMessage(value: unknown, seen: Set<object>): string | null {
  if (typeof value !== "object" || value === null || seen.has(value)) return null;
  seen.add(value);
  const entries: [string, unknown][] = Array.isArray(value)
    ? value.map((item, index) => [String(index), item])
    : Object.entries(value);
  for (const [key, child] of entries) {
    if (key === "message" && typeof child === "string") return child;
    const inner = firstMessage(child, seen);
    if (inner !== null) return inner;
  }
  return null;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The engine's ids come back as strings; a number would be the same id. */
function requestIdOf(frame: Record<string, unknown>): string | null {
  const id = frame.requestId;
  return typeof id === "string" || typeof id === "number" ? String(id) : null;
}

/** Why a socket closed, as far as the event says. */
function closeReason(event: CloseEvent): string {
  if (typeof event.reason === "string" && event.reason !== "") return event.reason;
  return typeof event.code === "number" && event.code !== 0 ? `code ${event.code}` : "";
}

interface Pending {
  /** Set for a stream, null for a call. */
  onValue: ((value: unknown) => void) | null;
  resolve(value: unknown): void;
  reject(error: EngineCallError): void;
}

class Client implements EngineConnection {
  private nextId = 0;
  private readonly pending = new Map<string, Pending>();
  private readonly listeners = new Set<(reason: string) => void>();
  private isClosed = false;
  private closeText = "";

  constructor(
    private readonly ws: WebSocketLike,
    readonly url: string,
  ) {}

  get closed(): boolean {
    return this.isClosed;
  }

  call<T = unknown>(tag: string, payload: unknown): Promise<T> {
    if (this.isClosed) return Promise.reject(this.closedError());
    return new Promise<T>((resolve, reject) => {
      const id = this.newId();
      this.pending.set(id, { onValue: null, resolve: (value) => resolve(value as T), reject });
      try {
        this.sendFrame({ _tag: "Request", id, tag, payload, headers: [] });
      } catch (error) {
        this.pending.delete(id);
        reject(new EngineCallError(`The engine did not take the request: ${errorText(error)}`, error));
      }
    });
  }

  stream(tag: string, payload: unknown, onValue: (value: unknown) => void): EngineStream {
    if (this.isClosed) return { done: Promise.reject(this.closedError()), cancel: () => {} };
    let id = "";
    const done = new Promise<void>((resolve, reject) => {
      id = this.newId();
      this.pending.set(id, { onValue, resolve: () => resolve(), reject });
      try {
        this.sendFrame({ _tag: "Request", id, tag, payload, headers: [] });
      } catch (error) {
        this.pending.delete(id);
        reject(new EngineCallError(`The engine did not take the request: ${errorText(error)}`, error));
      }
    });
    const cancel = () => {
      const entry = this.pending.get(id);
      if (!entry) return;
      // Forgotten before the Interrupt goes out: a chunk already on its way finds no one to hear it or Ack it.
      this.pending.delete(id);
      try {
        this.sendFrame({ _tag: "Interrupt", requestId: id });
      } catch {
        // The socket is going away; the engine drops the stream with it.
      }
      entry.resolve(undefined);
    };
    return { done, cancel };
  }

  onClose(listener: (reason: string) => void): () => void {
    if (this.isClosed) {
      this.hear(listener, this.closeText);
      return () => {};
    }
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  close(): void {
    this.teardown("closed by the app");
  }

  /** The socket's own close or error: the same end as `close()`. */
  fail(reason: string): void {
    this.teardown(reason);
  }

  receive(data: unknown): void {
    if (this.isClosed) return;
    if (typeof data !== "string") {
      console.warn("The engine sent a frame that is not text");
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(data);
    } catch (error) {
      console.warn("The engine sent a frame that is not JSON", error);
      return;
    }
    for (const frame of Array.isArray(parsed) ? parsed : [parsed]) {
      if (isRecord(frame)) this.handle(frame);
    }
  }

  private handle(frame: Record<string, unknown>): void {
    if (frame._tag === "Ping") {
      this.sendQuiet({ _tag: "Pong" });
      return;
    }
    if (frame._tag !== "Chunk" && frame._tag !== "Exit") return;
    const requestId = requestIdOf(frame);
    const entry = requestId === null ? undefined : this.pending.get(requestId);
    if (requestId === null || !entry) return;
    if (frame._tag === "Chunk") this.chunk(requestId, entry, frame.values);
    else this.exit(requestId, entry, frame.exit);
  }

  private chunk(requestId: string, entry: Pending, values: unknown): void {
    if (entry.onValue && Array.isArray(values)) {
      for (const raw of values) {
        // A value heard can cancel the stream or close the socket: the rest of the chunk is then nobody's.
        if (this.pending.get(requestId) !== entry) return;
        try {
          entry.onValue(parseValue(raw));
        } catch (error) {
          console.warn("A stream's listener threw", error);
        }
      }
    }
    if (this.pending.get(requestId) === entry) this.sendQuiet({ _tag: "Ack", requestId });
  }

  private exit(requestId: string, entry: Pending, exit: unknown): void {
    this.pending.delete(requestId);
    if (isRecord(exit) && exit._tag === "Success") {
      entry.resolve(exit.value);
      return;
    }
    const cause = isRecord(exit) ? exit.cause : exit;
    entry.reject(new EngineCallError(causeMessage(cause), cause));
  }

  private teardown(reason: string): void {
    if (this.isClosed) return;
    this.isClosed = true;
    this.closeText = reason;
    const error = this.closedError();
    const entries = [...this.pending.values()];
    this.pending.clear();
    for (const entry of entries) entry.reject(error);
    const listeners = [...this.listeners];
    this.listeners.clear();
    for (const listener of listeners) this.hear(listener, reason);
    try {
      // After the error event a browser socket may still be open; closing a closed one does nothing.
      this.ws.close();
    } catch {
      // Nothing left to release.
    }
  }

  private hear(listener: (reason: string) => void, reason: string): void {
    try {
      listener(reason);
    } catch (error) {
      console.warn("A close listener threw", error);
    }
  }

  private closedError(): EngineCallError {
    return new EngineCallError(`The engine's connection closed${this.closeText ? `: ${this.closeText}` : ""}`);
  }

  private newId(): string {
    this.nextId += 1;
    return String(this.nextId);
  }

  private sendFrame(frame: unknown): void {
    this.ws.send(JSON.stringify(frame));
  }

  /** For the answers (Pong, Ack): a socket that cannot take one is closing, and its close event says so. */
  private sendQuiet(frame: unknown): void {
    try {
      this.sendFrame(frame);
    } catch {
      // See above.
    }
  }
}

/** A stream value sent as JSON text arrives parsed; text that is not JSON, and any other value, arrives as it is. */
function parseValue(raw: unknown): unknown {
  if (typeof raw !== "string") return raw;
  try {
    return JSON.parse(raw);
  } catch {
    return raw;
  }
}

/** Gets a one-time ticket with the bearer token, opens the engine's WebSocket with it and resolves once it is open. */
export async function connectEngine(url: string, token: string, deps: EngineClientDeps = {}): Promise<EngineConnection> {
  const doFetch = deps.fetch ?? globalThis.fetch;
  const Socket = deps.WebSocket ?? globalThis.WebSocket;
  if (typeof doFetch !== "function" || typeof Socket !== "function") {
    throw new EngineCallError("There is no fetch or WebSocket to reach the engine with");
  }
  const base = url.replace(/\/+$/, "");

  let response: Response;
  try {
    response = await within(doFetch(`${base}/api/auth/websocket-ticket`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}` },
    }));
  } catch (error) {
    throw new EngineCallError(`ticket request failed: ${errorText(error)}`, error);
  }
  if (!response.ok) {
    const body = await response.text().catch(() => "");
    throw new EngineCallError(`ticket ${response.status} ${body.slice(0, CAUSE_CHARS)}`);
  }
  let granted: unknown;
  try {
    granted = await within(response.json());
  } catch (error) {
    throw new EngineCallError(`ticket reply is not JSON: ${errorText(error)}`, error);
  }
  const ticket = isRecord(granted) ? granted.ticket : undefined;
  if (typeof ticket !== "string" || ticket === "") {
    throw new EngineCallError("ticket reply has no ticket", granted);
  }

  const socketUrl = `${base.replace(/^http/, "ws")}/ws?orchestrationProtocol=2&wsTicket=${encodeURIComponent(ticket)}`;
  let opening: WebSocketLike | undefined;
  const socket = new Promise<EngineConnection>((resolve, reject) => {
    let ws: WebSocketLike;
    try {
      ws = new Socket(socketUrl);
    } catch (error) {
      reject(new EngineCallError(`The engine's WebSocket would not start: ${errorText(error)}`, error));
      return;
    }
    opening = ws;
    const client = new Client(ws, base);
    let opened = false;
    // All four handlers are set now, not on open: a frame can arrive in the same tick as the open.
    ws.onopen = () => {
      opened = true;
      resolve(client);
    };
    ws.onmessage = (event) => client.receive(event.data);
    ws.onerror = () => {
      if (opened) {
        client.fail("socket error");
        return;
      }
      closeQuietly(ws);
      reject(new EngineCallError("The engine's WebSocket failed to open"));
    };
    ws.onclose = (event) => {
      const reason = closeReason(event);
      if (opened) {
        client.fail(reason);
        return;
      }
      reject(new EngineCallError(`The engine's WebSocket closed before it opened${reason ? `: ${reason}` : ""}`));
    };
  });
  return within(socket, () => opening && closeQuietly(opening));
}

function closeQuietly(ws: WebSocketLike): void {
  try {
    ws.close();
  } catch {
    // Already gone.
  }
}
