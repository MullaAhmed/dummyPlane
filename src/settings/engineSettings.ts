import { useEffect } from "react";
import { createStore, useStore } from "zustand";
import { engineLink } from "@/engine/link";
import { SNOOZE_SETTINGS, type SnoozeSetting } from "@/engine/manage/snooze";
import { messages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { settingsMessages } from "./messages";

/*
 * The settings of a chat the engine keeps and applies itself, to every chat, whoever draws it: settling and snoozing
 * (Settings > Chat). Read from the engine while the page that shows them is open, and written back to it.
 */

/** The most snooze choices the engine keeps, and the longest one in minutes (30 days). */
export const MOST_SNOOZE_CHOICES = 8;
export const LONGEST_SNOOZE = 30 * 24 * 60;

export interface EngineSettings {
  snoozePresets: readonly SnoozeSetting[];
  snoozeLimitedThreads: boolean;
  sidebarAutoSettleOnMerge: boolean;
  /** Null: quiet chats are never settled. */
  sidebarAutoSettleAfterDays: number | null;
  sidebarAutoSettleKeepPullRequests: boolean;
}

/** The engine's own defaults, where it says nothing. */
const DEFAULTS: EngineSettings = {
  snoozePresets: SNOOZE_SETTINGS,
  snoozeLimitedThreads: false,
  sidebarAutoSettleOnMerge: true,
  sidebarAutoSettleAfterDays: 7,
  sidebarAutoSettleKeepPullRequests: false,
};

/** Null until the engine has said: its rows are greyed until then. */
export const engineSettingsStore = createStore<{ values: EngineSettings | null }>()(() => ({ values: null }));

const read = (said: Partial<EngineSettings>): EngineSettings => Object.fromEntries((Object.keys(DEFAULTS) as (keyof EngineSettings)[]).map((name) => [name, said[name] === undefined ? DEFAULTS[name] : said[name]])) as unknown as EngineSettings;

export async function readEngineSettings() {
  const connection = engineLink.connection;
  if (!connection) return;
  try {
    engineSettingsStore.setState({ values: read(await connection.call<Partial<EngineSettings>>("server.getSettings", {})) });
  } catch (error) {
    console.warn("the engine's chat settings not read", error);
  }
}

/** Shown at once, and put back if the engine does not take it. */
export async function setEngineSetting<K extends keyof EngineSettings>(name: K, value: EngineSettings[K]) {
  const before = engineSettingsStore.getState().values;
  const connection = engineLink.connection;
  if (!before || !connection) return;
  engineSettingsStore.setState({ values: { ...before, [name]: value } });
  try {
    await connection.call("server.updateSettings", { patch: { [name]: value } });
  } catch (error) {
    engineSettingsStore.setState({ values: before });
    const t = messages(settingsMessages).chat;
    toastError(t.notSaved, { error });
  }
}

/** The values for a page that shows them: the engine is asked for, and read each time it is reached. */
export function useEngineSettings(): EngineSettings | null {
  useEffect(() => {
    const stop = engineLink.onChange((link) => {
      if (link.phase === "connected") void readEngineSettings();
    });
    engineLink.want();
    void readEngineSettings();
    return () => void stop();
  }, []);
  return useStore(engineSettingsStore, (s) => s.values);
}
