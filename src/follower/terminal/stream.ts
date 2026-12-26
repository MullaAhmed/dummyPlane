/**
 * The terminals this page watches, over its one connection (`@/host/wire`, "Terminals"): each under a number, its whole
 * screen first, then what follows, and whether this browser may type into it. What is typed goes under the turn last heard,
 * or nowhere: nothing is kept to be sent later, as what waits on the PC's screen by then may be another question.
 */
import { ENDED, FROM_PAGE, HELD, TO_PAGE, type Right } from "@/host/wire";
import { linkStore, type Link } from "../link";

/** The most a page shows at once; the PC allows no more. The rest wait for one to be let go. */
export const MOST = 24;
/** What one frame to the PC may hold, with its nine bytes of head. */
export const LONGEST = 64 * 1024 - 9;
/** One that does not run, or not yet, is asked for again while its card is there. */
export const AGAIN_MS = 1_500;

/** Why nothing is typed: the PC's own words for it, that it did not say yet, or that the connection was cut. */
export type Held = (typeof HELD)[keyof typeof HELD] | "unknown" | "cut";

/** Who draws a terminal. */
export interface Viewer {
  /** The whole screen, at the PC's size: what was drawn before goes. */
  replay(cols: number, rows: number, bytes: Uint8Array): void;
  output(bytes: Uint8Array): void;
  size(cols: number, rows: number): void;
  /** `turn` goes up each time the answer changes on the PC. */
  held(held: Held, turn: number): void;
  /** What was typed last came too late: something else was asked meanwhile, and the PC dropped it. */
  dropped(): void;
  /** It does not run: asked for again by itself. */
  ended(): void;
}

export interface Watch {
  /** Sends what the person typed. False when it was not to be typed: it is gone. */
  keys(bytes: Uint8Array): boolean;
  /** The agent's own key to stop its turn. */
  interrupt(): boolean;
  /** Asks for the whole screen anew: what was still to come of the old one is dropped. */
  again(): void;
  stop(): void;
}

interface Shown {
  nodeId: string;
  viewer: Viewer;
  /** Its number, while the PC sends it. */
  stream: number | null;
  turn: number;
  held: Held;
  /** What the PC said last of it, turn and word. The same again is its answer to a key it did not type. */
  told: string | null;
  timer?: ReturnType<typeof setTimeout>;
}

type Wire = Pick<Link, "watch" | "unwatch" | "bytes" | "onBytes" | "onArrival" | "onCut">;

const mayType = () => {
  const now = linkStore.getState();
  return now.state === "open" && now.rights.includes("terminals" satisfies Right);
};

export function createTerminals(link: Wire) {
  /** In the order they were asked for: the first ones are shown. */
  const all = new Set<Shown>();
  const byStream = new Map<number, Shown>();
  let streams = 0;

  const say = (one: Shown, held: Held, turn = one.turn) => {
    // The PC says a browser has no right only once it typed; the page knows it from the start.
    const now = typeof held === "number" && held !== HELD.viewOnly && !mayType() ? HELD.noRight : held;
    if (now === one.held && turn === one.turn) return;
    one.held = now;
    one.turn = turn;
    one.viewer.held(now, turn);
  };

  function drop(one: Shown) {
    clearTimeout(one.timer);
    one.timer = undefined;
    if (one.stream === null) return;
    byStream.delete(one.stream);
    link.unwatch(one.stream);
    one.stream = null;
  }

  /** Asks for those that are to be shown and are not. */
  function fill() {
    for (const one of all) {
      if (byStream.size >= MOST) return;
      if (one.stream !== null || one.timer !== undefined) continue;
      // A number of its own each time: what is still on its way under an old one is nobody's.
      const stream = ++streams;
      if (!link.watch(stream, one.nodeId)) return;
      one.stream = stream;
      one.told = null;
      byStream.set(stream, one);
    }
  }

  function later(one: Shown) {
    drop(one);
    one.timer = setTimeout(() => {
      one.timer = undefined;
      fill();
    }, AGAIN_MS);
  }

  function heard(buffer: ArrayBuffer) {
    if (buffer.byteLength < 5) return;
    const view = new DataView(buffer);
    const one = byStream.get(view.getUint32(1, true));
    if (!one) return;
    const has = (length: number) => buffer.byteLength >= 5 + length;
    switch (view.getUint8(0)) {
      case TO_PAGE.replay:
        if (has(4)) one.viewer.replay(view.getUint16(5, true), view.getUint16(7, true), new Uint8Array(buffer, 9));
        return;
      case TO_PAGE.output:
        return one.viewer.output(new Uint8Array(buffer, 5));
      case TO_PAGE.size:
        if (has(4)) one.viewer.size(view.getUint16(5, true), view.getUint16(7, true));
        return;
      case TO_PAGE.standing:
        if (has(5)) stands(one, view.getUint32(5, true), view.getUint8(9));
        return;
      case TO_PAGE.ended:
        say(one, "unknown");
        if (view.getUint8(5) !== ENDED.tooMany) one.viewer.ended();
        later(one);
        fill();
    }
  }

  function stands(one: Shown, turn: number, code: number) {
    const told = `${turn}:${code}`;
    if (told === one.told) one.viewer.dropped();
    one.told = told;
    // A word this page does not know is no yes.
    say(one, heldOf(code), turn);
  }

  function type(one: Shown, kind: number, bytes: Uint8Array): boolean {
    if (one.stream === null || one.held !== HELD.no || !mayType() || bytes.length > LONGEST) return false;
    const frame = new Uint8Array(9 + bytes.length);
    const head = new DataView(frame.buffer);
    head.setUint8(0, kind);
    head.setUint32(1, one.stream, true);
    head.setUint32(5, one.turn, true);
    frame.set(bytes, 9);
    return link.bytes(frame);
  }

  return {
    watch(nodeId: string, viewer: Viewer): Watch {
      const one: Shown = { nodeId, viewer, stream: null, turn: 0, held: "unknown", told: null };
      all.add(one);
      fill();
      return {
        keys: (bytes) => type(one, FROM_PAGE.keys, bytes),
        interrupt: () => type(one, FROM_PAGE.interrupt, new Uint8Array()),
        again() {
          if (!all.has(one)) return;
          drop(one);
          say(one, "unknown");
          fill();
        },
        stop() {
          drop(one);
          all.delete(one);
          fill();
        },
      };
    },
    start() {
      const off = [
        link.onBytes(heard),
        link.onCut(() => {
          byStream.clear();
          for (const one of all) {
            clearTimeout(one.timer);
            one.timer = undefined;
            one.stream = null;
            say(one, "cut");
          }
        }),
        link.onArrival(() => {
          for (const one of all) say(one, "unknown");
          fill();
        }),
      ];
      return () => {
        for (const end of off) end();
        for (const one of all) drop(one);
        all.clear();
      };
    },
  };
}

const KNOWN: ReadonlySet<number> = new Set(Object.values(HELD));
const heldOf = (code: number): Held => (KNOWN.has(code) ? (code as Held) : "unknown");

export type Terminals = ReturnType<typeof createTerminals>;

let mine: Terminals | null = null;
/** The page's own, given by its start (`../boot`). */
export const terminalsWith = (terminals: Terminals | null) => void (mine = terminals);
export const watchTerminal = (nodeId: string, viewer: Viewer): Watch | null => mine?.watch(nodeId, viewer) ?? null;
