import { createStore, useStore } from "zustand";
import type { EngineConnection } from "@/engine/connection";
import { DEFAULT_INSTANCE } from "@/engine/engine";
import { followStream } from "@/engine/follow";
import { engineLink } from "@/engine/link";
import type { EngineSupervisor } from "@/engine/supervisor";

/*
 * What the engine knows of the plans its chats run on: each of its Claudes (an instance, one for each kit) carries its
 * account's windows, read when the instance starts, again every few minutes, and as a turn of a chat goes on. It counts what
 * is used, as Claude Code does. Its Codex is switched off (`CODEX_OFF`, @/engine/engine.ts), so it says nothing of Codex:
 * that plan is read from Codex's own terminals (`./codexUsage.ts`).
 */

/** One window as the engine gives it (upstream's `ServerProviderUsageWindow`, 0.1.16). */
export interface EngineWindow {
  /** Claude Code's own name of it: `five_hour`, `seven_day`, `seven_day_fable`; `monthly_spend` for a spending cap. */
  id: string;
  label: string;
  usedPercent: number;
  resetsAt: number | null;
}

/** What one Claude of the engine says of its account. */
export interface EngineReading {
  instanceId: string;
  /** The Claude folder it runs in, "" for the PC's own. */
  home: string;
  /** Who is signed in there, for two folders on one account; null when the engine does not say. Kept in memory, never shown. */
  login: string | null;
  windows: EngineWindow[];
  checkedAt: number;
  /** Why there is no window: a sign-in with no plan (an API key), or a read that failed. */
  trouble: "noPlan" | "failed" | null;
}

type Raw = Record<string, unknown>;
const object = (value: unknown): Raw | null => (typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Raw) : null);
const text = (value: unknown): string | null => (typeof value === "string" && value ? value : null);
const instant = (value: unknown): number | null => {
  const at = typeof value === "string" ? Date.parse(value) : Number.NaN;
  return Number.isFinite(at) ? at : null;
};

function readWindow(raw: unknown): EngineWindow | null {
  const w = object(raw);
  const id = text(w?.id);
  if (!w || !id || typeof w.usedPercent !== "number" || !Number.isFinite(w.usedPercent)) return null;
  return { id, label: text(w.label) ?? id, usedPercent: w.usedPercent, resetsAt: instant(w.resetsAt) };
}

/** The readings of the Claudes among `providers`, each in the folder `homes` gives its instance. One that is off, or was not read yet, says nothing. */
export function readProviders(providers: unknown, homes: Readonly<Record<string, string>>): EngineReading[] {
  if (!Array.isArray(providers)) return [];
  return providers.flatMap((raw): EngineReading[] => {
    const p = object(raw);
    const limits = object(p?.usageLimits);
    const instanceId = text(p?.instanceId);
    const checkedAt = instant(limits?.checkedAt);
    if (!p || !limits || !instanceId || checkedAt === null || p.driver !== "claudeAgent" || p.enabled === false) return [];
    const auth = object(p.auth);
    const email = text(auth?.email)?.trim().toLowerCase();
    const windows = Array.isArray(limits.windows) ? limits.windows.flatMap((one) => readWindow(one) ?? []) : [];
    const reason = object(limits.unavailable)?.reason;
    return [
      {
        instanceId,
        home: homes[instanceId] ?? "",
        // The same login in two organizations has a plan in each.
        login: email ? `${email}:${text(auth?.workspaceId) ?? ""}` : null,
        windows,
        checkedAt,
        trouble: windows.length > 0 ? null : reason === "unsupported" ? "noPlan" : reason === "probeFailed" ? "failed" : null,
      },
    ];
  });
}

/** The Claude folder of each instance that has one of its own, from the engine's settings. */
export function readHomes(settings: unknown): Record<string, string> {
  const instances = object(object(settings)?.providerInstances) ?? {};
  return Object.fromEntries(
    Object.entries(instances).flatMap(([id, instance]) => {
      const home = text(object(object(instance)?.config)?.homePath);
      return home ? [[id, home]] : [];
    }),
  );
}

interface EngineUsageState {
  /** Null until the engine said: not started, or not connected yet. */
  readings: EngineReading[] | null;
  /** The account limits are being asked for again, by the person or by the page that opened. */
  asking: boolean;
}

export const engineUsageStore = createStore<EngineUsageState>()(() => ({ readings: null, asking: false }));
export const useEngineUsage = <T,>(selector: (state: EngineUsageState) => T): T => useStore(engineUsageStore, selector);

/** What the stream says that this needs, and none of the rest: no shortcuts, no commands nor skills, each change without the lists of models. */
const ASKED = { omitKeybindings: true, workspaceSnapshotsOnDemand: true, providerCatalogsOnDemand: true, providerCatalogDigests: true, providerStatusDeltas: true };

/** Follows the engine's accounts for as long as it is linked, never starting it: a chat, or the Usage page, does. Returns the stop. */
export function followEngineUsage(supervisor: EngineSupervisor = engineLink): () => void {
  let providers: unknown = [];
  let homes: Record<string, string> = {};
  return followStream(supervisor, {
    tag: "subscribeServerConfig",
    payload: () => ASKED,
    onValue: (value) => {
      const event = object(value);
      const payload = object(event?.payload);
      if (event?.type === "snapshot") {
        const config = object(event.config);
        providers = config?.providers;
        homes = readHomes(config?.settings);
      } else if (event?.type === "providerStatuses" || event?.type === "providerStatusDeltas") providers = payload?.providers;
      else if (event?.type === "settingsUpdated") homes = readHomes(payload?.settings);
      else return;
      engineUsageStore.setState({ readings: readProviders(providers, homes) });
    },
    onRefused: (error) => console.warn("the engine's account limits were refused", error),
    onBroken: (error) => console.warn("the engine's account limits keep breaking", error),
  });
}

/** A page that opens has the limits read again when they are older than this, and no more often. */
export const LIMITS_FRESH = 5 * 60_000;
/** Each read starts a Claude for a moment, which asks for its account's figures: never waited for longer. */
const READ_LIMIT = 45_000;
const askedAt = new Map<string, number>();

/** One Claude for each folder: the kits share accounts, and each one asked would start a Claude of its own. */
export function onePerHome(readings: readonly EngineReading[]): EngineReading[] {
  const byHome = new Map<string, EngineReading>();
  for (const reading of readings) {
    const known = byHome.get(reading.home);
    if (!known || reading.instanceId === DEFAULT_INSTANCE) byHome.set(reading.home, reading);
  }
  return [...byHome.values()];
}

/**
 * Has the engine read the account limits again; what it reads comes by the stream. `now`: the person asked, so whatever
 * their age. Rejects when the engine did not answer.
 */
export async function askLimits(connection: EngineConnection, { fresh, now = Date.now() }: { fresh: boolean; now?: number }): Promise<void> {
  const readings = engineUsageStore.getState().readings ?? [];
  const newest = (home: string) => Math.max(0, askedAt.get(home) ?? 0, ...readings.filter((r) => r.home === home && r.trouble !== "failed").map((r) => r.checkedAt));
  // Before the stream said anything, the PC's own Claude, which the engine always has.
  const due = (readings.length > 0 ? onePerHome(readings) : [{ instanceId: DEFAULT_INSTANCE, home: "" }]).filter(({ home }) => fresh || now - newest(home) >= LIMITS_FRESH);
  if (due.length === 0) return;
  for (const { home } of due) askedAt.set(home, now);
  engineUsageStore.setState({ asking: true });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("The engine did not answer in time")), READ_LIMIT);
  });
  try {
    await Promise.race([Promise.all(due.map(({ instanceId }) => connection.call("server.refreshProviders", { limitsOnly: true, instanceId, fresh, omitProviders: true }))), late]);
  } finally {
    clearTimeout(timer);
    engineUsageStore.setState({ asking: false });
  }
}

/** For the tests: as at the app's start. */
export function forgetEngineUsage() {
  askedAt.clear();
  engineUsageStore.setState({ readings: null, asking: false });
}
