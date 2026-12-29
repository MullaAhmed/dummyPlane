import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { EngineConnection } from "@/engine/connection";
import { choosePeriod, forgetSpending, readSpending, SPENDING_FRESH, spendingStore } from "./spendingStore";

vi.mock("@excalidraw/excalidraw", () => ({}));

const NOW = Date.parse("2026-12-30T10:00:00.000Z");
const answer = (costUsd: number, refreshing = false, readAt = NOW) => ({
  readAt: new Date(readAt).toISOString(),
  buckets: [{ day: "2026-12-30", provider: "claude", model: "claude-opus-5-6", totals: { uncachedInputTokens: 5 }, costUsd, records: 1, unpricedRecords: 0 }],
  sources: [{ status: "ok", ...(refreshing ? { refreshing: true } : {}) }],
  pricing: { status: "fresh" },
});
const engine = (call: (tag: string, payload: Record<string, unknown>) => unknown) => ({ call: vi.fn(async (tag: string, payload: Record<string, unknown>) => call(tag, payload)) }) as unknown as EngineConnection & { call: ReturnType<typeof vi.fn> };
const asked = (connection: { call: ReturnType<typeof vi.fn> }) => connection.call.mock.calls.map(([tag, { provisional, awaitRefresh }]) => [tag, provisional ?? null, awaitRefresh ?? null]);
const cost = () => spendingStore.getState().read[30]?.costUsd;

beforeEach(() => {
  forgetSpending();
  choosePeriod(30);
  vi.spyOn(console, "warn").mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

it("shows the engine's last count at once, then the new one it counts behind it", async () => {
  const seen: (number | undefined)[] = [];
  const stop = spendingStore.subscribe(() => seen.push(cost()));
  const connection = engine((_, payload) => (payload.provisional ? answer(1, true) : answer(2)));
  await readSpending(connection, 30, { fresh: false, now: NOW });
  stop();
  expect(asked(connection)).toEqual([["server.getUsageSummary", true, null], ["server.getUsageSummary", null, true]]);
  expect(seen).toContain(1);
  expect(cost()).toBe(2);
  expect(spendingStore.getState().reading[30]).toBe(false);
});

it("asks no more than once a minute by itself, and at once when the person asks", async () => {
  const connection = engine(() => answer(1));
  await readSpending(connection, 30, { fresh: false, now: NOW });
  await readSpending(connection, 30, { fresh: false, now: NOW + SPENDING_FRESH - 1 });
  expect(connection.call).toHaveBeenCalledTimes(1);
  await readSpending(connection, 30, { fresh: true, now: NOW + 10 });
  await readSpending(connection, 30, { fresh: false, now: NOW + SPENDING_FRESH });
  expect(asked(connection)).toEqual([["server.getUsageSummary", true, null], ["server.getUsageSummary", null, true], ["server.getUsageSummary", true, null]]);
});

it("keeps what it read when the engine does not answer, and says why", async () => {
  await readSpending(engine(() => answer(3)), 30, { fresh: false, now: NOW });
  const down = engine(() => {
    throw new Error("scanFailed");
  });
  await readSpending(down, 30, { fresh: true, now: NOW });
  expect(cost()).toBe(3);
  expect(spendingStore.getState()).toMatchObject({ reading: { 30: false }, failed: { 30: new Error("scanFailed") } });
});

it("hears the last read alone: an earlier one that answers late changes nothing, nor one after the permission was taken back", async () => {
  let late!: (value: unknown) => void;
  const slow = engine(() => new Promise((resolve) => (late = resolve)));
  const first = readSpending(slow, 30, { fresh: false, now: NOW });
  await readSpending(engine(() => answer(2)), 30, { fresh: true, now: NOW });
  late(answer(9));
  await first;
  expect(cost()).toBe(2);
  const second = readSpending(slow, 30, { fresh: true, now: NOW });
  await Promise.resolve();
  forgetSpending();
  late(answer(9));
  await second;
  expect(spendingStore.getState().read).toEqual({});
});
