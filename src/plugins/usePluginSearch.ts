import { useEffect, useState } from "react";
import { searchPlugins, type PluginSearch, type Where } from "./ipc";
import { placeKey, usePlugins } from "./pluginsStore";

/** A pause in the typing before the marketplaces are searched. */
const TYPING_MS = 200;

export interface PluginFind {
  found: PluginSearch | null;
  error?: unknown;
  /** What `found` answers: what is typed may be ahead of it. */
  query: string;
  retry: () => void;
}

/**
 * What the marketplaces of `where` offer for `query`, searched in Rust (one of them alone lists over five thousand
 * plugins): the most installed first until something is typed. Nothing is read while not `wanted`.
 */
export function usePluginSearch(where: Where, query: string, marketplace: string | null, wanted: boolean): PluginFind {
  const changes = usePlugins((s) => s.changes);
  const [read, setRead] = useState<{ found: PluginSearch | null; error?: unknown; query: string }>({ found: null, query: "" });
  const [attempt, setAttempt] = useState(0);
  const key = placeKey(where);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    const timer = setTimeout(
      () => {
        searchPlugins(where, query, marketplace).then(
          (found) => live && setRead({ found, query }),
          (error: unknown) => live && setRead({ found: null, error, query }),
        );
      },
      query ? TYPING_MS : 0,
    );
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // `key` is what `where` holds; `changes`: a marketplace added or updated since.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, query, marketplace, wanted, changes, attempt]);
  return { ...read, retry: () => setAttempt((n) => n + 1) };
}

/** "1.2M", "445k", "312". */
export function formatCount(n: number): string {
  if (n < 1000) return String(n);
  if (n < 1_000_000) return `${n < 10_000 ? (n / 1000).toFixed(1).replace(/\.0$/, "") : Math.round(n / 1000)}k`;
  return `${(n / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}
