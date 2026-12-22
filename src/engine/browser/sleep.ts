/*
 * dummyPlane's own, beyond T3 Code. The engine's browser draws every page in software (t3 0.1.16 starts it with
 * --disable-gpu), and it has no way to freeze a page: a moving page costs several cores whether anyone looks at it or
 * not. Measured with a WebGL page: 4 to 5 cores watched, paused or unwatched, none once its tab is closed.
 *
 * So a tab the person left on a moving page is put to sleep a while after the last view of it went: closed in the
 * engine, and kept here with its address, title, size and profile, to be opened again when the person looks at it.
 * What the page held (typed text, scroll, history) is lost, so a page the person typed into stays awake, and so does
 * a still page, which costs nothing, and a tab an agent opened or was driving: it may be working there.
 */
import { engineLink } from "../link";
import type { ViewportSetting } from "./devices";

/** How long a moving page may go unseen before its tab sleeps. */
export const SLEEP_AFTER_MS = 30_000;
/** Moving: this many frames came in the last moments it was seen. A still page sends none. */
const MOVING_FRAMES = 3;
const MOVING_MS = 3_000;

export interface SleepingTab {
  threadId: string;
  tabId: string;
  url: string;
  title?: string;
  viewport?: ViewportSetting;
  /** The browser profile it was opened with: its sign-ins come back with it. */
  profileId?: string;
}

/** What a tab is woken with: where it was, and at what size. */
export type Bed = Omit<SleepingTab, "threadId" | "tabId">;

export interface Watch {
  /** A frame of the page was painted. */
  frame(): void;
  /** This view of it is gone. `bed` is what to wake it with, null for a tab that must not sleep. */
  leave(bed: Bed | null): void;
}

export interface TabSleep {
  /** A view of a tab: while one is there, the tab does not sleep. */
  watch(threadId: string, tabId: string): Watch;
  /** Every sleeping tab; the same list until one sleeps or wakes. */
  all(): readonly SleepingTab[];
  /** The tab woke, or the person closed it: it is no longer kept, and a sleep on its way is called off. */
  forget(threadId: string, tabId: string): void;
  subscribe(heard: () => void): () => void;
}

export interface Clock {
  now(): number;
  later(run: () => void, ms: number): unknown;
  cancel(timer: unknown): void;
}

const realClock: Clock = {
  now: () => Date.now(),
  later: (run, ms) => setTimeout(run, ms),
  cancel: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
};

export function createTabSleep(close: (threadId: string, tabId: string) => Promise<unknown>, clock: Clock = realClock): TabSleep {
  const views = new Map<string, number>();
  const frames = new Map<string, number[]>();
  const pending = new Map<string, unknown>();
  let asleep: readonly SleepingTab[] = [];
  const listeners = new Set<() => void>();
  const keyOf = (threadId: string, tabId: string) => `${threadId}\u0000${tabId}`;
  const set = (next: readonly SleepingTab[]) => {
    asleep = next;
    for (const heard of listeners) heard();
  };
  const without = (threadId: string, tabId: string) => asleep.filter((tab) => tab.threadId !== threadId || tab.tabId !== tabId);
  const callOff = (key: string) => {
    if (!pending.has(key)) return;
    clock.cancel(pending.get(key));
    pending.delete(key);
  };
  const recent = (key: string) => {
    const since = clock.now() - MOVING_MS;
    const list = (frames.get(key) ?? []).filter((at) => at >= since);
    frames.set(key, list);
    return list;
  };

  const sleep = (threadId: string, tabId: string, bed: Bed) => {
    // Kept first: the engine says the tab closed before its answer comes, and the tab must not look gone meanwhile.
    set([...without(threadId, tabId), { threadId, tabId, ...bed }]);
    close(threadId, tabId).catch(() => set(without(threadId, tabId)));
  };

  return {
    watch(threadId, tabId) {
      const key = keyOf(threadId, tabId);
      callOff(key);
      views.set(key, (views.get(key) ?? 0) + 1);
      let gone = false;
      return {
        frame() {
          if (gone) return;
          recent(key).push(clock.now());
        },
        leave(bed) {
          if (gone) return;
          gone = true;
          const left = (views.get(key) ?? 1) - 1;
          if (left > 0) return void views.set(key, left);
          views.delete(key);
          const moving = recent(key).length >= MOVING_FRAMES;
          frames.delete(key);
          if (!bed || !moving) return;
          callOff(key);
          pending.set(
            key,
            clock.later(() => {
              pending.delete(key);
              if (!views.has(key)) sleep(threadId, tabId, bed);
            }, SLEEP_AFTER_MS),
          );
        },
      };
    },
    all: () => asleep,
    forget(threadId, tabId) {
      callOff(keyOf(threadId, tabId));
      if (asleep.some((tab) => tab.threadId === threadId && tab.tabId === tabId)) set(without(threadId, tabId));
    },
    subscribe(heard) {
      listeners.add(heard);
      return () => void listeners.delete(heard);
    },
  };
}

/** The app's tabs asleep: closed through the engine link of the moment. */
export const tabSleep = createTabSleep((threadId, tabId) => {
  const on = engineLink.connection;
  return on ? on.call("preview.close", { threadId, tabId }) : Promise.reject(new Error("The engine is not connected"));
});
