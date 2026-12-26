import { createStore, useStore } from "zustand";
import type { EngineConnection } from "./connection";

/**
 * Whether the engine may read what the person's Claude used (its saved sessions, and its sign-in for the limits): what the
 * Chat view's Usage page counts. The engine reads nothing until each of its instances says "allowed", and saying so takes
 * the right to change instances, which the page must not have: the person answers the page's own question in the page, in
 * dummyPlane's window alone, and the app writes the answer (`answerUsageRead`), on every instance it registers from then on
 * too (`./engine.ts`). Changing it ends no chat: the engine makes an instance again only when its setup changes.
 */
export type UsageRead = "allowed" | "denied";

const KEY = "dp.usageRead";

const kept = (): UsageRead | null => {
  const value = typeof localStorage === "undefined" ? null : localStorage.getItem(KEY);
  return value === "allowed" || value === "denied" ? value : null;
};

export const usageReadStore = createStore<{ answer: UsageRead | null }>()(() => ({ answer: kept() }));
export const useUsageRead = () => useStore(usageReadStore, (s) => s.answer);

/** The answer as an instance holds it; nothing while the person has not said. */
export const usageAccess = (): { usageAccess?: UsageRead } => {
  const { answer } = usageReadStore.getState();
  return answer ? { usageAccess: answer } : {};
};

type Instance = { driver?: unknown } & Record<string, unknown>;

/** Keeps the person's answer and has every Claude of the running engine hold it. */
export async function answerUsageRead(answer: UsageRead, connection: Promise<EngineConnection>): Promise<void> {
  usageReadStore.setState({ answer });
  localStorage.setItem(KEY, answer);
  const engine = await connection;
  const { providerInstances } = await engine.call<{ providerInstances?: Record<string, Instance> }>("server.getSettings", {});
  // The engine's own Claude is asked for too, listed or not: left out, the page would ask again.
  for (const [instanceId, instance] of Object.entries({ claudeAgent: { driver: "claudeAgent" }, ...providerInstances } as Record<string, Instance>)) {
    if (instance.driver !== "claudeAgent" || instance.usageAccess === answer) continue;
    await engine.call("server.updateSettings", { patch: {}, providerInstanceMutation: { operation: "upsert", instanceId, instance: { ...instance, usageAccess: answer } } });
  }
}
