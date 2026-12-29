/*
 * Cases ported from upstream v0.1.16, packages/client-runtime/src/rpc/client.test.ts,
 * rewritten against dummyPlane's own code.
 * Copyright (c) 2026 T3 Tools Inc. MIT License: see src/engine/ported/LICENSE.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { followStream, type Follow } from "../follow";
import { superviseEngine } from "../supervisor";
import { FakeConnection } from "./fakeConnection";

/** The failures of an `Exit`, as the engine writes them: what it refuses, and what broke in it. */
const REFUSED = [{ _tag: "Fail", error: { _tag: "ThreadError", message: "no such thread" } }];
const BROKEN = [{ _tag: "Die", defect: { message: "a chunk failed to decode" } }];

const settle = () => vi.advanceTimersByTimeAsync(0);

async function follow(options: Partial<Follow> = {}) {
  const connections: FakeConnection[] = [];
  const supervisor = superviseEngine({
    connect: () => {
      const connection = new FakeConnection();
      connections.push(connection);
      return Promise.resolve(connection);
    },
    probe: () => Promise.resolve(),
    isBlocked: () => false,
  });
  const heard: unknown[] = [];
  const stop = followStream(supervisor, { tag: "orchestration.subscribeShell", payload: () => ({}), onValue: (value) => heard.push(value), ...options });
  supervisor.want();
  await settle();
  return { supervisor, connections, heard, stop };
}

describe("a stream that outlives its connection", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("waits for a connection, then opens on it once", async () => {
    const { connections, heard } = await follow();
    expect(connections[0].streams).toHaveLength(1);
    expect(connections[0].streams[0].tag).toBe("orchestration.subscribeShell");
    connections[0].streams[0].give("a");
    expect(heard).toEqual(["a"]);
  });

  it("goes on over the next connection, and never again on the lost one", async () => {
    const { connections, heard } = await follow();
    connections[0].streams[0].give("a");
    connections[0].lose("socket closed");
    await vi.advanceTimersByTimeAsync(250);
    expect(connections).toHaveLength(2);
    expect(connections[1].streams).toHaveLength(1);
    connections[1].streams[0].give("b");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(connections[0].streams).toHaveLength(1);
    expect(connections[1].streams).toHaveLength(1);
    expect(heard).toEqual(["a", "b"]);
  });

  it("asks from where it stopped", async () => {
    let last = 0;
    const { connections } = await follow({ payload: () => ({ afterSequence: last }), onValue: (value) => (last = value as number) });
    connections[0].streams[0].give(7);
    connections[0].lose("socket closed");
    await vi.advanceTimersByTimeAsync(250);
    expect(connections[1].streams[0].payload).toEqual({ afterSequence: 7 });
  });

  it("opens again on the same connection when the engine breaks it", async () => {
    const { connections, heard } = await follow();
    connections[0].streams[0].end(BROKEN);
    await vi.advanceTimersByTimeAsync(250);
    expect(connections).toHaveLength(1);
    expect(connections[0].streams).toHaveLength(2);
    connections[0].streams[1].give("after");
    expect(heard).toEqual(["after"]);
  });

  it("waits longer each time it breaks, though a value came first, and starts low on a new connection", async () => {
    const { connections } = await follow();
    for (const [index, delay] of [250, 500, 1_000, 2_000, 4_000, 8_000, 16_000, 30_000].entries()) {
      connections[0].streams[index].give("metadata");
      connections[0].streams[index].end(BROKEN);
      await vi.advanceTimersByTimeAsync(delay);
      expect(connections[0].streams).toHaveLength(index + 2);
      expect(connections[0].streams[index + 1].at - connections[0].streams[index].at).toBe(delay);
    }
    connections[0].lose("socket closed");
    await vi.advanceTimersByTimeAsync(250);
    connections[1].streams[0].end(BROKEN);
    await vi.advanceTimersByTimeAsync(250);
    expect(connections[1].streams).toHaveLength(2);
  });

  it("says a refusal without reconnecting, and rests until the next connection", async () => {
    const onRefused = vi.fn();
    const { supervisor, connections } = await follow({ onRefused });
    connections[0].streams[0].end(REFUSED);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(onRefused).toHaveBeenCalledTimes(1);
    expect(onRefused.mock.calls[0][0]).toMatchObject({ name: "EngineCallError", cause: REFUSED });
    expect(connections).toHaveLength(1);
    expect(connections[0].streams).toHaveLength(1);
    expect(supervisor.link).toEqual({ phase: "connected", generation: 1 });
    connections[0].lose("socket closed");
    await vi.advanceTimersByTimeAsync(250);
    expect(connections[1].streams).toHaveLength(1);
  });

  // Ours, not upstream's: a request the engine cannot read is a `Die` too, and never mends.
  it("says it once when it keeps breaking, and goes on trying", async () => {
    const onBroken = vi.fn();
    const { connections } = await follow({ onBroken });
    for (const [index, delay] of [250, 500, 1_000, 2_000].entries()) {
      expect(onBroken).toHaveBeenCalledTimes(index < 3 ? 0 : 1);
      connections[0].streams[index].end(BROKEN);
      await vi.advanceTimersByTimeAsync(delay);
    }
    expect(onBroken).toHaveBeenCalledTimes(1);
    expect(onBroken.mock.calls[0][0]).toMatchObject({ cause: BROKEN });
    expect(connections[0].streams).toHaveLength(5);
  });

  it("opens again when the engine ends it with nothing wrong", async () => {
    const { connections } = await follow();
    connections[0].streams[0].end();
    await vi.advanceTimersByTimeAsync(250);
    expect(connections[0].streams).toHaveLength(2);
  });

  it("hears nothing once stopped, and opens no more", async () => {
    const { connections, heard, stop } = await follow();
    stop();
    expect(connections[0].streams[0].cancelled).toBe(true);
    connections[0].streams[0].give("late");
    connections[0].lose("socket closed");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(heard).toEqual([]);
    expect(connections.flatMap((connection) => connection.streams)).toHaveLength(1);
  });
});
