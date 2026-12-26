/**
 * A terminal of the PC drawn in this page: an xterm at the PC's columns and rows, its letters as large as its box allows.
 * Its size is never set from here. What xterm answers by itself to its program's queries is dropped, as the PC answers
 * them; what the person types goes to the PC at once, or nowhere.
 */
import { Terminal } from "@xterm/xterm";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import "@xterm/xterm/css/xterm.css";
import { terminalGround, terminalGroundFeed } from "@/app/ground";
import { currentPalette, themeStore } from "@/app/theme";
import { canvasMeasure, fontFor, SCROLLBAR_WIDTH, type FontMeasure } from "@/nodes/terminal/crisp";
import { keyAction, NEWLINE_SEQUENCE } from "@/nodes/terminal/keys";
import { openTerminalLink, terminalLinkHandler } from "@/nodes/terminal/links";
import { isTerminalReport } from "@/nodes/terminal/reports";
import { followPalette, xtermOptionsFor } from "@/nodes/terminal/terminalTheme";
import { clearDefaultCellGrounds } from "@/nodes/terminal/webglFrost";
import { HELD } from "@/host/wire";
import { LONGEST, watchTerminal, type Held, type Watch } from "./stream";

const FONT_FAMILY = "'Cascadia Code', Consolas, ui-monospace, Menlo, monospace";
/** Letters smaller than this on the screen are not read: the terminal is let go. */
export const LEAST_FONT = 5;
/** Letters larger than this read no better. */
const MOST_FONT = 20;
/** What xterm sends of the mouse. */
const MOUSE = /^\x1b\[[<M]/;
/** Output xterm has not drawn yet past which the page is behind: it takes the whole screen anew instead. */
export const BEHIND = 2 * 1024 * 1024;

export interface ScreenState {
  held: Held;
  /** `waiting`: nothing of it came yet; `ended`: it does not run. */
  shows: "waiting" | "live" | "ended";
  size: { cols: number; rows: number } | null;
  /** Its letters would be too small in the box it has. */
  small: boolean;
}

/** Why something the person did was not typed, told each time. */
export type NotTyped = "held" | "late" | "long" | "image";

export interface ScreenDeps {
  nodeId: string;
  /** Typed into, not only watched. */
  types: boolean;
  onState: (state: ScreenState) => void;
  onNotTyped?: (why: NotTyped) => void;
}

/** Whether a key that goes down counts: one held since another turn does not go on typing after the question it was pressed before. */
export function pressesIn(turn: () => number) {
  let pressed: number | null = null;
  return ({ repeat }: Pick<KeyboardEvent, "repeat">): boolean => {
    if (!repeat) pressed = turn();
    return pressed === turn();
  };
}

const open = new Set<Terminal>();
followPalette(themeStore, () => open, terminalGroundFeed);
let measure: FontMeasure | null = null;

export function createScreen({ nodeId, types, onState, onNotTyped }: ScreenDeps) {
  const term = new Terminal({
    allowProposedApi: true, // needed by the unicode11 addon
    cursorBlink: false,
    disableStdin: !types,
    fontFamily: FONT_FAMILY,
    ...xtermOptionsFor(currentPalette(), terminalGround()),
    windowsPty: { backend: "conpty" },
    linkHandler: terminalLinkHandler,
  });
  term.loadAddon(new Unicode11Addon());
  term.unicode.activeVersion = "11";
  if (types) term.loadAddon(new WebLinksAddon((_event, uri) => openTerminalLink(uri)));
  const element = document.createElement("div");
  element.style.cssText = "position:absolute;overflow:hidden;transform-origin:0 0";
  open.add(term);

  let state: ScreenState = { held: "unknown", shows: "waiting", size: null, small: false };
  let turn = 0;
  let watch: Watch | null = null;
  let place: { width: number; height: number; zoom: number } | null = null;
  const tell = (change: Partial<ScreenState>) => {
    const next = { ...state, ...change };
    if ((Object.keys(next) as (keyof ScreenState)[]).every((key) => next[key] === state[key])) return;
    state = next;
    onState(state);
  };

  // ---- what comes ----

  /** What waits for xterm to have drawn all it was given: a new size, or a screen anew. */
  const later: (() => void)[] = [];
  let settling = false;
  let undrawn = 0;
  let behind = false;
  function settled(run: () => void) {
    settling = true;
    term.write("", () => {
      settling = false;
      run();
      while (!settling && later.length > 0) later.shift()!();
    });
  }
  const inTurn = (run: () => void) => (settling ? void later.push(run) : run());
  function write(bytes: Uint8Array) {
    undrawn += bytes.length;
    term.write(bytes, () => {
      undrawn -= bytes.length;
      if (!behind || undrawn > 0) return;
      // Drawn at last: from the whole screen as it is by now, not from what was missed.
      behind = false;
      watch?.again();
    });
  }
  function resize(cols: number, rows: number) {
    if (cols < 1 || rows < 1) return;
    if (cols !== term.cols || rows !== term.rows) term.resize(cols, rows);
    if (state.size?.cols !== cols || state.size.rows !== rows) tell({ size: { cols, rows } });
    lay();
  }
  const viewer = {
    replay(cols: number, rows: number, bytes: Uint8Array) {
      // What was still to be drawn of the old screen is not of this one.
      later.length = 0;
      inTurn(() =>
        settled(() => {
          term.reset();
          resize(cols, rows);
          write(bytes);
          tell({ shows: "live" });
        }),
      );
    },
    output(bytes: Uint8Array) {
      if (behind) return;
      if (undrawn > BEHIND) return void (behind = true);
      inTurn(() => write(bytes));
    },
    size: (cols: number, rows: number) => inTurn(() => settled(() => resize(cols, rows))),
    held(held: Held, now: number) {
      turn = now;
      if (types) term.options.cursorBlink = held === HELD.no;
      tell({ held });
    },
    dropped: () => onNotTyped?.("late"),
    ended: () => tell({ shows: "ended" }),
  };

  // ---- what is typed ----

  const counts = pressesIn(() => turn);
  const encoder = new TextEncoder();
  /** `quiet`: nothing is said of it when it is not typed. */
  const send = (bytes: Uint8Array, quiet = false) => {
    if (bytes.length > LONGEST) return onNotTyped?.("long");
    if (!watch?.keys(bytes) && !quiet) onNotTyped?.("held");
  };
  if (types) {
    term.attachCustomKeyEventHandler((event) => {
      if (event.type === "keydown" && !counts(event)) {
        event.preventDefault();
        return false;
      }
      const action = keyAction(event, term.hasSelection());
      if (action === "default") return true;
      // Copy and paste are the browser's own, which xterm answers; only the new line is written here.
      if (action === "newline" && event.type === "keydown") {
        event.preventDefault();
        term.input(NEWLINE_SEQUENCE);
      }
      return false;
    });
    term.onData((data) => {
      // A mouse that only moves over it tells its program so: no key the person would miss.
      if (!isTerminalReport(data)) send(encoder.encode(data), MOUSE.test(data));
    });
    // Reports of the mouse that are no text (X10), byte by byte.
    term.onBinary((data) => send(Uint8Array.from(data, (char) => char.charCodeAt(0) & 0xff), true));
    element.addEventListener(
      "paste",
      (event) => {
        const text = event.clipboardData?.getData("text/plain") ?? "";
        const why: NotTyped | null = text === "" ? "image" : state.held !== HELD.no ? "held" : encoder.encode(text).length > LONGEST - 64 ? "long" : null;
        if (!why) return;
        event.preventDefault();
        event.stopPropagation();
        onNotTyped?.(why);
      },
      { capture: true },
    );
  }

  // ---- how it is drawn ----

  function lay() {
    if (!place || !state.size) return;
    const { width, height, zoom } = place;
    if (width <= 0 || height <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    measure ??= canvasMeasure(FONT_FAMILY);
    const font = Math.min(fontFor(state.size, { width, height }, zoom, measure, dpr), MOST_FONT * Math.max(1, zoom));
    tell({ small: font < LEAST_FONT });
    if (state.small) return;
    if (term.options.fontSize !== font) term.options.fontSize = font;
    // In the middle of its box, which it seldom fills: the PC's shape is not this one's.
    const cell = Math.max(1, Math.floor(measure(font).width * dpr)) / dpr;
    const drawn = Math.min(width * zoom, state.size.cols * cell + SCROLLBAR_WIDTH);
    element.style.left = `${Math.max(0, (width - drawn / zoom) / 2)}px`;
    element.style.top = "0";
    element.style.width = `${drawn}px`;
    element.style.height = `${height * zoom}px`;
    element.style.transform = `scale(${1 / zoom})`;
  }

  function sharp() {
    try {
      const webgl = new WebglAddon();
      webgl.onContextLoss(() => webgl.dispose());
      term.loadAddon(webgl);
      clearDefaultCellGrounds(webgl);
    } catch {
      // No WebGL here: xterm draws with the page's own letters.
    }
  }

  return {
    term,
    /** Draws it in `host`, once. */
    mount(host: HTMLElement) {
      host.appendChild(element);
      term.open(element);
      if (types) sharp();
    },
    /** `width` and `height` in the box's own pixels, drawn `zoom` times as large on the screen. */
    layout(width: number, height: number, zoom: number) {
      place = { width, height, zoom };
      lay();
    },
    /** Has the PC send it, or lets it go; what is drawn stays. */
    attach(on: boolean) {
      if (on === (watch !== null)) return;
      if (on) watch = watchTerminal(nodeId, viewer);
      else {
        watch?.stop();
        watch = null;
        behind = false;
      }
    },
    focus: () => term.focus(),
    interrupt: () => watch?.interrupt() || void onNotTyped?.("held"),
    dispose() {
      watch?.stop();
      watch = null;
      open.delete(term);
      term.dispose();
      element.remove();
    },
  };
}
export type Screen = ReturnType<typeof createScreen>;
