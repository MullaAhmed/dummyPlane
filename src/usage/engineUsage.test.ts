import { afterEach, describe, expect, it, vi } from "vitest";
import type { EngineConnection } from "@/engine/connection";
import type { EngineSupervisor } from "@/engine/supervisor";
import { askLimits, engineUsageStore, followEngineUsage, forgetEngineUsage, LIMITS_FRESH, onePerHome, readProviders, type EngineReading } from "./engineUsage";

const AT = "2026-12-30T09:00:00.000Z";
const at = Date.parse(AT);
/** A Claude of the engine's, as upstream's `subscribeServerConfig` gives it (0.1.16). */
const claude = (instanceId: string, more: Record<string, unknown> = {}) => ({
  instanceId,
  driver: "claudeAgent",
  enabled: true,
  installed: true,
  auth: { status: "authenticated", email: "Me@Example.com" },
  usageLimits: {
    checkedAt: AT,
    windows: [
      { id: "five_hour", kind: "session", label: "Session", windowDurationMins: 300, usedPercent: 42, resetsAt: "2026-12-30T12:00:00.000Z" },
      { id: "seven_day_fable", kind: "weekly", label: "Weekly · Fable", usedPercent: 18 },
    ],
  },
  ...more,
});
/** The engine's Codex as dummyPlane has it: switched off. */
const codexOff = { instanceId: "codex", driver: "codex", enabled: false, auth: { status: "unknown" } };

afterEach(() => forgetEngineUsage());

describe("readProviders", () => {
  it("reads each Claude's windows as what is used, with when they reset and when they were read", () => {
    expect(readProviders([claude("claudeAgent"), claude("dp-1"), codexOff], { "dp-1": "D:/claude-work" })).toMatchObject([
      { instanceId: "claudeAgent", home: "", login: "me@example.com:", checkedAt: at, trouble: null, windows: [{ id: "five_hour", usedPercent: 42, resetsAt: Date.parse("2026-12-30T12:00:00.000Z") }, { id: "seven_day_fable", usedPercent: 18, resetsAt: null }] },
      { instanceId: "dp-1", home: "D:/claude-work" },
    ]);
  });

  it("says nothing of a Codex that is off, of a Claude that is off, nor of one not read yet", () => {
    const withLimits = { ...codexOff, usageLimits: claude("x").usageLimits };
    expect(readProviders([codexOff, withLimits, claude("off", { enabled: false }), claude("new", { usageLimits: undefined })], {})).toEqual([]);
    expect(readProviders(undefined, {})).toEqual([]);
  });

  it("tells a sign-in with no plan from a read that failed", () => {
    const none = (reason: string) => claude("a", { usageLimits: { checkedAt: AT, windows: [], unavailable: { reason } } });
    expect(readProviders([none("unsupported"), none("probeFailed")], {}).map((r) => r.trouble)).toEqual(["noPlan", "failed"]);
  });

  it("leaves out a window it cannot read, and keeps the others", () => {
    const limits = { checkedAt: AT, windows: [{ id: "five_hour" }, null, { id: "seven_day", usedPercent: 7 }] };
    expect(readProviders([claude("a", { usageLimits: limits })], {})[0].windows).toEqual([{ id: "seven_day", label: "seven_day", usedPercent: 7, resetsAt: null }]);
  });
});

/** An engine linked for good, whose stream the test plays. */
function linked() {
  let say: (value: unknown) => void = () => {};
  const asked: [string, unknown][] = [];
  const cancel = vi.fn();
  const connection = {
    closed: false,
    stream: (tag: string, payload: unknown, onValue: (value: unknown) => void) => {
      asked.push([tag, payload]);
      say = onValue;
      return { done: new Promise<void>(() => {}), cancel };
    },
  } as unknown as EngineConnection;
  const supervisor = { connection, link: { phase: "connected", generation: 1 }, onChange: () => () => {}, want: vi.fn() } as unknown as EngineSupervisor;
  return { supervisor, asked, cancel, say: (value: unknown) => say(value) };
}

describe("followEngineUsage", () => {
  it("keeps the readings as the engine gives them, whole then by what changed", () => {
    const engine = linked();
    const stop = followEngineUsage(engine.supervisor);
    expect(engine.asked[0][0]).toBe("subscribeServerConfig");
    expect(engineUsageStore.getState().readings).toBeNull();
    engine.say({ version: 1, type: "snapshot", config: { providers: [claude("dp-1")], settings: { providerInstances: { "dp-1": { driver: "claudeAgent", config: { homePath: "D:/work" } } } } } });
    expect(engineUsageStore.getState().readings).toMatchObject([{ instanceId: "dp-1", home: "D:/work" }]);
    // A turn went on: the same Claude, more used.
    const more = { checkedAt: "2026-12-30T09:05:00.000Z", windows: [{ id: "five_hour", usedPercent: 55 }] };
    engine.say({ version: 1, type: "providerStatusDeltas", payload: { providers: [claude("dp-1", { usageLimits: more })] } });
    expect(engineUsageStore.getState().readings![0].windows[0].usedPercent).toBe(55);
    // Its folder comes with the settings.
    engine.say({ version: 1, type: "settingsUpdated", payload: { settings: { providerInstances: {} } } });
    expect(engineUsageStore.getState().readings![0].home).toBe("");
    // What it has no use for changes nothing.
    const before = engineUsageStore.getState();
    engine.say({ version: 1, type: "keybindingsUpdated", payload: {} });
    expect(engineUsageStore.getState()).toBe(before);
    stop();
    expect(engine.cancel).toHaveBeenCalled();
  });

  it("never starts the engine by itself", () => {
    const engine = linked();
    followEngineUsage(engine.supervisor)();
    expect(engine.supervisor.want).not.toHaveBeenCalled();
  });
});

describe("askLimits", () => {
  const reading = (instanceId: string, home = "", checkedAt = 0, trouble: EngineReading["trouble"] = null): EngineReading => ({ instanceId, home, login: null, windows: [], checkedAt, trouble });
  const engine = (answer: () => Promise<unknown> = () => Promise.resolve({ providers: [] })) => {
    const call = vi.fn((_tag: string, _payload: unknown) => answer());
    return { connection: { call } as unknown as EngineConnection, asked: () => call.mock.calls.map(([tag, payload]) => [tag, (payload as { instanceId: string }).instanceId]) };
  };

  it("asks one Claude for each folder, however many kits share it, the PC's own by its plain one", async () => {
    const readings = [reading("dp-1"), reading("claudeAgent"), reading("dp-2"), reading("dp-3", "D:/work"), reading("dp-4", "D:/work")];
    expect(onePerHome(readings).map((r) => r.instanceId)).toEqual(["claudeAgent", "dp-3"]);
    engineUsageStore.setState({ readings });
    const { connection, asked } = engine();
    await askLimits(connection, { fresh: true, now: 1 });
    expect(asked()).toEqual([["server.refreshProviders", "claudeAgent"], ["server.refreshProviders", "dp-3"]]);
  });

  it("leaves a recent reading alone when a page opens, asks again for an old or a failed one, and always when the person asks", async () => {
    const now = 100 * LIMITS_FRESH;
    engineUsageStore.setState({ readings: [reading("a", "a", now - 1_000), reading("b", "b", now - LIMITS_FRESH), reading("c", "c", now - 1_000, "failed")] });
    const { connection, asked } = engine();
    await askLimits(connection, { fresh: false, now });
    expect(asked().map(([, id]) => id)).toEqual(["b", "c"]);
    // Asked a moment ago, whatever came of it.
    await askLimits(connection, { fresh: false, now: now + 1_000 });
    expect(asked()).toHaveLength(2);
    await askLimits(connection, { fresh: true, now: now + 2_000 });
    expect(asked()).toHaveLength(5);
  });

  it("says it is asking until the engine answered, and rejects when it does not", async () => {
    let fail: (error: Error) => void = () => {};
    const { connection } = engine(() => new Promise((_, reject) => (fail = reject)));
    const asked = askLimits(connection, { fresh: true });
    expect(engineUsageStore.getState().asking).toBe(true);
    fail(new Error("closed"));
    await expect(asked).rejects.toThrow("closed");
    expect(engineUsageStore.getState().asking).toBe(false);
  });
});
