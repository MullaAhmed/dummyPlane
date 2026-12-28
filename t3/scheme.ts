// Light or dark, for the page's own code. The page asks the system (`matchMedia("(prefers-color-scheme: dark)")`, its
// useTheme.ts), and from the answer come its code and diff colours, its file trees and icons, its drawings and frames:
// none of them reads the class or the colours the bridge holds on the root. With the app light on a dark Windows, code
// was written in the dark theme's colours on a light ground. So that question is answered with the app's scheme, and
// its change is told as the system's would be: whoever asks gets it, when the page loads and while it is open.

type Scheme = "dark" | "light";
const ASKS = /^\s*(?:(?:only\s+)?(?:all|screen)\s+and\s+)?\(\s*prefers-color-scheme\s*:\s*(dark|light)\s*\)\s*$/i;

/** What the page may have kept of a look chosen in it, which would win over the question. Its Appearance page is not shown here (`./shown.ts`), so a browser that kept one could never undo it. */
const KEPT = ["t3code:theme", "t3code:theme-appearance-mode", "t3code:theme-follow-system", "t3code:theme-halves:v1"];

/** Called before the page's own code. Returns how the app's scheme is said: until then, the system's answer stands. */
export function holdScheme(win: Window & typeof globalThis): (next: Scheme) => void {
  for (const key of KEPT) {
    try {
      win.localStorage.removeItem(key);
    } catch {
      // No storage: nothing was kept.
    }
  }
  const ask = win.matchMedia.bind(win);
  let scheme: Scheme | null = null;
  // One list for each of the two answers, however often it is asked: a listener is told whichever list it holds.
  const lists = new Map<Scheme, { list: MediaQueryList; tell: () => void }>();

  function listOf(asked: Scheme, query: string) {
    const known = lists.get(asked);
    if (known) return known.list;
    const system = ask(query);
    const target = new win.EventTarget();
    const matches = () => (scheme === null ? system.matches : scheme === asked);
    let said = matches();
    let handler: MediaQueryList["onchange"] = null;
    const tell = () => {
      if (matches() === said) return;
      said = matches();
      target.dispatchEvent(Object.assign(new win.Event("change"), { matches: said, media: system.media }));
    };
    const list = Object.defineProperties(target, {
      matches: { get: matches },
      media: { get: () => system.media },
      onchange: { get: () => handler, set: (next: MediaQueryList["onchange"]) => void (handler = next) },
      addListener: { value: (heard: EventListener | null) => target.addEventListener("change", heard) },
      removeListener: { value: (heard: EventListener | null) => target.removeEventListener("change", heard) },
    }) as MediaQueryList;
    target.addEventListener("change", (event) => handler?.call(list, event as MediaQueryListEvent));
    system.addEventListener("change", tell);
    lists.set(asked, { list, tell });
    return list;
  }

  win.matchMedia = (query: string) => {
    const asked = ASKS.exec(query)?.[1].toLowerCase() as Scheme | undefined;
    return asked ? listOf(asked, query) : ask(query);
  };
  return (next) => {
    scheme = next;
    for (const { tell } of lists.values()) tell();
  };
}
