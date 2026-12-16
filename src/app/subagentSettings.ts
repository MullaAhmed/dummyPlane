import { toastError } from "@/lib/errorToast";
import { createStore, useStore } from "zustand";
import { messages } from "@/i18n";
import { setSubagentTerminals } from "@/ipc/app";
import { getSetting, setSetting } from "@/ipc/db";
import { appMessages } from "./messages";

const TERMINALS_KEY = "agents.subagentTerminals";
const MAX_KEY = "agents.maxSpawned";
const STOP_FINISHED_KEY = "agents.stopFinished";
const STOP_IDLE_KEY = "agents.stopIdle";

/** Sub-agents opened with spawn_agent that may run at once, all trees together. */
export const DEFAULT_MAX_SPAWNED = 6;
/** What the Settings menu offers for that cap. */
export const MAX_SPAWNED_CHOICES: readonly number[] = [2, 4, 6, 8, 12];

interface SubagentSettings {
  /**
   * "Sub-agents open as terminals": Claude's built-in Agent/Task tool, its
   * Workflow tool and a skill that forks into a sub-agent (`context: fork`, or
   * seen forking, as /code-review) are denied (a PreToolUse hook, decided in Rust)
   * and agents delegate with spawn_agent. Off, they run and show as read-only mirrors.
   */
  terminals: boolean;
  maxSpawned: number;
  /**
   * "Stop finished agents": a sub-agent that reported done and shrank to its card stops its process a minute later,
   * its screen and conversation kept (`@/agents/finishedStop`). Off, finished agents run on until closed.
   */
  stopFinished: boolean;
  /**
   * "Stop idle agents": a Claude agent idle for ten minutes, with no background task, cron or sub-agent running,
   * stops its process, its screen and conversation kept (`@/agents/idleStop`); a message or an expand wakes it.
   * Off, idle agents run on.
   */
  stopIdle: boolean;
}

export const subagentSettingsStore = createStore<SubagentSettings>()(() => ({ terminals: true, maxSpawned: DEFAULT_MAX_SPAWNED, stopFinished: true, stopIdle: true }));
export const useSubagentSettings = <T,>(selector: (s: SubagentSettings) => T) => useStore(subagentSettingsStore, selector);

const message = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** A whole number of 1 at least, else the default. */
export function readMaxSpawned(raw: unknown): number {
  return typeof raw === "number" && Number.isInteger(raw) && raw >= 1 ? raw : DEFAULT_MAX_SPAWNED;
}

/** Tells Rust whether to deny the built-in sub-agents; a failure leaves its default (on). */
function pushToHooks(on: boolean) {
  return setSubagentTerminals(on).catch((error: unknown) => console.warn(`sub-agent terminals: ${message(error)}`));
}

/** At boot. An unreadable setting keeps the defaults. */
export async function loadSubagentSettings() {
  try {
    const [terminals, max, stopFinished, stopIdle] = await Promise.all([
      getSetting<unknown>(TERMINALS_KEY),
      getSetting<unknown>(MAX_KEY),
      getSetting<unknown>(STOP_FINISHED_KEY),
      getSetting<unknown>(STOP_IDLE_KEY),
    ]);
    subagentSettingsStore.setState({ terminals: terminals !== false, maxSpawned: readMaxSpawned(max), stopFinished: stopFinished !== false, stopIdle: stopIdle !== false });
  } catch (error) {
    console.warn(`sub-agent settings: ${message(error)}`);
  }
  await pushToHooks(subagentSettingsStore.getState().terminals);
}

const saved = (key: string, value: unknown) =>
  setSetting(key, value).catch((error: unknown) => toastError(messages(appMessages).settingNotSaved, { error, next: messages(appMessages).settingForNow }));

export async function setSubagentTerminalsSetting(terminals: boolean) {
  subagentSettingsStore.setState({ terminals });
  await Promise.all([pushToHooks(terminals), saved(TERMINALS_KEY, terminals)]);
}

export async function setMaxSpawned(maxSpawned: number) {
  subagentSettingsStore.setState({ maxSpawned: readMaxSpawned(maxSpawned) });
  await saved(MAX_KEY, subagentSettingsStore.getState().maxSpawned);
}

export async function setStopFinished(stopFinished: boolean) {
  subagentSettingsStore.setState({ stopFinished });
  await saved(STOP_FINISHED_KEY, stopFinished);
}

export async function setStopIdle(stopIdle: boolean) {
  subagentSettingsStore.setState({ stopIdle });
  await saved(STOP_IDLE_KEY, stopIdle);
}
