// Where the person reads in each chat, over a page loaded anew: the app ends the page while the canvas is shown (kept alive
// it would draw, and hold its memory, for nobody to see). The page remembers each timeline's place in a map of its own
// (timelineScrollAnchoring.ts), with what is unfolded in it; the patch of that file reads the map from here and hands it back
// at each change. In the tab's own storage: it ends with the app, or with the tab of a paired browser.

const KEY = "dp.positions";
/** The chats kept, the last read ones. */
const MOST = 40;
/** A scroll changes the map at each frame: it is written once it pauses, or as the page goes. */
const WRITE_MS = 200;

type Kept = Pick<Storage, "getItem" | "setItem">;

const write = (_key: string, value: unknown) => (value instanceof Map ? { $map: [...value] } : value instanceof Set ? { $set: [...value] } : value);
const readBack = (_key: string, value: unknown) => {
  const held = value as { $map?: unknown; $set?: unknown } | null;
  if (typeof held !== "object" || held === null) return value;
  if (Array.isArray(held.$map)) return new Map(held.$map as [unknown, unknown][]);
  return Array.isArray(held.$set) ? new Set(held.$set) : value;
};

export function positionsKept(storage: Kept | null) {
  let waiting: ReadonlyMap<string, unknown> | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const flush = () => {
    clearTimeout(timer);
    timer = undefined;
    if (!waiting) return;
    const last = new Map([...waiting].slice(-MOST));
    waiting = null;
    try {
      storage?.setItem(KEY, JSON.stringify(last, write));
    } catch {
      // Full, or refused: the place is lost, nothing else.
    }
  };
  return {
    read(): Map<string, unknown> {
      try {
        const kept: unknown = JSON.parse(storage?.getItem(KEY) ?? "null", readBack);
        return kept instanceof Map ? kept : new Map();
      } catch {
        return new Map();
      }
    },
    keep(positions: ReadonlyMap<string, unknown>) {
      waiting = positions;
      timer ??= setTimeout(flush, WRITE_MS);
    },
    flush,
  };
}

/** The tab's storage; null where the browser refuses it. */
export function tabStorage(win: Window): Storage | null {
  try {
    return win.sessionStorage;
  } catch {
    return null;
  }
}
