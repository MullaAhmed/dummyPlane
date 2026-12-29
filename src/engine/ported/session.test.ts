/*
 * Cases ported from upstream v0.1.16, packages/client-runtime/src/rpc/session.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EngineInfo } from "@/ipc/engine";
import type { WebSocketLike } from "../client";

const mocks = vi.hoisted(() => ({ engineStart: vi.fn() }));
vi.mock("@/ipc/engine", () => ({ engineStart: mocks.engineStart }));

const INFO: EngineInfo = { url: "http://127.0.0.1:4100", token: "t", bridge: { command: "bridge", args: [], env: [] }, allowSettingsPath: "C:/allow.json", defaultPromptPath: "C:/prompt.md", kits: [] };

type Frame = { _tag: string; id?: string; tag?: string; requestId?: string };

/** The sockets the client opened, newest last; each opens by itself, and records what it was sent. */
let sockets: Socket[] = [];
class Socket implements WebSocketLike {
  onopen: WebSocketLike["onopen"] = null;
  onmessage: WebSocketLike["onmessage"] = null;
  onerror: WebSocketLike["onerror"] = null;
  onclose: WebSocketLike["onclose"] = null;
  readonly readyState = 1;
  readonly sent: Frame[] = [];
  constructor() {
    sockets.push(this);
    queueMicrotask(() => this.onopen?.({} as Event));
  }
  send(data: string) {
    this.sent.push(JSON.parse(data) as Frame);
  }
  close() {}
  drop() {
    this.onclose?.({ code: 1006, reason: "" } as CloseEvent);
  }
  deliver(frame: unknown) {
    this.onmessage?.({ data: JSON.stringify(frame) } as MessageEvent);
  }
  request(tag: string) {
    const frame = this.sent.find((one) => one.tag === tag);
    if (!frame?.id) throw new Error(`no request for ${tag}`);
    return frame.id;
  }
}

const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

describe("a connection to the engine, before it is ready and after a stream", () => {
  beforeEach(() => {
    vi.resetModules();
    sockets = [];
    mocks.engineStart.mockReset().mockResolvedValue(INFO);
    vi.stubGlobal("WebSocket", Socket);
    vi.stubGlobal("fetch", () => Promise.resolve(new Response(JSON.stringify({ ticket: "once" }))));
  });
  afterEach(() => void vi.unstubAllGlobals());

  it("is not ready when the socket closes before its settings are taken, and the next try starts over", async () => {
    const { ensureEngine } = await import("../engine");
    const first = ensureEngine();
    first.catch(() => undefined);
    await settle();
    expect(sockets[0].request("server.updateSettings")).toBe("1");
    sockets[0].drop();
    await expect(first).rejects.toThrow(/connection closed/);
    const second = ensureEngine();
    await settle();
    expect(sockets).toHaveLength(2);
    sockets[1].deliver({ _tag: "Exit", requestId: sockets[1].request("server.updateSettings"), exit: { _tag: "Success" } });
    await expect(second).resolves.toMatchObject({ closed: false });
  });

  it("goes on answering after a stream was let go with values still coming", async () => {
    const { connectEngine } = await import("../client");
    const connection = await connectEngine(INFO.url, INFO.token);
    const heard: unknown[] = [];
    const stream = connection.stream("orchestration.subscribeThread", {}, (value) => heard.push(value));
    const id = sockets[0].request("orchestration.subscribeThread");
    stream.cancel();
    for (let i = 0; i < 50; i++) sockets[0].deliver({ _tag: "Chunk", requestId: id, values: [i] });
    const answer = connection.call("server.getSettings", {});
    sockets[0].deliver({ _tag: "Exit", requestId: sockets[0].request("server.getSettings"), exit: { _tag: "Success", value: "settings" } });
    await expect(answer).resolves.toBe("settings");
    expect(heard).toEqual([]);
  });
});
