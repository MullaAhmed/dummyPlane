import { useCallback, useEffect, useRef, useState } from "react";
import { linkStore } from "./link";

export type Read<T> = { state: "loading" } | { state: "ready"; value: T } | { state: "error"; error: unknown };

/**
 * What the PC answers to `ask`, read again after each cut and, with `everyMs`, while the page is in sight: files, changes and
 * memory have no event that says they changed. What was read stays on screen meanwhile, and through a failed re-read.
 * `key` says what it is of: another one starts anew.
 */
export function useRead<T>(key: string | null, ask: () => Promise<T>, everyMs?: number): Read<T> & { again: () => Promise<void> } {
  const [held, setHeld] = useState<{ key: string | null; read: Read<T> }>({ key, read: { state: "loading" } });
  const latest = useRef(ask);
  latest.current = ask;
  const turn = useRef(0);
  /** Settles once the answer, or its failure, is held. */
  const again = useCallback(async () => {
    if (key === null) return;
    const mine = ++turn.current;
    await latest.current().then(
      (value) => turn.current === mine && setHeld((was) => (was.key === key && was.read.state === "ready" && JSON.stringify(was.read.value) === JSON.stringify(value) ? was : { key, read: { state: "ready", value } })),
      (error: unknown) => turn.current === mine && setHeld((was) => (was.key === key && was.read.state === "ready" ? was : { key, read: { state: "error", error } })),
    );
  }, [key]);

  useEffect(() => {
    if (linkStore.getState().state === "open") void again();
    const off = linkStore.subscribe((now, before) => now.state === "open" && before.state !== "open" && again());
    const inSight = () => document.visibilityState === "visible" && linkStore.getState().state === "open";
    const timer = everyMs === undefined ? undefined : setInterval(() => inSight() && again(), everyMs);
    return () => {
      turn.current++;
      off();
      clearInterval(timer);
    };
  }, [again, everyMs]);

  return { ...(held.key === key ? held.read : { state: "loading" as const }), again };
}
