/*
 * Cases ported from upstream v0.1.16, packages/client-runtime/src/connection/supervisor.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import { superviseEngine, type EngineLink, type EngineSupervisor } from "../supervisor";
import { FakeConnection } from "./fakeConnection";

class Missing extends Error {}

/** The supervisor over engines made of nothing: `attempts` says what each connect does, the last one again after it. */
function harness(...attempts: (() => Promise<FakeConnection>)[]) {
  const connections: FakeConnection[] = [];
  const open = () => Promise.resolve(new FakeConnection());
  let next = 0;
  const connect = vi.fn(async () => {
    const attempt = attempts.length ? attempts[Math.min(next++, attempts.length - 1)] : open;
    const connection = await attempt();
    connections.push(connection);
    return connection;
  });
  const probe: Mock<(connection: unknown) => Promise<void>> = vi.fn(() => Promise.resolve());
  const supervisor = superviseEngine({ connect, probe, isBlocked: (error) => error instanceof Missing });
  const links: EngineLink[] = [];
  supervisor.onChange((link) => links.push(link));
  return { supervisor, connect, probe, connections, links };
}

const opens = () => Promise.resolve(new FakeConnection());
const fails = (message: string) => () => Promise.reject(new Error(message));
/** Lets every promise under way settle, no timer moved. */
const settle = () => vi.advanceTimersByTimeAsync(0);
const phases = (links: EngineLink[]) => links.map((link) => link.phase);

async function connected(supervisor: EngineSupervisor) {
  supervisor.want();
  await settle();
  expect(supervisor.link).toEqual({ phase: "connected", generation: 1 });
}

describe("the link to the engine", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("tries nothing until a chat wants it", async () => {
    const { supervisor, connect } = harness();
    await vi.advanceTimersByTimeAsync(60_000);
    supervisor.wake();
    await settle();
    expect(connect).not.toHaveBeenCalled();
    expect(supervisor.link).toEqual({ phase: "off" });
  });

  it("is one link however many chats want it", async () => {
    const { supervisor, connect } = harness();
    supervisor.want();
    supervisor.want();
    await settle();
    supervisor.want();
    await settle();
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it("takes a lost connection as passing, and connects again", async () => {
    const { supervisor, connections, connect } = harness();
    await connected(supervisor);
    connections[0].lose("socket closed");
    expect(supervisor.connection).toBeNull();
    expect(supervisor.link).toMatchObject({ phase: "waiting", attempt: 1 });
    await vi.advanceTimersByTimeAsync(250);
    expect(supervisor.link).toEqual({ phase: "connected", generation: 2 });
    expect(supervisor.connection).toBe(connections[1]);
    expect(connect).toHaveBeenCalledTimes(2);
  });

  it("tells each step of a reconnect once", async () => {
    const { supervisor, connections, links } = harness();
    await connected(supervisor);
    links.length = 0;
    connections[0].lose("socket closed");
    await vi.advanceTimersByTimeAsync(250);
    expect(phases(links)).toEqual(["waiting", "connecting", "connected"]);
  });

  it("does not call a connection lost while the PC slept a failure", async () => {
    let allow: (connection: FakeConnection) => void = () => undefined;
    const { supervisor, connections } = harness(opens, () => new Promise((resolve) => (allow = resolve)));
    await connected(supervisor);
    // Its socket closed while the PC slept: the close is heard before the wake.
    connections[0].lose("socket closed");
    expect(supervisor.link).toEqual({ phase: "waiting", attempt: 1, error: null });
    supervisor.wake();
    await settle();
    expect(supervisor.link).toEqual({ phase: "connecting", attempt: 1 });
    allow(new FakeConnection());
    await settle();
    expect(supervisor.link).toEqual({ phase: "connected", generation: 2 });
  });

  it("waits longer after each failure, up to 30 s, and says the last one", async () => {
    const { supervisor, connect } = harness(fails("engine-failed: no answer"));
    supervisor.want();
    await settle();
    expect(supervisor.link).toEqual({ phase: "waiting", attempt: 1, error: "engine-failed: no answer" });
    for (const [index, delay] of [250, 500, 1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000].entries()) {
      await vi.advanceTimersByTimeAsync(delay - 1);
      expect(connect).toHaveBeenCalledTimes(index + 1);
      await vi.advanceTimersByTimeAsync(1);
      expect(connect).toHaveBeenCalledTimes(index + 2);
    }
  });

  it("starts from the shortest wait again once a connection held for 30 s, not before", async () => {
    const { supervisor, connections } = harness(fails("one"), fails("two"), opens, opens, opens);
    supervisor.want();
    await vi.advanceTimersByTimeAsync(250 + 500);
    expect(supervisor.link.phase).toBe("connected");
    // An engine that falls over as soon as it answers must not be started four times a second.
    connections[0].lose("crashed");
    await vi.advanceTimersByTimeAsync(999);
    expect(supervisor.link.phase).toBe("waiting");
    await vi.advanceTimersByTimeAsync(1);
    expect(supervisor.link.phase).toBe("connected");
    await vi.advanceTimersByTimeAsync(30_000);
    connections[1].lose("crashed");
    await vi.advanceTimersByTimeAsync(250);
    expect(supervisor.link.phase).toBe("connected");
  });

  it("connects at once on Retry, whatever the wait", async () => {
    const { supervisor, connect } = harness(fails("engine-failed: no answer"), opens);
    supervisor.want();
    await settle();
    expect(supervisor.link.phase).toBe("waiting");
    supervisor.retryNow();
    await settle();
    expect(supervisor.link).toEqual({ phase: "connected", generation: 1 });
    // The wait it cut does not fire behind it.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(connect).toHaveBeenCalledTimes(2);
  });

  it("takes what breaks unexpectedly for a failure to try again after", async () => {
    const { supervisor } = harness(() => {
      throw new TypeError("undefined is not a function");
    }, opens);
    supervisor.want();
    await settle();
    expect(supervisor.link).toEqual({ phase: "waiting", attempt: 1, error: "undefined is not a function" });
    await vi.advanceTimersByTimeAsync(250);
    expect(supervisor.link.phase).toBe("connected");
  });

  it("stays idle when no attempt can help, until the person asks for one", async () => {
    const missing = new Missing("engine-missing: C:/app/engine/t3.exe");
    const { supervisor, connect } = harness(() => Promise.reject(missing), opens);
    supervisor.want();
    await settle();
    expect(supervisor.link).toEqual({ phase: "blocked", error: missing });
    await vi.advanceTimersByTimeAsync(3_600_000);
    expect(connect).toHaveBeenCalledTimes(1);
    supervisor.retryNow();
    await settle();
    expect(supervisor.link).toEqual({ phase: "connected", generation: 1 });
  });

  it("asks a live connection whether it answers when the PC wakes, and keeps it", async () => {
    const { supervisor, connect, probe, connections, links } = harness();
    await connected(supervisor);
    links.length = 0;
    supervisor.wake();
    await settle();
    expect(probe).toHaveBeenCalledTimes(1);
    expect(probe).toHaveBeenCalledWith(connections[0]);
    expect(connect).toHaveBeenCalledTimes(1);
    expect(connections[0].closed).toBe(false);
    expect(links).toEqual([]);
  });

  it("replaces at once a connection that no longer answers", async () => {
    const { supervisor, probe, connections } = harness();
    await connected(supervisor);
    probe.mockRejectedValueOnce(new Error("no answer"));
    supervisor.wake();
    await settle();
    expect(connections[0].closed).toBe(true);
    expect(supervisor.link).toEqual({ phase: "connected", generation: 2 });
    expect(supervisor.connection).toBe(connections[1]);
  });

  it("starts no second attempt when it wakes during one", async () => {
    let allow: (connection: FakeConnection) => void = () => undefined;
    const { supervisor, connect } = harness(() => new Promise((resolve) => (allow = resolve)));
    supervisor.want();
    supervisor.wake();
    supervisor.retryNow();
    await settle();
    allow(new FakeConnection());
    await settle();
    expect(connect).toHaveBeenCalledTimes(1);
    expect(supervisor.link).toEqual({ phase: "connected", generation: 1 });
  });

  it("stays off once released, whatever is under way", async () => {
    const { supervisor, connect, connections } = harness();
    await connected(supervisor);
    supervisor.wake();
    supervisor.release();
    supervisor.wake();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(supervisor.link).toEqual({ phase: "off" });
    expect(supervisor.connection).toBeNull();
    expect(connections[0].closed).toBe(true);
    expect(connect).toHaveBeenCalledTimes(1);
  });

  it("closes a connection that comes after it was released", async () => {
    let allow: (connection: FakeConnection) => void = () => undefined;
    const { supervisor } = harness(() => new Promise((resolve) => (allow = resolve)));
    supervisor.want();
    supervisor.release();
    const late = new FakeConnection();
    allow(late);
    await settle();
    expect(late.closed).toBe(true);
    expect(supervisor.link).toEqual({ phase: "off" });
  });
});
