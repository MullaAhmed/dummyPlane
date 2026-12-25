import { toast } from "sonner";
import { messages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { onFlushAll } from "@/lib/flush";
import { storeMessages } from "./messages";

/**
 * What could not be written to the app's database is written again by itself, after 5 s and then every 30 s, until it is.
 * One notice stands for all of it while anything waits, and goes when nothing does.
 */
const FIRST = 5_000;
const THEN = 30_000;
const NOTICE = "save-failed";

/** By its key, each thing under way or waiting: how to write its last state. */
const latest = new Map<string, () => Promise<unknown>>();
/** The keys whose last state is not saved. */
const waiting = new Set<string>();
let timer: ReturnType<typeof setTimeout> | undefined;

async function attempt(key: string): Promise<void> {
  const write = latest.get(key);
  if (!write) return;
  try {
    await write();
  } catch (error) {
    // A later state on its way speaks for itself.
    if (latest.get(key) !== write) return;
    const first = waiting.size === 0;
    waiting.add(key);
    if (!first) return;
    const t = messages(storeMessages);
    toastError(t.saveFailed, { error, next: t.saveAgain, id: NOTICE });
    timer = setTimeout(() => void again(), FIRST);
    return;
  }
  if (latest.get(key) !== write) return;
  latest.delete(key);
  settle(key);
}

function settle(key: string): void {
  if (!waiting.delete(key) || waiting.size > 0) return;
  clearTimeout(timer);
  timer = undefined;
  toast.dismiss(NOTICE);
}

async function again(): Promise<void> {
  clearTimeout(timer);
  await saveWhatWaits();
  if (waiting.size > 0) {
    clearTimeout(timer);
    timer = setTimeout(() => void again(), THEN);
  }
}

/** Writes now what waits, as before the window closes. */
export const saveWhatWaits = () => Promise.all([...waiting].map(attempt));

/**
 * Saves what `key` names by `write`, which a later call for the same key replaces: only the last state is tried again.
 * Resolves once this try is over, saved or not.
 */
export function keepSaving(key: string, write: () => Promise<unknown>): Promise<void> {
  latest.set(key, write);
  return attempt(key);
}

/** Whether the last state of `key` could not be written yet. */
export const notSaved = (key: string): boolean => waiting.has(key);

/** What `key` names is gone, or saved another way: nothing of it waits any more. */
export function forgetSaving(key: string): void {
  latest.delete(key);
  settle(key);
}

onFlushAll(saveWhatWaits);
