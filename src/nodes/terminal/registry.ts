import { Terminal, type IMarker } from "@xterm/xterm";
import { Unicode11Addon } from "@xterm/addon-unicode11";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { WebglAddon } from "@xterm/addon-webgl";
import "@xterm/xterm/css/xterm.css";
import { ptyKill, ptyResize, ptyWrite } from "@/ipc/pty";
import { closeChat } from "@/engine/chatSession";
import { engineMessages } from "@/engine/messages";
import { isCarrying } from "./carrying";
import { isEngineNode } from "@/engine/nodes";
import { messages } from "@/i18n";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore, sessionOf } from "@/store/nodes";
import { isRestarting, isRunning, statusOf, terminalStatusStore } from "@/store/terminalStatus";
import { createAutostart } from "./autostart";
import { currentPalette, themeStore } from "@/app/theme";
import { terminalGround, terminalGroundFeed } from "@/app/ground";
import { followPalette, xtermOptionsFor } from "./terminalTheme";
import { clearDefaultCellGrounds } from "./webglFrost";
import { watchDevicePixelRatio } from "./dprWatch";
import { BASE_FONT_SIZE, canvasMeasure, fontFor, gridFor, renderZoom, type FontMeasure } from "./crisp";
import { bufferText } from "./bufferText";
import { freshScreen, textSince } from "./freshScreen";
import { clearDraft, trackInput } from "./draft";
import { pasteImage, pastedImage, takeOverPaste } from "./imagePaste";
import { keyAction, NEWLINE_SEQUENCE } from "./keys";
import { openTerminalLink, terminalLinkHandler } from "./links";
import { relaunchMode, type LaunchMode } from "./launch";
import { onNewWork } from "./minimize";
import { isTypingKey, startsOnKeystroke } from "./pill";
import { acceptsInput, reattachSession, relaunchSession, restoreSession, startSession, type SessionState } from "./session";
import { beginBoot, endBoot, forgetBoot, holdInput, isTerminalReport, watchBoot } from "./boot";
import { createWebglPool } from "./webglPool";
import { notePastedBlock } from "@/agents/typedWords";
import { copiesOnSelect, writeClipboard } from "@/app/selectCopySetting";
import { appMessages } from "@/app/messages";
import { copyTerminalSelection } from "./selectCopy";

// Terminals live outside React: Excalidraw unmounts embeddables on a
// workspace switch, and the xterm instance must survive it. Remounting moves the
// existing DOM element into the new host instead of creating a new terminal.
interface Entry {
  term: Terminal;
  /** Stops copying what is selected in it with the mouse (`./selectCopy.ts`). */
  stopCopy?: () => void;
  /** Holds xterm at screen resolution inside the zoomed host (see crisp.ts). */
  screen: HTMLDivElement;
  /** Where it was last shown, and at which zoom: a scaling change lays it out again. */
  host?: HTMLElement;
  zoom: number;
  opened: boolean;
  session: SessionState;
  /** Its saved output being read (`restoreSession`): a start waits for it, or it would land in the new process's screen. */
  restoring?: Promise<void>;
  /** When output was last written: a quiet agent is ready. */
  lastOutput?: number;
  /** When the user last typed in it: an event typed meanwhile would join their half-written text. */
  lastInput?: number;
  /**
   * When the user last pressed a key in it, pasted into it or focused it: a finished agent they are at stays
   * running (`@/agents/finishedStop`). Unlike `lastInput`, xterm's own answers to its program's queries never count.
   */
  lastTouch?: number;
  /** Where the current session's output starts; above it is the previous session's (final review H2). */
  since?: IMarker;
  /** Its WebGL renderer, while the pool lends it a context (./webglPool.ts); xterm's DOM renderer otherwise. */
  webgl?: WebglAddon;
}

const FONT_FAMILY = "'Cascadia Code', Consolas, monospace";
const entries = new Map<string, Entry>();
const autostart = createAutostart();
let livePtys = new Set<string>();
let measure: FontMeasure | null = null;
let watchingScale = false;

// Subscribed once for the module's life; a disposed terminal leaves `entries`, so nothing is kept alive. Its colours follow the
// palette and the ground (the Terminal opacity, the Dim, plain or a picture), which lift what would stop reading (src/theme/terminalInk.ts).
followPalette(themeStore, () => Array.from(entries.values(), (entry) => entry.term), terminalGroundFeed);

// WebGL for the terminals on screen, within the browser's limit of contexts (./webglPool.ts).
const webglPool = createWebglPool({
  // A terminal leaves the pool before it leaves `entries`: one is always there.
  attach: (id) => {
    const entry = entries.get(id);
    return entry ? attachWebgl(id, entry) : true;
  },
  detach: (id) => {
    const entry = entries.get(id);
    if (entry) detachWebgl(entry);
  },
});

/** A process ended: it no longer awaits re-attachment. */
export function forgetLivePty(nodeId: string) {
  livePtys.delete(nodeId);
}

/** Sessions still running in Rust after a webview reload; they are re-attached. */
export function setLivePtys(nodeIds: string[]) {
  livePtys = new Set(nodeIds);
}

/**
 * A terminal just created starts on its first mount, `delayMs` later (groups
 * stagger their agents). Until then it reads STARTING, not STOPPED.
 * One already shown has had that mount: its record is listed as soon as it is
 * created, and marked only once its row is written, so what lists terminals
 * (the dock under a chat) may show it in between. It starts from here.
 */
export function markForAutostart(nodeId: string, delayMs = 0) {
  // A chat has no process to start: no "starting" status either, which nothing would ever clear.
  if (isEngineNode(nodeId)) return;
  // Started by hand before its mark: it has its process.
  if (isRunning(nodeId) || isRestarting(nodeId)) return;
  autostart.mark(nodeId, delayMs);
  terminalStatusStore.getState().set(nodeId, { state: "starting" });
  const entry = entries.get(nodeId);
  const payload = sessionOf(nodesStore.getState().nodes[nodeId]);
  if (!entry || !payload) return;
  // The mark is still there to run after the wait, unless it was closed, or started by hand.
  const start = () => void runAutostart(nodeId, () => entry, payload);
  void Promise.resolve(entry.restoring).then(start, start);
}

function create(nodeId: string): Entry {
  const term = new Terminal({
    allowProposedApi: true, // needed by the unicode11 addon
    cursorBlink: true,
    fontFamily: FONT_FAMILY,
    fontSize: BASE_FONT_SIZE,
    // Its colours, and in a palette whose terminals are frosted a ground left to the body's CSS (./frost.ts).
    ...xtermOptionsFor(currentPalette(), terminalGround()),
    windowsPty: { backend: "conpty" },
    // OSC 8 hyperlinks (Claude Code's) open through the same door as the addon's, with no prompt (./links.ts).
    linkHandler: terminalLinkHandler,
  });
  term.loadAddon(new Unicode11Addon());
  term.unicode.activeVersion = "11";
  term.loadAddon(new WebLinksAddon((_event, uri) => openTerminalLink(uri)));
  const screen = document.createElement("div");
  screen.style.cssText = "position:absolute;left:0;top:0;overflow:hidden;transform-origin:0 0";
  const entry: Entry = { term, screen, zoom: 1, opened: false, session: { replaying: false } };
  term.onWriteParsed(() => {
    entry.lastOutput = Date.now();
  });

  term.attachCustomKeyEventHandler((event) => {
    const action = keyAction(event, term.hasSelection());
    if (action === "default") return true;
    if (event.type === "keydown") {
      if (action === "copy") {
        void navigator.clipboard.writeText(term.getSelection());
        term.clearSelection();
      } else if (action === "newline") {
        term.input(NEWLINE_SEQUENCE);
      }
      // "paste": returning false lets the browser fire its paste event, which
      // xterm turns into a (bracketed) paste; an image is caught first, below.
    }
    return false;
  });
  // Selected with the mouse, copied once let go, as in a chat (Settings, "Copy selected text").
  entry.stopCopy = copyTerminalSelection(term, screen, { enabled: copiesOnSelect, write: writeClipboard, word: () => messages(appMessages).copied });
  // Capture phase on xterm's container: runs before xterm's own paste listener,
  // which reads text only and would send an empty paste for an image. The
  // terminal is looked up again once the image is saved: it may have been
  // closed meanwhile.
  screen.addEventListener(
    "paste",
    (event) => {
      entry.lastTouch = Date.now();
      // Pasted words are not the user's typing (`@/agents/typedWords`), bracketed by xterm or not.
      notePastedBlock(nodeId, event.clipboardData?.getData("text/plain") ?? "");
      takeOverPaste(event, (text) => pasteIntoTerminal(nodeId, text));
    },
    { capture: true },
  );
  // Its xterm's textarea takes the focus: the focus event does not bubble, focusin does.
  screen.addEventListener("focusin", () => {
    entry.lastTouch = Date.now();
  });
  term.onData((data) => {
    entry.lastInput = Date.now();
    // While it boots, what the user types waits for its prompt (./boot.ts); xterm's answers to the queries of its
    // program or of ConPTY go at once: ConPTY shows nothing until its cursor query is answered.
    if (!isTerminalReport(data) && holdInput(nodeId, data)) return;
    if (!acceptsInput(nodeId, entry.session)) return;
    // What is written and not sent holds dummyPlane's own lines back (./draft.ts).
    trackInput(nodeId, data);
    void ptyWrite(nodeId, data).catch(() => undefined);
  });
  // Typing in a terminal where nothing runs starts it again.
  // onKey, not onData: xterm also answers the queries of a restored screen.
  term.onKey(({ domEvent }) => {
    entry.lastTouch = Date.now();
    // The user types in it: new work, its last report no longer stands (./minimize.ts).
    if (!entry.session.replaying && isTypingKey(domEvent)) onNewWork(nodeId);
    const oneShot = sessionOf(nodesStore.getState().nodes[nodeId])?.oneShot;
    if (!entry.session.replaying && isTypingKey(domEvent) && startsOnKeystroke(statusOf(nodeId), oneShot)) {
      void startFromKeystroke(nodeId, entry);
    }
  });
  term.onResize(({ cols, rows }) => {
    if (isRunning(nodeId)) void ptyResize(nodeId, cols, rows).catch(() => undefined);
  });
  entries.set(nodeId, entry);
  return entry;
}

/** Loads the WebGL renderer the pool lends; false when WebGL is not available (xterm keeps its DOM renderer). */
function attachWebgl(nodeId: string, entry: Entry): boolean {
  try {
    const webgl = new WebglAddon();
    // Lost all the same (a GPU reset): xterm waited 3 s for it to come back; the DOM renderer takes over.
    webgl.onContextLoss(() => {
      if (entry.webgl !== webgl) return;
      detachWebgl(entry);
      webglPool.lost(nodeId);
    });
    entry.term.loadAddon(webgl);
    // On a frosted ground, faint text and links would stand on opaque boxes (./webglFrost.ts); once for all renderers.
    clearDefaultCellGrounds(webgl);
    entry.webgl = webgl;
    return true;
  } catch {
    return false;
  }
}

/** Back to xterm's DOM renderer, which draws the same buffer; the context is freed now, not when collected. */
function detachWebgl(entry: Entry) {
  const webgl = entry.webgl;
  if (!webgl) return;
  entry.webgl = undefined;
  const gl = webglContextOf(webgl);
  webgl.dispose();
  // xterm drops its canvas but not the context, which counts against the browser's limit until it is collected.
  if (gl && !gl.isContextLost()) gl.getExtension("WEBGL_lose_context")?.loseContext();
}

/** The addon's context, which xterm does not expose (addon-webgl 0.19: WebglAddon._renderer._gl). */
function webglContextOf(webgl: WebglAddon): WebGL2RenderingContext | undefined {
  return (webgl as unknown as { _renderer?: { _gl?: WebGL2RenderingContext } })._renderer?._gl;
}

/**
 * Sizes the grid from the host's CSS size, then draws it at the screen
 * resolution of `zoom`: the screen box is `zoom` times larger and scaled back
 * by 1 / zoom, which Excalidraw's own scale cancels out. Past `renderZoom`'s
 * cap, Excalidraw enlarges the rest. Skips hidden or not-yet-laid-out hosts,
 * which would shrink the PTY to 2x1.
 */
export function layoutTerminal(nodeId: string, host: HTMLElement, zoom: number) {
  const entry = entries.get(nodeId);
  if (!entry) return;
  const box = { width: host.clientWidth, height: host.clientHeight };
  const onScreen = box.width > 0 && box.height > 0;
  // Excalidraw hides a node scrolled out of the view, and a minimized card hides its host: its WebGL context may go to one on screen.
  if (entry.opened && entry.host === host) webglPool.show(nodeId, onScreen);
  if (!onScreen) return;
  const dpr = window.devicePixelRatio || 1;
  measure ??= canvasMeasure(FONT_FAMILY);
  entry.zoom = zoom;
  const { term, screen } = entry;
  const grid = gridFor(box, measure, dpr);
  if (grid.cols !== term.cols || grid.rows !== term.rows) term.resize(grid.cols, grid.rows);
  const scale = renderZoom(zoom, box, dpr);
  const fontSize = fontFor(grid, box, scale, measure, dpr);
  if (term.options.fontSize !== fontSize) term.options.fontSize = fontSize;
  screen.style.width = `${box.width * scale}px`;
  screen.style.height = `${box.height * scale}px`;
  screen.style.transform = `scale(${1 / scale})`;
}

/**
 * Shows the terminal of `nodeId` in `host`. The first time a node is shown in this
 * session, its process is started (new node), re-attached (still running after a
 * webview reload) or restored as stopped with its saved output.
 */
export function mountTerminal(nodeId: string, host: HTMLElement, payload: TerminalPayload, zoom: number) {
  // Backstop: the chat view never mounts an xterm, and a chat must never reach a process start from here.
  if (payload.engine) return;
  const existing = entries.get(nodeId);
  const entry = existing ?? create(nodeId);
  entry.host = host;
  if (entry.screen.parentElement !== host) host.appendChild(entry.screen);
  if (!watchingScale) {
    watchingScale = true;
    // Cells are whole device pixels only for the ratio they were sized for.
    watchDevicePixelRatio(window, () => {
      for (const [id, shown] of entries) if (shown.host) layoutTerminal(id, shown.host, shown.zoom);
    });
  }
  if (!entry.opened) {
    entry.term.open(entry.screen);
    entry.opened = true;
  }
  // Also tells the WebGL pool it is on screen: it draws with the DOM renderer until the pool lends it a context.
  layoutTerminal(nodeId, host, zoom);
  if (existing) return;
  if (runAutostart(nodeId, () => entry, payload)) return;
  if (livePtys.delete(nodeId)) void reattachSession(nodeId, entry.term, entry.session);
  else entry.restoring = restoreSession(nodeId, entry.term, entry.session);
}

/**
 * `host` no longer shows the terminal (its node left the canvas: a workspace
 * switch, a folded group): its WebGL context may go to a terminal on screen.
 * Its xterm lives on, and a later mount shows it again.
 */
export function unmountTerminal(nodeId: string, host: HTMLElement) {
  const entry = entries.get(nodeId);
  if (entry?.opened && entry.host === host) webglPool.show(nodeId, false);
}

/** The canvas moves: WebGL contexts are made once it is still (./webglPool.ts). */
export function canvasMoved() {
  webglPool.busy();
}

/** The terminals drawing with WebGL, for tests. */
export function webglHolders(): string[] {
  return webglPool.holders();
}

/**
 * Starts a node marked by `markForAutostart`, at once or after its delay; false if it was not marked, or already started.
 * `resync`: once the process is up, it learns the grid its xterm has by then.
 */
function runAutostart(nodeId: string, entryOf: () => Entry, payload: TerminalPayload, resync = false): boolean {
  return autostart.run(nodeId, () => {
    // Started by hand meanwhile ("Relancer"): it must not be spawned twice. Being carried into a chat: not at all.
    if (statusOf(nodeId).state !== "starting" || isCarrying(nodeId)) return;
    const { term } = entryOf();
    // The node may have been edited while it waited for its turn.
    const latest = sessionOf(nodesStore.getState().nodes[nodeId]) ?? payload;
    const started = booted(nodeId, () => startSession(nodeId, term, latest, "new"));
    // A canvas may have sized the terminal while its process was still being spawned: that resize had nothing to resize.
    if (resync) void started.then(() => (isRunning(nodeId) ? ptyResize(nodeId, term.cols, term.rows) : undefined)).catch(() => undefined);
  });
}

/**
 * Starts a terminal just created without waiting for a canvas to show it: one
 * in another workspace is mounted by nothing, and one that arrives on its own
 * must not scroll the view to get mounted. Its output waits in xterm's buffer,
 * which the first mount adopts as it is. The mark of `markForAutostart` is
 * shared with `mountTerminal`: whichever comes first starts it, once.
 */
export function startUnseen(nodeId: string, payload: TerminalPayload) {
  // A chat is started by nobody: the engine runs it.
  if (payload.engine) return;
  // Not marked, or no longer (started, closed): nothing to start, and no xterm to make for a node that is gone.
  if (statusOf(nodeId).state !== "starting") return;
  // Made now, not at its turn: a mount in between finds it and shows it, instead of restoring a stopped terminal over its start.
  const entry = entries.get(nodeId) ?? create(nodeId);
  runAutostart(nodeId, () => entry, payload, true);
}

/** A new session starts: its screen and its silence are measured from here, not from the previous one's. */
async function freshen(nodeId: string, entry: Entry) {
  // Whatever was written in the old session's prompt went with it.
  clearDraft(nodeId);
  entry.since?.dispose();
  entry.since = await freshScreen(entry.term);
  entry.lastOutput = undefined;
}

/**
 * Runs `start`, a start of `nodeId`, as a boot (./boot.ts): from this call until its CLI's prompt is up, what the user
 * types waits, then goes in. Once its process is spawned, its screen is watched for that prompt.
 */
function booted(nodeId: string, start: () => Promise<void>): Promise<void> {
  const token = beginBoot(nodeId);
  const watch = () => {
    const agent = sessionOf(nodesStore.getState().nodes[nodeId])?.agent;
    if (!agent) return void endBoot(nodeId, token, "gone");
    void watchBoot(nodeId, token, {
      agent,
      running: () => isRunning(nodeId),
      screen: () => freshText(nodeId, 50),
      quietMs: () => quietFor(nodeId),
    });
  };
  return start().then(watch, (error: unknown) => {
    void endBoot(nodeId, token, "gone");
    throw error;
  });
}

/**
 * Starts a terminal again from a keystroke, as its resume card does: Claude, or Codex, takes its conversation up
 * again (`relaunchMode`). A user who types into a stopped agent's screen means to go on with what it shows; a new
 * conversation is the "New session" of its menu. Not while it is being started already (its menu, its resume card,
 * a mission's relaunch): its old process's exit makes it look stopped, and a key typed then would start a second one.
 * The key that starts it, and what follows, wait for its prompt (`booted`, begun before the first await: xterm sends
 * that key to onData right after onKey); a lone Enter that woke it sends nothing (`heldWrites`).
 */
async function startFromKeystroke(nodeId: string, entry: Entry) {
  // Being carried into a chat (`./carrying.ts`): its session is not its own to start again.
  if (isRestarting(nodeId) || isCarrying(nodeId)) return;
  const payload = sessionOf(nodesStore.getState().nodes[nodeId]);
  if (!payload) return;
  autostart.cancel(nodeId);
  await booted(nodeId, () => relaunchSession(nodeId, entry.term, payload, relaunchMode(payload), () => freshen(nodeId, entry)));
}

/** How long the terminal has written nothing; 0 before its first output. */
export function quietFor(nodeId: string): number {
  const last = entries.get(nodeId)?.lastOutput;
  return last === undefined ? 0 : Date.now() - last;
}

/** How long since the user last typed in the terminal; Infinity if never. */
export function typedAgo(nodeId: string): number {
  const last = entries.get(nodeId)?.lastInput;
  return last === undefined ? Infinity : Date.now() - last;
}

/** How long since the user last pressed a key in the terminal, pasted into it or focused it; Infinity if never. */
export function touchedAgo(nodeId: string): number {
  const last = entries.get(nodeId)?.lastTouch;
  return last === undefined ? Infinity : Date.now() - last;
}

/** Whether the keyboard is in the terminal now. */
export function hasFocus(nodeId: string): boolean {
  const screen = entries.get(nodeId)?.screen;
  const active = typeof document === "undefined" ? null : document.activeElement;
  return screen !== undefined && active !== null && screen.contains(active);
}

/** The last `lines` lines its current session wrote: a relaunched agent is judged on its new screen (final review H2). */
export function freshText(nodeId: string, lines: number): string {
  const entry = entries.get(nodeId);
  if (!entry) return "";
  return textSince(entry.term, entry.since, lines);
}

/** The last `lines` lines of the terminal, as plain text. */
export function terminalText(nodeId: string, lines: number): string {
  const term = entries.get(nodeId)?.term;
  return term ? bufferText(term.buffer.active, lines) : "";
}

/** True while a process started before a webview reload awaits re-attachment. */
export function isLiveInRust(nodeId: string): boolean {
  return livePtys.has(nodeId);
}

/**
 * A process still running in Rust since a webview reload, its node not shown again since: it runs, so a restart
 * stops it and waits for its exit first, as any running one's, instead of a start that Rust refuses.
 */
function adoptLive(nodeId: string) {
  if (livePtys.delete(nodeId)) terminalStatusStore.getState().set(nodeId, { state: "running" });
}

/**
 * Starts a terminal that may not be on screen yet ("Reprendre toutes les
 * conversations"): Claude resumes its session, other agents start anew. Its
 * output waits in xterm's buffer until the node is shown.
 */
export function resumeTerminal(nodeId: string) {
  const payload = sessionOf(nodesStore.getState().nodes[nodeId]);
  // Being carried into a chat: its session is the engine's to take (`./carrying.ts`).
  if (!payload || isCarrying(nodeId)) return;
  // A chat has no process to resume (and no xterm to make for it).
  if (payload.engine) return;
  const entry = entries.get(nodeId) ?? create(nodeId);
  autostart.cancel(nodeId);
  adoptLive(nodeId);
  void booted(nodeId, () => relaunchSession(nodeId, entry.term, payload, relaunchMode(payload), () => freshen(nodeId, entry))).catch(() => undefined);
}

/** Resolves once the new process is spawned. */
export function relaunchTerminal(nodeId: string, payload: TerminalPayload, mode: LaunchMode): Promise<void> {
  // Refused before any xterm is made: a chat's process is the engine's, and the caller learns it from the rejection.
  if (payload.engine || isEngineNode(nodeId)) return Promise.reject(new Error(messages(engineMessages).noProcess));
  if (isCarrying(nodeId)) return Promise.reject(new Error(messages(engineMessages).carry.why.busy));
  // A terminal not shown since the app started has no xterm yet: a mission still starts it.
  const entry = entries.get(nodeId) ?? create(nodeId);
  autostart.cancel(nodeId);
  adoptLive(nodeId);
  return booted(nodeId, () => relaunchSession(nodeId, entry.term, payload, mode, () => freshen(nodeId, entry)));
}

export function stopTerminal(nodeId: string) {
  void ptyKill(nodeId).catch(() => undefined);
}

/** The keyboard to the node: to its xterm, or to the message field of a chat, which has none. */
export function focusTerminal(nodeId: string) {
  entries.get(nodeId)?.term.focus();
  if (isEngineNode(nodeId)) document.querySelector<HTMLElement>(`[data-terminal="${CSS.escape(nodeId)}"] [data-chat-field]`)?.focus();
}

/** The node's xterm, for the canvas wheel (terminalWheel.ts). */
export function xtermOf(nodeId: string): Terminal | undefined {
  return entries.get(nodeId)?.term;
}

/** The terminal's selection, empty without one ("Copy" of its radial menu). */
export function terminalSelection(nodeId: string): string {
  return entries.get(nodeId)?.term.getSelection() ?? "";
}

/** Text pasted into a terminal as by Ctrl+V: bracketed when its program asks for it. */
export function pasteIntoTerminal(nodeId: string, text: string) {
  notePastedBlock(nodeId, text);
  entries.get(nodeId)?.term.paste(text);
}

/**
 * A clipboard's image pasted into a terminal as by Ctrl+V: saved, its path
 * pasted (./imagePaste.ts). False when the data holds text or no image, which
 * then goes through `pasteIntoTerminal` (the radial menu's "Paste").
 */
export function pasteImageIntoTerminal(nodeId: string, data: DataTransfer): boolean {
  const image = pastedImage(data);
  if (image) void pasteImage(image, (text) => pasteIntoTerminal(nodeId, text));
  return image !== null;
}

/**
 * Frees the terminal of a node that goes on as a chat ("Continue as chat", `@/engine/continueAsChat`): its xterm, its
 * start and its status, the node itself kept. Its process was stopped before.
 */
export function releaseTerminal(nodeId: string) {
  webglPool.forget(nodeId);
  entries.get(nodeId)?.stopCopy?.();
  entries.get(nodeId)?.term.dispose();
  entries.delete(nodeId);
  autostart.cancel(nodeId);
  forgetBoot(nodeId);
  terminalStatusStore.getState().remove(nodeId);
}

/** Stops the process and frees the terminal of a node removed from the canvas; its record waits, unsaved, for an undo. */
export function disposeTerminal(nodeId: string) {
  // Before the node row goes (it is how a chat is told from a terminal): the engine lets the chat's thread go.
  if (isEngineNode(nodeId)) closeChat(nodeId);
  stopTerminal(nodeId);
  nodesStore.getState().close(nodeId);
  // Before the xterm: its context is freed now, and the pool does not lend it again.
  webglPool.forget(nodeId);
  entries.get(nodeId)?.stopCopy?.();
  entries.get(nodeId)?.term.dispose();
  entries.delete(nodeId);
  autostart.cancel(nodeId);
  forgetBoot(nodeId);
  terminalStatusStore.getState().remove(nodeId);
}
