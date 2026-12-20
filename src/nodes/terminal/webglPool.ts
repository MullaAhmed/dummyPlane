/**
 * Which terminals draw with WebGL.
 *
 * Every xterm used to load its WebGL renderer when first shown and keep it for
 * the session: Excalidraw keeps an embeddable mounted once it has been on
 * screen, and a terminal outlives its workspace's canvas (registry.ts). A
 * browser keeps about 16 WebGL contexts per page; one more makes it lose the
 * oldest, often a terminal on screen, which xterm leaves blank for 3 s before it
 * falls back to its DOM renderer ("webgl context not restored; firing
 * onContextLoss" in the log, in bursts once a workspace holds a few dozen
 * terminals).
 *
 * Here at most `cap` terminals hold a context: those on screen, the most
 * recently shown first. One on screen keeps its context: with the slots full,
 * one shown later waits until a holder leaves the screen. One that leaves
 * keeps its context for `offscreenMs`, unless a terminal waiting on screen
 * needs the slot, so panning back and forth creates none again while there is
 * a slot for each. Contexts are made once the view is still (`settleMs` after
 * the last change), one per turn: a context and its glyph atlas cost the main
 * thread a frame or more, never in the middle of a pan. The other terminals
 * draw with xterm's DOM renderer; both draw the same buffer, scrollback
 * included.
 */

/** Each context holds graphics memory: this many, well below the browser's 16. */
export const WEBGL_CAP = 6;
/** How long the view stays still before contexts are made. */
export const WEBGL_SETTLE_MS = 300;
/** How long a terminal off screen keeps a context nobody else needs. */
export const WEBGL_OFFSCREEN_MS = 30_000;
/** Between two contexts made in a row: input waiting meanwhile is handled. */
export const NEXT_GRANT_MS = 16;

export interface WebglPoolDeps {
  cap?: number;
  settleMs?: number;
  offscreenMs?: number;
  /** Gives the terminal its WebGL renderer; false when WebGL is not available here. */
  attach: (id: string) => boolean;
  /** Takes it back and frees its context: the terminal draws with the DOM renderer. */
  detach: (id: string) => void;
}

export interface WebglPool {
  /** The terminal is on screen (true) or not (false). */
  show: (id: string, onScreen: boolean) => void;
  /** The view moves: a context waiting to be made waits until it is still. */
  busy: () => void;
  /** Its context was lost and its renderer dropped: the slot is free, and it asks again once shown anew. */
  lost: (id: string) => void;
  /** The terminal is gone: its context is freed. */
  forget: (id: string) => void;
  /** The terminals holding a context, the least recently shown first. */
  holders: () => string[];
}

export function createWebglPool(deps: WebglPoolDeps): WebglPool {
  const cap = deps.cap ?? WEBGL_CAP;
  const settleMs = deps.settleMs ?? WEBGL_SETTLE_MS;
  const offscreenMs = deps.offscreenMs ?? WEBGL_OFFSCREEN_MS;
  // Both least recently shown first: a Set keeps the order of insertion.
  const shown = new Set<string>();
  const holding = new Set<string>();
  // One per holder off screen: it gives its context back when this runs out.
  const releases = new Map<string, ReturnType<typeof setTimeout>>();
  let unavailable = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  /** The terminal on screen without a context that was shown last. */
  function waiting(): string | undefined {
    let last: string | undefined;
    for (const id of shown) if (!holding.has(id)) last = id;
    return last;
  }

  /** It no longer counts down to giving its context back. */
  function stay(id: string) {
    clearTimeout(releases.get(id));
    releases.delete(id);
  }

  /** Takes its context back, if it holds one. */
  function release(id: string) {
    stay(id);
    if (holding.delete(id)) deps.detach(id);
  }

  function schedule(ms: number) {
    clearTimeout(timer);
    timer = undefined;
    if (!unavailable && waiting() !== undefined) timer = setTimeout(grant, ms);
  }

  function grant() {
    timer = undefined;
    const id = waiting();
    if (id === undefined || unavailable) return;
    if (holding.size >= cap) {
      const victim = [...holding].find((held) => !shown.has(held));
      // Every holder is on screen: this one keeps the DOM renderer until one leaves.
      if (victim === undefined) return;
      release(victim);
    }
    if (!deps.attach(id)) {
      unavailable = true;
      return;
    }
    holding.add(id);
    schedule(NEXT_GRANT_MS);
  }

  return {
    show(id, onScreen) {
      if (onScreen) {
        if (shown.has(id)) return;
        shown.add(id);
        stay(id);
        if (holding.has(id)) {
          // Back on screen with its context: it is now the last one to give it up.
          holding.delete(id);
          holding.add(id);
          return;
        }
        schedule(settleMs);
      } else if (shown.delete(id)) {
        if (holding.has(id)) releases.set(id, setTimeout(release, offscreenMs, id));
        // A terminal on screen without a context may now take this one's.
        schedule(settleMs);
      }
    },
    busy() {
      if (timer === undefined) return;
      clearTimeout(timer);
      timer = setTimeout(grant, settleMs);
    },
    lost(id) {
      stay(id);
      holding.delete(id);
      // Not again in the same turn: a context lost at once would be made again at once.
      shown.delete(id);
      schedule(settleMs);
    },
    forget(id) {
      shown.delete(id);
      release(id);
      schedule(settleMs);
    },
    holders: () => [...holding],
  };
}
