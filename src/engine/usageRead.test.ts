// @vitest-environment happy-dom
import { beforeEach, expect, it } from "vitest";
import type { EngineConnection } from "./connection";
import { answerUsageRead, usageAccess, usageReadStore } from "./usageRead";

const INSTANCES = {
  claudeAgent: { driver: "claudeAgent", config: { launchArgs: "--a" } },
  "dp-1": { driver: "claudeAgent", config: { launchArgs: "--b", homePath: "C:/other" } },
  "dp-2": { driver: "claudeAgent", usageAccess: "allowed" },
  codex: { driver: "codex", enabled: false },
};

const engine = (providerInstances: object = INSTANCES) => {
  const calls: unknown[] = [];
  const call = (tag: string, payload: unknown) => {
    if (tag === "server.getSettings") return Promise.resolve({ providerInstances });
    calls.push(payload);
    return Promise.resolve({});
  };
  return { calls, connection: Promise.resolve({ call } as unknown as EngineConnection) };
};

beforeEach(() => {
  localStorage.clear();
  usageReadStore.setState({ answer: null });
});

it("says nothing of an instance until the person answered", () => {
  expect(usageAccess()).toEqual({});
});

it("writes the answer on each Claude that has another, and keeps the rest of its setup", async () => {
  const { calls, connection } = engine();
  await answerUsageRead("allowed", connection);
  expect(calls).toEqual([
    { patch: {}, providerInstanceMutation: { operation: "upsert", instanceId: "claudeAgent", instance: { ...INSTANCES.claudeAgent, usageAccess: "allowed" } } },
    { patch: {}, providerInstanceMutation: { operation: "upsert", instanceId: "dp-1", instance: { ...INSTANCES["dp-1"], usageAccess: "allowed" } } },
  ]);
  expect(usageAccess()).toEqual({ usageAccess: "allowed" });
  expect(localStorage.getItem("dp.usageRead")).toBe("allowed");
});

it("answers for the engine's own Claude when no setup lists it", async () => {
  const { calls, connection } = engine({ codex: INSTANCES.codex });
  await answerUsageRead("allowed", connection);
  expect(calls).toEqual([{ patch: {}, providerInstanceMutation: { operation: "upsert", instanceId: "claudeAgent", instance: { driver: "claudeAgent", usageAccess: "allowed" } } }]);
});

it("takes it back the same way", async () => {
  const { calls, connection } = engine();
  await answerUsageRead("denied", connection);
  expect(calls).toHaveLength(3);
  expect(usageAccess()).toEqual({ usageAccess: "denied" });
});
