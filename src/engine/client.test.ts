import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { causeMessage, connectEngine, type WebSocketLike } from "./client";
import { EngineCallError, messageOf, type EngineConnection } from "./connection";

/** A socket that records what is sent and lets a test play the engine's side. */
class FakeWebSocket implements WebSocketLike {
  readyState = 0;
  sent: Record<string, unknown>[] = [];
  closeCalls = 0;
  failSend = false;
  onopen: ((event: Event) => void) | null = null;
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event: Event) => void) | null = null;
  onclose: ((event: CloseEvent) => void) | null = null;

  constructor(readonly url: string) {
    sockets.push(this);
  }

  send(data: string): void {
    if (this.failSend) throw new Error("socket is not open");
    this.sent.push(JSON.parse(data) as Record<string, unknown>);
  }

  close(): void {
    this.closeCalls += 1;
    this.readyState = 3;
  }

  open(): void {
    this.readyState = 1;
    this.onopen?.({} as Event);
  }

  /** The engine sends one frame, or an array of frames. */
  deliver(frame: unknown): void {
    this.onmessage?.({ data: JSON.stringify(frame) } as MessageEvent);
  }

  drop(code = 1006, reason = ""): void {
    this.readyState = 3;
    this.onclose?.({ code, reason } as CloseEvent);
  }
}

let sockets: FakeWebSocket[] = [];

const TICKET = "a+b/c==";

function fakeFetch(reply: { ok?: boolean; status?: number; body?: unknown; text?: string } = {}) {
  return vi.fn(async () => ({
    ok: reply.ok ?? true,
    status: reply.status ?? 200,
    json: async () => reply.body ?? { ticket: TICKET, expiresAt: "2026-12-18T00:00:00Z" },
    text: async () => reply.text ?? "",
  })) as unknown as typeof fetch & ReturnType<typeof vi.fn>;
}

const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Connects against fakes and plays the socket's open. */
async function connected(url = "http://127.0.0.1:4100"): Promise<{ conn: EngineConnection; ws: FakeWebSocket }> {
  const pending = connectEngine(url, "tok", { fetch: fakeFetch(), WebSocket: FakeWebSocket });
  await tick();
  const ws = sockets[sockets.length - 1];
  ws.open();
  return { conn: await pending, ws };
}

const success = (requestId: string, value: unknown = null) => ({ _tag: "Exit", requestId, exit: { _tag: "Success", value } });
const chunk = (requestId: string, ...values: unknown[]) => ({ _tag: "Chunk", requestId, values });

beforeEach(() => {
  sockets = [];
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("connectEngine", () => {
  it("asks for the ticket with a POST and the bearer token", async () => {
    const fetchFake = fakeFetch();
    const pending = connectEngine("http://127.0.0.1:4100", "secret", { fetch: fetchFake, WebSocket: FakeWebSocket });
    await tick();
    sockets[0].open();
    await pending;
    expect(fetchFake).toHaveBeenCalledTimes(1);
    expect(fetchFake).toHaveBeenCalledWith("http://127.0.0.1:4100/api/auth/websocket-ticket", {
      method: "POST",
      headers: { Authorization: "Bearer secret" },
    });
  });

  it("opens ws:// with the ticket encoded, and wss:// for https", async () => {
    await connected("http://127.0.0.1:4100");
    expect(sockets[0].url).toBe(`ws://127.0.0.1:4100/ws?orchestrationProtocol=2&wsTicket=${encodeURIComponent(TICKET)}`);
    expect(sockets[0].url).toContain("wsTicket=a%2Bb%2Fc%3D%3D");

    await connected("https://engine.example/");
    expect(sockets[1].url).toBe(`wss://engine.example/ws?orchestrationProtocol=2&wsTicket=${encodeURIComponent(TICKET)}`);
  });

  it("resolves only once the socket is open", async () => {
    const settled = vi.fn();
    const pending = connectEngine("http://x", "t", { fetch: fakeFetch(), WebSocket: FakeWebSocket }).then(settled);
    await tick();
    expect(settled).not.toHaveBeenCalled();
    sockets[0].open();
    await pending;
    expect(settled).toHaveBeenCalledTimes(1);
  });

  it("rejects with the status and the start of the body when the ticket is refused", async () => {
    const body = "x".repeat(500);
    const failure = connectEngine("http://x", "t", {
      fetch: fakeFetch({ ok: false, status: 401, text: body }),
      WebSocket: FakeWebSocket,
    });
    await expect(failure).rejects.toBeInstanceOf(EngineCallError);
    await expect(failure).rejects.toThrow(`ticket 401 ${"x".repeat(300)}`);
    const error = await failure.catch((e: unknown) => e);
    expect((error as Error).message).toHaveLength("ticket 401 ".length + 300);
    expect(sockets).toHaveLength(0);
  });

  it("rejects when the ticket reply holds no ticket", async () => {
    const failure = connectEngine("http://x", "t", { fetch: fakeFetch({ body: { expiresAt: "soon" } }), WebSocket: FakeWebSocket });
    await expect(failure).rejects.toThrow("ticket reply has no ticket");
  });

  it("rejects when the ticket request cannot be made", async () => {
    const down = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    await expect(connectEngine("http://x", "t", { fetch: down, WebSocket: FakeWebSocket })).rejects.toThrow(
      "ticket request failed: Failed to fetch",
    );
  });

  it("rejects when the socket fails or closes before it opens", async () => {
    const failed = connectEngine("http://x", "t", { fetch: fakeFetch(), WebSocket: FakeWebSocket });
    await tick();
    sockets[0].onerror?.({} as Event);
    await expect(failed).rejects.toBeInstanceOf(EngineCallError);

    const closed = connectEngine("http://x", "t", { fetch: fakeFetch(), WebSocket: FakeWebSocket });
    await tick();
    sockets[1].drop(1006, "refused");
    await expect(closed).rejects.toThrow("closed before it opened: refused");
  });
});

describe("the engine's words", () => {
  it("never carry its maker's product name to the screen", () => {
    const said = "The T3 Code server could not read or write its database (SQLITE_IOERR). T3 Code creates a new database on the next start.";
    expect(causeMessage([{ _tag: "Fail", error: { message: said } }])).toBe("The engine could not read or write its database (SQLITE_IOERR). The engine creates a new database on the next start.");
    expect(messageOf("engine-failed: log: the T3 Code database is damaged, quit T3 Code")).toBe("engine-failed: log: the engine database is damaged, quit the engine");
  });
});

describe("an engine that answers nothing", () => {
  afterEach(() => void vi.useRealTimers());

  it("does not hold the connection for good, at the ticket or at the socket", async () => {
    vi.useFakeTimers();
    const silent = (() => new Promise<never>(() => {})) as unknown as typeof fetch;
    const noTicket = expect(connectEngine("http://x", "t", { fetch: silent, WebSocket: FakeWebSocket })).rejects.toThrow("did not answer in time");
    await vi.advanceTimersByTimeAsync(20_000);
    await noTicket;
    const noSocket = expect(connectEngine("http://x", "t", { fetch: fakeFetch(), WebSocket: FakeWebSocket })).rejects.toThrow("did not answer in time");
    await vi.advanceTimersByTimeAsync(20_000);
    await noSocket;
    expect(sockets.at(-1)!.closeCalls).toBeGreaterThan(0);
  });
});

describe("requests", () => {
  it("sends a Request frame with an increasing decimal id", async () => {
    const { conn, ws } = await connected();
    void conn.call("server.getConfig", {});
    void conn.call("projects.mutate", { type: "project.create" });
    expect(ws.sent).toEqual([
      { _tag: "Request", id: "1", tag: "server.getConfig", payload: {}, headers: [] },
      { _tag: "Request", id: "2", tag: "projects.mutate", payload: { type: "project.create" }, headers: [] },
    ]);
  });

  it("resolves a call with the Exit's value", async () => {
    const { conn, ws } = await connected();
    const result = conn.call<{ providers: string[] }>("server.getConfig", {});
    ws.deliver(success("1", { providers: ["claudeAgent"] }));
    await expect(result).resolves.toEqual({ providers: ["claudeAgent"] });
  });

  it("rejects a call with the message found in the failure's cause", async () => {
    const { conn, ws } = await connected();
    const result = conn.call("projects.mutate", {});
    const cause = { _tag: "Fail", failure: { error: { _tag: "ProjectError", message: "Workspace X already belongs to project Y" } } };
    ws.deliver({ _tag: "Exit", requestId: "1", exit: { _tag: "Failure", cause } });
    const error = await result.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(EngineCallError);
    expect((error as EngineCallError).message).toBe("Workspace X already belongs to project Y");
    expect((error as EngineCallError).cause).toEqual(cause);
  });

  it("keeps two calls apart by their ids", async () => {
    const { conn, ws } = await connected();
    const first = conn.call("a", {});
    const second = conn.call("b", {});
    ws.deliver([success("2", "second"), success("1", "first")]);
    await expect(first).resolves.toBe("first");
    await expect(second).resolves.toBe("second");
  });

  it("rejects the call alone when the socket cannot take the request", async () => {
    const { conn, ws } = await connected();
    ws.failSend = true;
    await expect(conn.call("a", {})).rejects.toThrow("The engine did not take the request: socket is not open");
    expect(conn.closed).toBe(false);
  });
});

describe("streams", () => {
  it("hands values to onValue in order and Acks each chunk", async () => {
    const { conn, ws } = await connected();
    const heard: unknown[] = [];
    const stream = conn.stream("orchestration.subscribeThread", { threadId: "t1" }, (v) => heard.push(v));
    expect(ws.sent[0]).toEqual({
      _tag: "Request",
      id: "1",
      tag: "orchestration.subscribeThread",
      payload: { threadId: "t1" },
      headers: [],
    });
    const delta = { kind: "text-delta", sequence: 150, target: "message", id: "m1", offset: 0, chunk: "Hi" };
    ws.deliver(chunk("1", { kind: "snapshot" }, delta));
    ws.deliver(chunk("1", { kind: "event", sequence: 151 }));
    expect(heard).toEqual([{ kind: "snapshot" }, delta, { kind: "event", sequence: 151 }]);
    expect(ws.sent.slice(1)).toEqual([
      { _tag: "Ack", requestId: "1" },
      { _tag: "Ack", requestId: "1" },
    ]);

    ws.deliver(success("1"));
    await expect(stream.done).resolves.toBeUndefined();
  });

  it("parses a value sent as JSON text and passes any other value as it is", async () => {
    const { conn, ws } = await connected();
    const heard: unknown[] = [];
    conn.stream("s", {}, (v) => heard.push(v));
    ws.deliver(chunk("1", JSON.stringify({ kind: "text-delta", chunk: "Hi" }), 7, "not json", { already: "parsed" }));
    expect(heard).toEqual([{ kind: "text-delta", chunk: "Hi" }, 7, "not json", { already: "parsed" }]);
  });

  it("reads an array of frames in one message, in order", async () => {
    const { conn, ws } = await connected();
    const heard: unknown[] = [];
    const stream = conn.stream("s", {}, (v) => heard.push(v));
    const call = conn.call("c", {});
    ws.deliver([chunk("1", "a"), chunk("1", "b"), success("2", 42), success("1")]);
    expect(heard).toEqual(["a", "b"]);
    await expect(call).resolves.toBe(42);
    await expect(stream.done).resolves.toBeUndefined();
  });

  it("rejects done when the engine fails the stream", async () => {
    const { conn, ws } = await connected();
    const stream = conn.stream("s", {}, () => {});
    const rejection = expect(stream.done).rejects.toThrow("thread not found");
    ws.deliver({ _tag: "Exit", requestId: "1", exit: { _tag: "Failure", cause: [{ message: "thread not found" }] } });
    await rejection;
  });

  it("keeps going when onValue throws", async () => {
    const { conn, ws } = await connected();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const heard: unknown[] = [];
    conn.stream("s", {}, (v) => {
      heard.push(v);
      if (v === "boom") throw new Error("listener bug");
    });
    ws.deliver(chunk("1", "boom", "after"));
    expect(heard).toEqual(["boom", "after"]);
    expect(warn).toHaveBeenCalledTimes(1);
    expect(ws.sent.filter((f) => f._tag === "Ack")).toHaveLength(1);
  });

  it("Acks a chunk for a call that is not a stream and ignores its values", async () => {
    const { conn, ws } = await connected();
    const call = conn.call("c", {});
    ws.deliver(chunk("1", "ignored"));
    expect(ws.sent[1]).toEqual({ _tag: "Ack", requestId: "1" });
    ws.deliver(success("1", "end"));
    await expect(call).resolves.toBe("end");
  });

  it("cancel sends Interrupt, resolves done, and ignores what comes after", async () => {
    const { conn, ws } = await connected();
    const heard: unknown[] = [];
    const stream = conn.stream("s", {}, (v) => heard.push(v));
    ws.deliver(chunk("1", "before"));
    stream.cancel();
    expect(ws.sent[ws.sent.length - 1]).toEqual({ _tag: "Interrupt", requestId: "1" });
    await expect(stream.done).resolves.toBeUndefined();

    const sentBefore = ws.sent.length;
    ws.deliver(chunk("1", "late"));
    ws.deliver(success("1"));
    expect(heard).toEqual(["before"]);
    expect(ws.sent).toHaveLength(sentBefore);

    stream.cancel();
    expect(ws.sent).toHaveLength(sentBefore);
  });

  it("stops the rest of a chunk, and its Ack, when onValue cancels the stream", async () => {
    const { conn, ws } = await connected();
    const heard: unknown[] = [];
    // eslint-disable-next-line prefer-const -- the listener needs the stream it is part of
    let stream: ReturnType<EngineConnection["stream"]>;
    stream = conn.stream("s", {}, (v) => {
      heard.push(v);
      stream.cancel();
    });
    ws.deliver(chunk("1", "one", "two"));
    expect(heard).toEqual(["one"]);
    expect(ws.sent.map((f) => f._tag)).toEqual(["Request", "Interrupt"]);
  });
});

describe("keep-alive and strangers", () => {
  it("answers a Ping with a Pong", async () => {
    const { ws } = await connected();
    ws.deliver({ _tag: "Ping" });
    expect(ws.sent).toEqual([{ _tag: "Pong" }]);
  });

  it("ignores an unknown request id, an unknown tag, and a Pong", async () => {
    const { conn, ws } = await connected();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    ws.deliver(chunk("99", "x"));
    ws.deliver(success("99"));
    ws.deliver({ _tag: "Pong" });
    ws.deliver({ _tag: "Mystery", requestId: "1" });
    expect(ws.sent).toEqual([]);
    expect(conn.closed).toBe(false);
    expect(warn).not.toHaveBeenCalled();
  });

  it("survives a message that is not JSON", async () => {
    const { conn, ws } = await connected();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    ws.onmessage?.({ data: "{not json" } as MessageEvent);
    expect(conn.closed).toBe(false);
  });
});

describe("closing", () => {
  it("rejects every pending call and stream, and tells onClose once", async () => {
    const { conn, ws } = await connected();
    const heard = vi.fn();
    conn.onClose(heard);
    const call = conn.call("c", {});
    const stream = conn.stream("s", {}, () => {});
    const rejections = [
      expect(call).rejects.toThrow("The engine's connection closed: going away"),
      expect(stream.done).rejects.toThrow("The engine's connection closed: going away"),
    ];

    ws.drop(1001, "going away");
    await Promise.all(rejections);
    expect(conn.closed).toBe(true);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(heard).toHaveBeenCalledWith("going away");

    // The error event that follows a close, and a second close, say nothing more.
    ws.onerror?.({} as Event);
    ws.drop(1006);
    conn.close();
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it("closes on a socket error after it opened", async () => {
    const { conn, ws } = await connected();
    const heard = vi.fn();
    conn.onClose(heard);
    const call = conn.call("c", {});
    const rejection = expect(call).rejects.toBeInstanceOf(EngineCallError);
    ws.onerror?.({} as Event);
    await rejection;
    expect(conn.closed).toBe(true);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(ws.closeCalls).toBeGreaterThan(0);
  });

  it("close() closes the socket, rejects what is pending and notifies the listeners", async () => {
    const { conn, ws } = await connected();
    const heard = vi.fn();
    const forgotten = vi.fn();
    conn.onClose(heard);
    conn.onClose(forgotten)();
    const call = conn.call("c", {});
    const rejection = expect(call).rejects.toThrow("The engine's connection closed");
    conn.close();
    await rejection;
    expect(ws.closeCalls).toBeGreaterThan(0);
    expect(conn.closed).toBe(true);
    expect(heard).toHaveBeenCalledTimes(1);
    expect(forgotten).not.toHaveBeenCalled();
    ws.drop(1000);
    expect(heard).toHaveBeenCalledTimes(1);
  });

  it("rejects a call or a stream made after the close, at once", async () => {
    const { conn, ws } = await connected();
    conn.close();
    const sentBefore = ws.sent.length;
    await expect(conn.call("c", {})).rejects.toBeInstanceOf(EngineCallError);
    const stream = conn.stream("s", {}, () => {});
    await expect(stream.done).rejects.toBeInstanceOf(EngineCallError);
    expect(() => stream.cancel()).not.toThrow();
    expect(ws.sent).toHaveLength(sentBefore);
  });

  it("tells a listener added after the close, once", async () => {
    const { conn, ws } = await connected();
    ws.drop(1006, "lost");
    const late = vi.fn();
    conn.onClose(late);
    expect(late).toHaveBeenCalledTimes(1);
    expect(late).toHaveBeenCalledWith("lost");
  });

  it("does not let a throwing listener keep the others from hearing", async () => {
    const { conn, ws } = await connected();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const second = vi.fn();
    conn.onClose(() => {
      throw new Error("listener bug");
    });
    conn.onClose(second);
    ws.drop();
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("ignores frames that arrive after the close", async () => {
    const { conn, ws } = await connected();
    conn.close();
    ws.deliver({ _tag: "Ping" });
    expect(ws.sent).toEqual([]);
  });
});

describe("causeMessage", () => {
  it("finds the first message depth-first through objects and arrays", () => {
    const cause = [{ _tag: "Sequential", left: { _tag: "Empty" }, right: { _tag: "Fail", error: { cause: [{ message: "deep" }] } } }];
    expect(causeMessage(cause)).toBe("deep");
    expect(causeMessage({ error: { message: "inner" }, message: "outer" })).toBe("inner");
    expect(causeMessage({ message: "top", error: { message: "inner" } })).toBe("top");
  });

  it("skips a message that is not text", () => {
    expect(causeMessage({ message: { code: 3 }, error: { message: "text" } })).toBe("text");
  });

  it("falls back to the JSON, cut to 300 characters", () => {
    expect(causeMessage({ _tag: "Die", defect: 7 })).toBe('{"_tag":"Die","defect":7}');
    const long = causeMessage({ blob: "y".repeat(1000) });
    expect(long).toHaveLength(300);
    expect(long.startsWith('{"blob":"yyy')).toBe(true);
  });

  it("copes with a cause that has no JSON", () => {
    expect(causeMessage(undefined)).toBe("undefined");
    expect(causeMessage(null)).toBe("null");
    const cycle: Record<string, unknown> = { a: 1 };
    cycle.self = cycle;
    expect(causeMessage(cycle)).toBe("[object Object]");
  });
});
