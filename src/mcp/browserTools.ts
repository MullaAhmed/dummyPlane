import AGENT_LOCKS from "../../src-tauri/src/browser/agent-locks.js?raw";
import { projectOfNode } from "@/agentPresets/launch";
import { messages } from "@/i18n";
import {
  nativeBrowserAvailable,
  nativeCdp,
  nativeCdpSubscribe,
  nativeClose,
  nativeDialog,
  nativeHistory,
  nativeLock,
  nativeFrameAllowed,
  nativeTicket,
  nativeNavigate,
  nativeAgentTabs,
  nativeOpen,
  nativePlace,
  nativeTabs,
  onNativeBrowser,
  onNativeCdp,
  type NativeBrowserEvent,
  type NativeCdpEvent,
  type NativeDialog,
  type NativeTab,
} from "@/ipc/nativeBrowser";
import { nodesStore, terminalOf } from "@/store/nodes";
import { projectsStore } from "@/store/projects";
import { refused, said, type ToolResult } from "./agentTools";
import { browserMessages } from "./browserMessages";
import { renderSnapshot, type AxNode, type FrameTree, type RefTarget } from "./browserSnapshot";

/*
 * The agent tools of the built-in browser (docs/design/native-browser.md, "Agent tools"): an engine chat drives its own
 * chat's native tabs over CDP (`@/ipc/nativeBrowser`: no debugging port). The guard hook asks the person before the
 * calls that need it (`src-tauri/src/agents/browser_guard`); these only run them. A tab must be the calling chat's.
 *
 * Frames: Target.setAutoAttach (flatten) once per tab, and the cross-origin iframes' sessions kept from
 * Target.attachedToTarget. A snapshot reads each frame's tree in its session; a ref remembers its session; a click is
 * always dispatched at the top level (Chrome routes it by position), at the element's box plus its iframes' offsets.
 */

const t = () => messages(browserMessages);

/** The tools' names, as the agent calls them. */
export const BROWSER_TOOLS: ReadonlySet<string> = new Set([
  "browser_open",
  "browser_tabs",
  "browser_navigate",
  "browser_snapshot",
  "browser_act",
  "browser_evaluate",
  "browser_wait_for",
  "browser_screenshot",
  "browser_dialog",
  "browser_close",
  "browser_resize",
]);

/** Waits and limits, in ms; mutable for the tests. Rust gives up on a tool call after 30 s: nothing here waits longer than 25. */
export const pace = {
  /** After a navigation starts, before looking whether the tab still loads. */
  afterNavigate: 150,
  /** Longest wait for a page to load after browser_open / browser_navigate. */
  loadWait: 8_000,
  poll: 250,
  /** After Target.setAutoAttach, for the frames already there to be told. */
  frames: 100,
  /** After a click, a key or a choice: for a file chooser or a download it opened to be told. */
  settle: 250,
  /** A mouse or key event: they come back at once, unless a page dialog holds them. */
  input: 3_000,
  call: 10_000,
  evaluate: 25_000,
};

const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

// ---- What a tool answers --------------------------------------------------------------------------------------

export interface PictureResult {
  content: ({ type: "text"; text: string } | { type: "image"; data: string; mimeType: string })[];
  isError?: boolean;
}
export type BrowserResult = ToolResult | PictureResult;

const isResult = (value: object): value is BrowserResult => "content" in value;

// ---- Tabs' state: frames, refs, the page dialog ----------------------------------------------------------------

interface Frame {
  session: string;
  targetId: string;
  /** The session it hangs from (none: the top page). */
  parent?: string;
  url: string;
}

interface TabState {
  frames: Map<string, Frame>;
  refs: Map<string, RefTarget>;
  dialog?: NativeDialog;
  /** The page asked for a file (its chooser is intercepted: agents cannot upload yet). */
  chooser?: boolean;
  /** The last sign-in a page of the tab asked for, refused (`authRefused`). */
  signIn?: { origin: string; scheme: string; at: number };
  /** When the page last started a download the person is asked about. */
  downloadAt?: number;
  /** Calls waiting on the page, told when a dialog opens. */
  waiters: Set<() => void>;
  /** The passkey locks are in place (`keepPasskeysOut`). */
  passkeysOut?: boolean;
  /** Each frame the last snapshot read (its site allowed), by its session: its document's mark then. */
  frameMarks: Map<string, string>;
  ready?: Promise<void>;
}

const tabs = new Map<string, TabState>();

function stateOf(tabId: string): TabState {
  let state = tabs.get(tabId);
  if (!state) {
    state = { frames: new Map(), refs: new Map(), waiters: new Set(), frameMarks: new Map() };
    tabs.set(tabId, state);
  }
  return state;
}

const AUTO_ATTACH = { autoAttach: true, waitForDebuggerOnStart: false, flatten: true };

function onCdp(event: NativeCdpEvent) {
  const params = (event.params ?? {}) as { sessionId?: string; targetInfo?: { targetId?: string; type?: string; url?: string } };
  if (event.method === "Target.attachedToTarget") {
    const info = params.targetInfo;
    if (!params.sessionId || info?.type !== "iframe" || !info.targetId) return;
    stateOf(event.tabId).frames.set(params.sessionId, { session: params.sessionId, targetId: info.targetId, parent: event.session, url: info.url ?? "" });
    // Its own iframes are told by the same events, under its session.
    void Promise.resolve(nativeCdp(event.tabId, "Target.setAutoAttach", AUTO_ATTACH, params.sessionId)).catch(() => undefined);
  } else if (event.method === "Page.fileChooserOpened") {
    stateOf(event.tabId).chooser = true;
  } else if (event.method === "Target.detachedFromTarget" && params.sessionId) {
    const { frames } = stateOf(event.tabId);
    frames.delete(params.sessionId);
    for (const frame of [...frames.values()]) if (frame.parent === params.sessionId) frames.delete(frame.session);
  }
}

function onBrowser(event: NativeBrowserEvent) {
  if (event.kind === "closed") tabs.delete(event.tabId);
  else if (event.kind === "dialog") {
    const state = stateOf(event.tabId);
    state.dialog = event.dialog;
    for (const waiter of [...state.waiters]) waiter();
  } else if (event.kind === "authRefused") {
    stateOf(event.tabId).signIn = { origin: event.origin, scheme: event.scheme, at: Date.now() };
  } else if (event.kind === "download" && event.download.state === "asked") {
    stateOf(event.tabId).downloadAt = Date.now();
  } else if (event.kind === "dialogClosed") {
    const state = tabs.get(event.tabId);
    if (state?.dialog?.dialogId === event.dialogId) state.dialog = undefined;
  }
}

let listening: Promise<void> | undefined;
/** The events of the browser, listened to from the app's start (a dialog is known only from its event). Once. */
export function installBrowserEvents(): Promise<void> {
  listening ??= (async () => {
    await onNativeCdp(onCdp);
    await onNativeBrowser(onBrowser);
  })().catch((error: unknown) => {
    listening = undefined;
    throw error;
  });
  return listening;
}

/** For the tests: everything forgotten, the events listened to again. */
export function resetBrowserTools() {
  tabs.clear();
  listening = undefined;
}

/** A call that did not come back: a page dialog holds it, or it is slow. */
class Blocked extends Error {
  constructor(
    readonly why: "dialog" | "timeout",
    readonly ms: number,
  ) {
    super(why);
  }
}

/** A ref whose element is gone, or has no place on the page. */
/** The page is not the one the guard judged the call on: nothing was done on it. */
class Changed extends Error {}
class NoCall extends Error {}

/**
 * The page the guard judged this call on, tied to its own document: its origin is read with the document's mark (set
 * by the host before any of its scripts) in one step. Answers the mark, for the act to check in the same step as it
 * acts (`still`, and the wrapped script of `evaluate`).
 */
async function approved(on: On, tool: string, call: string | undefined): Promise<string> {
  // No id, no ticket: the call cannot be tied to its approval.
  if (!call) throw new NoCall();
  // The call's own ticket, spent once: another call on the tab never moves it.
  const ticket = await nativeTicket(on.tabId, tool, call);
  if (!ticket) throw new Changed();
  on.ticket = ticket.ticket;
  on.origin = ticket.origin;
  const read = await cdp<RuntimeResult>(on, "Runtime.evaluate", { expression: READ_DOC, returnByValue: true });
  const page = read?.result?.value as { o?: unknown; d?: unknown } | undefined;
  if (!page || page.o !== ticket.origin || typeof page.d !== "string" || page.d === "") throw new Changed();
  return page.d;
}

const READ_DOC = "({o:location.origin,d:window.__dpDoc})";

/** The document (of the top page, or of a frame's session) is still the one judged: else nothing is done. */
async function still(on: On, mark: string, session?: string): Promise<void> {
  const read = await cdp<RuntimeResult>(on, "Runtime.evaluate", { expression: `window.__dpDoc===${inCode(mark)}`, returnByValue: true }, session);
  if (read?.result?.value !== true) throw new Changed();
}

/**
 * A frame of the tab, as a call may use it: its own document's mark, when its page is of the top page's origin or of a
 * site the person allowed (`browser_native_frame_allowed`); none for any other, which is left out.
 */
async function frameMark(on: On, origin: string, session: string): Promise<string | undefined> {
  const read = await cdp<RuntimeResult>(on, "Runtime.evaluate", { expression: READ_DOC, returnByValue: true }, session).catch(() => undefined);
  const page = read?.result?.value as { o?: unknown; d?: unknown } | undefined;
  if (!page || typeof page.o !== "string" || typeof page.d !== "string" || page.d === "") return undefined;
  if (page.o !== origin && !(await nativeFrameAllowed(on.tabId, page.o))) return undefined;
  return page.d;
}

// ---- Frames of sites not allowed (F-1) -------------------------------------------------------------------------

interface CdpFrame {
  frame?: { id?: string; securityOrigin?: string; url?: string };
  childFrames?: CdpFrame[];
}

interface Placed {
  origin: string;
  /** The out-of-process frame's own session; none for a frame drawn by its parent's process. */
  session?: string;
  top?: boolean;
}

/** Every frame of the tab the browser knows, by its id: its origin as the browser has it (never as its page says). */
async function placeFrames(on: On, state: TabState): Promise<Map<string, Placed>> {
  const placed = new Map<string, Placed>();
  const walk = (tree: CdpFrame | undefined, session: string | undefined, top: boolean) => {
    const id = tree?.frame?.id;
    if (!id) return;
    placed.set(id, { origin: tree.frame?.securityOrigin ?? "", session: top ? undefined : session, top });
    for (const child of tree.childFrames ?? []) walk(child, undefined, false);
  };
  const root = await cdp<{ frameTree?: CdpFrame }>(on, "Page.getFrameTree");
  walk(root?.frameTree, undefined, true);
  for (const frame of state.frames.values()) {
    const tree = await cdp<{ frameTree?: CdpFrame }>(on, "Page.getFrameTree", {}, frame.session).catch(() => undefined);
    if (!tree?.frameTree?.frame?.id) continue;
    // Its root is the frame itself, in its own process: kept with its session.
    const own = tree.frameTree;
    placed.set(own.frame!.id!, { origin: own.frame?.securityOrigin ?? "", session: frame.session });
    for (const child of own.childFrames ?? []) walk(child, undefined, false);
  }
  return placed;
}

/** Whether a frame may be read or acted on: the top page's, one of its origin, or of a site the person allowed. */
function frameOk(on: On, placed: Map<string, Placed>, seen: Map<string, boolean>) {
  return async (id: string | undefined): Promise<boolean> => {
    const frame = id ? placed.get(id) : undefined;
    if (!frame) return false;
    if (frame.top || frame.origin === on.origin) return true;
    if (!/^https?:\/\//.test(frame.origin)) return false;
    let ok = seen.get(frame.origin);
    if (ok === undefined) {
      ok = await nativeFrameAllowed(on.tabId, frame.origin).catch(() => false);
      seen.set(frame.origin, ok);
    }
    return ok;
  };
}

interface DomNode {
  backendNodeId?: number;
  frameId?: string;
  children?: DomNode[];
  contentDocument?: DomNode;
  shadowRoots?: DomNode[];
}

/**
 * The frames on the page of a site not allowed (or that cannot be placed): their origins, and, with `drawn`, only those
 * the page draws (a frame not rendered, or of a few pixels, shows nothing).
 */
async function strangers(on: On, state: TabState, drawn: boolean): Promise<string[]> {
  const placed = await placeFrames(on, state);
  const ok = frameOk(on, placed, new Map());
  const out = new Set<string>();
  for (const session of [undefined, ...[...state.frames.values()].map((frame) => frame.session)]) {
    const doc = await cdp<{ root?: DomNode }>(on, "DOM.getDocument", { depth: -1, pierce: true }, session).catch(() => undefined);
    if (!doc?.root) {
      if (session === undefined) out.add("the page");
      continue;
    }
    const owners: DomNode[] = [];
    const walk = (node: DomNode | undefined) => {
      if (!node) return;
      if (node.frameId && node.backendNodeId) owners.push(node);
      for (const child of node.children ?? []) walk(child);
      for (const root of node.shadowRoots ?? []) walk(root);
      walk(node.contentDocument);
    };
    walk(doc.root);
    for (const owner of owners) {
      if (await ok(owner.frameId)) continue;
      if (drawn) {
        const box = await cdp<{ model?: { width?: number; height?: number } }>(on, "DOM.getBoxModel", { backendNodeId: owner.backendNodeId }, session).catch(() => undefined);
        if (!box?.model || (box.model.width ?? 0) <= 4 || (box.model.height ?? 0) <= 4) continue;
      }
      out.add(placed.get(owner.frameId!)?.origin || "a frame dummyPlane cannot place");
    }
  }
  return [...out];
}

/** Whether a pointer at x,y of the top page lands in a frame that may be acted on, through each frame it lands in. */
async function spotAllowed(on: On, state: TabState, x: number, y: number): Promise<boolean> {
  const placed = await placeFrames(on, state);
  const ok = frameOk(on, placed, new Map());
  let session: string | undefined;
  let px = x;
  let py = y;
  for (let depth = 0; depth < 6; depth += 1) {
    const hit = await cdp<{ backendNodeId?: number; frameId?: string }>(on, "DOM.getNodeForLocation", { x: px, y: py, includeUserAgentShadowDOM: true, ignorePointerEventsNone: true }, session).catch(() => undefined);
    // Nothing there on the top page: the pointer lands on no frame.
    if (!hit?.backendNodeId) return depth === 0;
    if (hit.frameId && !(await ok(hit.frameId))) return false;
    const node = await cdp<{ node?: { frameId?: string } }>(on, "DOM.describeNode", { backendNodeId: hit.backendNodeId }, session).catch(() => undefined);
    if (!node?.node) return false;
    const inner = node.node.frameId;
    if (!inner) return true;
    if (!(await ok(inner))) return false;
    const frame = placed.get(inner);
    // A frame of the same process: the hit test already went into it.
    if (!frame?.session) return true;
    const box = await cdp<{ model?: { content?: number[] } }>(on, "DOM.getBoxModel", { backendNodeId: hit.backendNodeId }, session).catch(() => undefined);
    const quad = box?.model?.content;
    if (!quad || quad.length < 8) return false;
    px -= quad[0];
    py -= quad[1];
    session = frame.session;
  }
  return false;
}

// ---- Passkeys in a person's tab -----------------------------------------------------------------------------------

/**
 * Before an agent's act, script or move in a tab: its passkey locks, by the host (`browser_native_lock`). An agent's
 * tab (locked before its first page) has its virtual authenticator checked: the host closes the tab when it no longer
 * answers. A person's tab is locked now, for the rest of its life (a virtual authenticator on its target and on every
 * frame's, the locks in every document from now on and in the one shown): the person's own passkeys then fail in it,
 * which the pane tells them, with a new tab of theirs that has them. The frames the tool knows get the script layer in
 * the documents they hold now. The refusal's words when the locks are not there: the act does not run.
 */
async function keepPasskeysOut(on: On | undefined, tab: NativeTab, state: TabState | undefined): Promise<string | undefined> {
  try {
    await nativeLock(tab.tabId);
  } catch (error) {
    soft(error);
    const why = errorText(error);
    return why.startsWith("dummyPlane ") ? why : t().passkeysNotKept;
  }
  // Unlocked when the call began: whatever its documents had before is another lock's.
  if (state && !tab.locked) state.passkeysOut = false;
  if (tab.openedByAgent || !on || !state || state.passkeysOut) return undefined;
  try {
    for (const session of [undefined, ...[...state.frames.values()].map((frame) => frame.session)]) {
      await cdp(on, "Runtime.evaluate", { expression: AGENT_LOCKS }, session);
    }
    state.passkeysOut = true;
    return undefined;
  } catch (error) {
    soft(error);
    return t().passkeysNotKept;
  }
}

/** A call's hold on its tab: the tab, and the ticket its CDP calls are tied to once spent. */
interface On {
  tabId: string;
  ticket?: string;
  /** The origin its ticket was judged on. */
  origin?: string;
}

/**
 * A text as a string of JavaScript, for code that is put together here. JSON leaves as they are the characters that could
 * end a script's tag or a line where the code stands: they are written as escapes, which read the same.
 */
const inCode = (text: string) => JSON.stringify(text).replace(/[<>\u2028\u2029]/g, (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);

/** An agent's script, run only in the document judged: the check and the script are one step of the page's. */
export const tiedScript = (mark: string, expression: string) =>
  `(()=>{if(window.__dpDoc!==${inCode(mark)})throw new Error("dummyPlane: the page changed since it was judged");return (0,eval)(${inCode(expression)})})()`;

class Problem extends Error {
  constructor(readonly kind: "gone" | "hidden") {
    super(kind);
  }
}

const errorText = (error: unknown): string =>
  error instanceof Error ? error.message : typeof error === "object" && error !== null && "message" in error ? String((error as { message: unknown }).message) : String(error);

/**
 * One CDP call that cannot hold the tool for good: a page's alert, confirm or prompt stops its JavaScript thread, and the
 * input event or script that opened it does not return until it is answered. Ends as `Blocked` when a dialog opens
 * meanwhile, or after `ms`.
 */
function cdp<T = unknown>(on: On, method: string, params: object = {}, session?: string, ms = pace.call): Promise<T> {
  const { tabId, ticket } = on;
  const state = stateOf(tabId);
  return new Promise<T>((resolve, reject) => {
    let over = false;
    const end = () => {
      over = true;
      clearTimeout(timer);
      state.waiters.delete(onDialog);
    };
    const onDialog = () => {
      if (over) return;
      end();
      reject(new Blocked("dialog", ms));
    };
    const timer = setTimeout(() => {
      if (over) return;
      end();
      reject(new Blocked(state.dialog ? "dialog" : "timeout", ms));
    }, ms);
    state.waiters.add(onDialog);
    Promise.resolve(nativeCdp(tabId, method, params, session, ticket)).then(
      (value) => {
        if (over) return;
        end();
        resolve(value as T);
      },
      (error: unknown) => {
        if (over) return;
        end();
        reject(error);
      },
    );
  });
}

/** `.catch(soft)`: a call that may fail (an element already in view, a frame that went) fails quietly, a dialog does not. */
const soft = (error: unknown) => {
  if (error instanceof Blocked) throw error;
};

// ---- The caller's chat and tabs --------------------------------------------------------------------------------

const threadOf = (nodeId: string): string | undefined => terminalOf(nodesStore.getState().nodes[nodeId])?.engine?.threadId;

/** The browser's tools are listed to a chat of the engine, when the built-in browser is there (Windows, WebView2, the setting). */
export async function browserToolSpecs(nodeId: string) {
  if (!threadOf(nodeId)) return [];
  const on = await Promise.resolve(nativeBrowserAvailable()).then(
    (answer) => answer?.available === true,
    () => false,
  );
  return on ? specs() : [];
}

const chatOf = (nodeId: string): string | ToolResult => {
  const record = nodesStore.getState().nodes[nodeId];
  if (!terminalOf(record)) return refused(t().gone);
  return threadOf(nodeId) ?? refused(t().notAChat);
};

async function projectFolderOf(nodeId: string): Promise<string> {
  const cwd = terminalOf(nodesStore.getState().nodes[nodeId])?.cwd ?? "";
  const projectId = await projectOfNode(nodeId).catch(() => null);
  const path = projectId ? projectsStore.getState().projects.find((p) => p.id === projectId)?.path : undefined;
  return path || cwd;
}

const textArg = (value: unknown): string | undefined => (typeof value === "string" ? value : undefined);
const numberArg = (value: unknown): number | undefined => {
  const n = typeof value === "string" && value.trim() !== "" ? Number(value) : value;
  return typeof n === "number" && Number.isFinite(n) ? n : undefined;
};

/** The calling chat's tab `tabId`: any other tab, another chat's included, is refused. */
async function ownTab(nodeId: string, args: Record<string, unknown>): Promise<{ tab: NativeTab; threadId: string } | ToolResult> {
  const threadId = chatOf(nodeId);
  if (typeof threadId !== "string") return threadId;
  // As given, never trimmed: the guard judges this very id, and an id it does not know is refused there too.
  const tabId = textArg(args.tabId);
  if (!tabId) return refused(t().tabMissing);
  const tab = ((await nativeTabs(threadId)) ?? []).find((candidate) => candidate.tabId === tabId && candidate.threadId === threadId);
  return tab ? { tab, threadId } : refused(t().foreignTab(tabId));
}

/** Frames of the tab are watched once, and a tab nobody looks at is parked: it renders and takes input, hidden it does not. */
async function drive(tab: NativeTab): Promise<TabState> {
  await installBrowserEvents();
  const state = stateOf(tab.tabId);
  if (tab.mode === "hidden") await nativePlace(tab.tabId, "parked");
  state.ready ??= (async () => {
    await nativeCdpSubscribe(tab.tabId, ["Target.attachedToTarget", "Target.detachedFromTarget", "Page.fileChooserOpened"]);
    await nativeCdp(tab.tabId, "Target.setAutoAttach", AUTO_ATTACH);
    // A file chooser is never shown to an agent's click: the page's request is told, and nothing is uploaded.
    await nativeCdp(tab.tabId, "Page.enable");
    await nativeCdp(tab.tabId, "Page.setInterceptFileChooserDialog", { enabled: true });
    // The frames already there are told by events, just after.
    await sleep(pace.frames);
  })().catch((error: unknown) => {
    state.ready = undefined;
    throw error;
  });
  await state.ready;
  return state;
}

const dialogOpen = (state: TabState): ToolResult | undefined =>
  state.dialog ? refused(t().dialogOpen(state.dialog.kind, state.dialog.message)) : undefined;

/** What the agent hears when a call did not come back. */
function blockedAnswer(tabId: string, error: Blocked): ToolResult {
  const dialog = tabs.get(tabId)?.dialog;
  if (error.why === "dialog" && dialog) return said(t().dialogOpened(dialog.kind, dialog.message));
  return refused(t().dialogMaybe(error.ms));
}

/** A dialog opened by the thing just done is said at its end, and so are a file the page asked for and a download it
 * started: no silent gap where agents cannot go yet. */
const withDialog = (tabId: string, text: string): ToolResult => {
  const state = tabs.get(tabId);
  const lines = [text];
  if (state?.dialog) lines.push(t().dialogOpened(state.dialog.kind, state.dialog.message));
  if (state?.chooser) {
    state.chooser = false;
    lines.push(t().upload);
  }
  if (state?.downloadAt !== undefined && Date.now() - state.downloadAt < 5_000) {
    state.downloadAt = undefined;
    lines.push(t().download);
  }
  const signIn = signInRefused(tabId);
  if (signIn) lines.push(signIn);
  return said(lines.join("\n"));
};

/** A sign-in a page of the tab asked for in the last moments, refused: said once. */
function signInRefused(tabId: string): string | undefined {
  const state = tabs.get(tabId);
  const asked = state?.signIn;
  if (!state || !asked) return undefined;
  state.signIn = undefined;
  return Date.now() - asked.at < 30_000 ? t().signInRefused(asked.origin, asked.scheme) : undefined;
}

/** The same, a moment after an input: a chooser or a download it opened is told by an event just after it. */
const afterInput = async (tabId: string, text: string): Promise<ToolResult> => {
  await sleep(pace.settle);
  return withDialog(tabId, text);
};

// ---- Specs -----------------------------------------------------------------------------------------------------

function specs() {
  const d = t().tools;
  const tabId = { type: "string", description: d.tabId };
  return [
    {
      name: "browser_open",
      description: d.open,
      inputSchema: { type: "object", properties: { url: { type: "string", description: d.openUrl }, background: { type: "boolean", description: d.openBackground } } },
    },
    { name: "browser_tabs", description: d.tabs, inputSchema: { type: "object", properties: {} } },
    {
      name: "browser_navigate",
      description: d.navigate,
      inputSchema: {
        type: "object",
        properties: { tabId, url: { type: "string", description: d.navigateUrl }, action: { type: "string", enum: ["back", "forward", "reload"], description: d.navigateAction } },
        required: ["tabId"],
      },
    },
    { name: "browser_snapshot", description: d.snapshot, inputSchema: { type: "object", properties: { tabId }, required: ["tabId"] } },
    {
      name: "browser_act",
      description: d.act,
      inputSchema: {
        type: "object",
        properties: {
          tabId,
          action: { type: "string", enum: ["click", "type", "press", "scroll", "select", "hover"], description: d.actAction },
          ref: { type: "string", description: d.actRef },
          x: { type: "number", description: d.actX },
          y: { type: "number", description: d.actY },
          text: { type: "string", description: d.actText },
          key: { type: "string", description: d.actKey },
          deltaY: { type: "number", description: d.actDeltaY },
        },
        required: ["tabId", "action"],
      },
    },
    {
      name: "browser_evaluate",
      description: d.evaluate,
      inputSchema: { type: "object", properties: { tabId, expression: { type: "string", description: d.evaluateExpression } }, required: ["tabId", "expression"] },
    },
    {
      name: "browser_wait_for",
      description: d.waitFor,
      inputSchema: {
        type: "object",
        properties: { tabId, text: { type: "string", description: d.waitForText }, selector: { type: "string", description: d.waitForSelector }, timeoutMs: { type: "number", description: d.waitForTimeout } },
        required: ["tabId"],
      },
    },
    { name: "browser_screenshot", description: d.screenshot, inputSchema: { type: "object", properties: { tabId }, required: ["tabId"] } },
    {
      name: "browser_dialog",
      description: d.dialog,
      inputSchema: { type: "object", properties: { tabId, accept: { type: "boolean", description: d.dialogAccept }, text: { type: "string", description: d.dialogText } }, required: ["tabId", "accept"] },
    },
    { name: "browser_close", description: d.close, inputSchema: { type: "object", properties: { tabId }, required: ["tabId"] } },
    {
      name: "browser_resize",
      description: d.resize,
      inputSchema: {
        type: "object",
        properties: { tabId, width: { type: "number", minimum: 100, maximum: 4000, description: d.resizeWidth }, height: { type: "number", minimum: 100, maximum: 4000, description: d.resizeHeight } },
        required: ["tabId", "width", "height"],
      },
    },
  ];
}

// ---- Dispatch --------------------------------------------------------------------------------------------------

/** One call of a browser tool by the chat of `nodeId`; every failure is an answer the agent can read. */
/** `call`: the agent's call id (Claude Code's `_meta["claudecode/toolUseId"]`), when its client sends it: the guard's
 * ticket for this very call is spent. */
export async function browserTool(nodeId: string, name: string, args: Record<string, unknown>, call?: string): Promise<BrowserResult | undefined> {
  if (!BROWSER_TOOLS.has(name)) return undefined;
  try {
    switch (name) {
      case "browser_open":
        return await open(nodeId, args, call);
      case "browser_tabs":
        return await list(nodeId);
      case "browser_navigate":
        return await navigate(nodeId, args, call);
      case "browser_snapshot":
        return await snapshot(nodeId, args, call);
      case "browser_act":
        return await act(nodeId, args, call);
      case "browser_evaluate":
        return await evaluate(nodeId, args, call);
      case "browser_wait_for":
        return await waitFor(nodeId, args, call);
      case "browser_screenshot":
        return await screenshot(nodeId, args, call);
      case "browser_dialog":
        return await dialog(nodeId, args);
      case "browser_close":
        return await close(nodeId, args);
      default:
        return await resize(nodeId, args);
    }
  } catch (error) {
    if (error instanceof Blocked) return blockedAnswer(textArg(args.tabId) ?? "", error);
    if (error instanceof Changed) return refused(t().changed);
    if (error instanceof NoCall) return refused(t().noCallId);
    return refused(t().failed(errorText(error)));
  }
}

// ---- Tabs ------------------------------------------------------------------------------------------------------

/** A bare host is an address: https, or http for the local machine. */
function withScheme(raw: string): string | undefined {
  const url = raw.trim();
  if (!url) return undefined;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(url) || /^(about|data|blob|file):/i.test(url)) return url;
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?([/?#]|$)/i.test(url)) return `http://${url}`;
  if (/^[^\s/?#:]+\.[^\s/?#]+/.test(url) || /^[^\s/?#]+:\d+/.test(url)) return `https://${url}`;
  return undefined;
}

/** The tab, once it has stopped loading (or after `pace.loadWait`). */
async function settled(threadId: string, tabId: string): Promise<NativeTab | undefined> {
  await sleep(pace.afterNavigate);
  const end = Date.now() + pace.loadWait;
  for (;;) {
    const tab = ((await nativeTabs(threadId)) ?? []).find((candidate) => candidate.tabId === tabId);
    if (!tab || !tab.loading || Date.now() >= end) return tab;
    await sleep(pace.poll);
  }
}

async function open(nodeId: string, args: Record<string, unknown>, call?: string): Promise<BrowserResult> {
  const m = t();
  const threadId = chatOf(nodeId);
  if (typeof threadId !== "string") return threadId;
  const raw = args.url;
  if (raw !== undefined && raw !== null && typeof raw !== "string") return refused(m.notText("url"));
  const url = typeof raw === "string" && raw.trim() ? withScheme(raw) : undefined;
  if (typeof raw === "string" && raw.trim() && !url) return refused(m.badUrl(raw.trim()));
  const made = await nativeOpen(threadId, await projectFolderOf(nodeId), url, true, call);
  // An agent's tab renders and takes input: parked, unless the person has it live.
  if (made.mode === "hidden" || args.background === true) await nativePlace(made.tabId, "parked").catch(() => undefined);
  const now = url ? ((await settled(threadId, made.tabId)) ?? made) : made;
  return withDialog(made.tabId, `${m.opened(made.tabId, now.url || url || "")}${now.title ? ` "${now.title}"` : ""}`);
}

async function list(nodeId: string): Promise<BrowserResult> {
  const threadId = chatOf(nodeId);
  if (typeof threadId !== "string") return threadId;
  // Under Full auto the person's tabs are only counted (`browser_native_agent_tabs`).
  const listed = await nativeAgentTabs(threadId);
  const own = (listed?.tabs ?? []).filter((tab) => tab.threadId === threadId);
  const lines = own.map((tab) => t().tabLine(tab));
  if (listed?.personsHidden) lines.push(t().personsTabs(listed.personsHidden));
  return said(lines.length > 0 ? lines.join("\n") : t().noTabs);
}

async function navigate(nodeId: string, args: Record<string, unknown>, call?: string): Promise<BrowserResult> {
  const m = t();
  const own = await ownTab(nodeId, args);
  if (isResult(own)) return own;
  const { tab, threadId } = own;
  const { url, action } = args;
  if ((url === undefined || url === "") === (action === undefined || action === "")) return refused(m.needUrlOrAction);
  if (action !== undefined && action !== "") {
    if (action !== "back" && action !== "forward" && action !== "reload") return refused(m.badAction(String(action)));
    const unlocked = await keepPasskeysOut(undefined, tab, undefined);
    if (unlocked) return refused(unlocked);
    await nativeHistory(tab.tabId, action, true, call);
  } else {
    if (typeof url !== "string") return refused(m.notText("url"));
    const address = withScheme(url);
    if (!address) return refused(m.badUrl(url.trim()));
    const unlocked = await keepPasskeysOut(undefined, tab, undefined);
    if (unlocked) return refused(unlocked);
    await nativeNavigate(tab.tabId, address, true, call);
  }
  stateOf(tab.tabId).refs.clear();
  const now = (await settled(threadId, tab.tabId)) ?? tab;
  return withDialog(tab.tabId, m.navigated(m.where(now.url, now.title, now.loading)));
}

async function close(nodeId: string, args: Record<string, unknown>): Promise<BrowserResult> {
  const own = await ownTab(nodeId, args);
  if (isResult(own)) return own;
  await nativeClose(own.tab.tabId);
  tabs.delete(own.tab.tabId);
  return said(t().closed(own.tab.tabId));
}

async function resize(nodeId: string, args: Record<string, unknown>): Promise<BrowserResult> {
  const m = t();
  const own = await ownTab(nodeId, args);
  if (isResult(own)) return own;
  const width = numberArg(args.width);
  const height = numberArg(args.height);
  if (width === undefined) return refused(m.notNumber("width"));
  if (height === undefined) return refused(m.notNumber("height"));
  const w = Math.min(4000, Math.max(100, Math.round(width)));
  const h = Math.min(4000, Math.max(100, Math.round(height)));
  const on: On = { tabId: own.tab.tabId };
  const state = await drive(own.tab);
  const blocked = dialogOpen(state);
  if (blocked) return blocked;
  await cdp(on, "Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 0, mobile: false });
  return said(m.resized(w, h));
}

// ---- Reading ---------------------------------------------------------------------------------------------------

async function snapshot(nodeId: string, args: Record<string, unknown>, call?: string): Promise<BrowserResult> {
  const m = t();
  const own = await ownTab(nodeId, args);
  if (isResult(own)) return own;
  const { tab } = own;
  const state = await drive(tab);
  const blocked = dialogOpen(state);
  if (blocked) return blocked;
  const on: On = { tabId: tab.tabId };
  const mark = await approved(on, "browser_snapshot", call);
  const top = await cdp<{ nodes?: AxNode[] }>(on, "Accessibility.getFullAXTree");
  if (!top?.nodes?.length) return said(`${m.snapshotHead(tab.url, tab.title)}\n${m.snapshotEmpty}`);
  const frames: FrameTree[] = [];
  // A frame of another site is read only when the person allowed that site; each is tied to its own document.
  state.frameMarks.clear();
  let leftOut = 0;
  for (const frame of [...state.frames.values()]) {
    try {
      const frameDoc = await frameMark(on, on.origin ?? "", frame.session);
      if (!frameDoc) {
        leftOut += 1;
        continue;
      }
      const tree = await cdp<{ nodes?: AxNode[] }>(on, "Accessibility.getFullAXTree", {}, frame.session);
      await still(on, frameDoc, frame.session);
      state.frameMarks.set(frame.session, frameDoc);
      const owner = await cdp<{ backendNodeId?: number }>(on, "DOM.getFrameOwner", { frameId: frame.targetId }, frame.parent).catch((error: unknown) => {
        soft(error);
        return undefined;
      });
      frames.push({ session: frame.session, parent: frame.parent, owner: owner?.backendNodeId, url: frame.url, nodes: tree?.nodes ?? [] });
    } catch (error) {
      // A frame that went between the event and now.
      soft(error);
    }
  }
  // What was read is of the judged document only: a page that changed meanwhile gives nothing.
  await still(on, mark);
  const out = renderSnapshot(top.nodes, frames);
  state.refs = out.refs;
  const note = leftOut > 0 ? `\n${m.framesLeftOut(leftOut)}` : "";
  return said(`${m.snapshotHead(tab.url, tab.title)}\n${out.text}${note}`);
}

const MAX_VALUE_CHARS = 20_000;

async function evaluate(nodeId: string, args: Record<string, unknown>, call?: string): Promise<BrowserResult> {
  const m = t();
  const own = await ownTab(nodeId, args);
  if (isResult(own)) return own;
  const expression = textArg(args.expression);
  if (expression === undefined || !expression.trim()) return refused(m.notText("expression"));
  const state = await drive(own.tab);
  const blocked = dialogOpen(state);
  if (blocked) return blocked;
  const on: On = { tabId: own.tab.tabId };
  const mark = await approved(on, "browser_evaluate", call);
  const unlocked = await keepPasskeysOut(on, own.tab, state);
  if (unlocked) return refused(unlocked);
  const result = await cdp<RuntimeResult>(on, "Runtime.evaluate", { expression: tiedScript(mark, expression), returnByValue: true, awaitPromise: true }, undefined, pace.evaluate);
  if (result?.exceptionDetails) return refused(m.evalFailed(exceptionText(result.exceptionDetails)));
  return withDialog(own.tab.tabId, valueText(result?.result));
}

interface RuntimeResult {
  result?: { type?: string; subtype?: string; value?: unknown; description?: string };
  exceptionDetails?: { text?: string; exception?: { description?: string; value?: unknown } };
}

const exceptionText = (details: NonNullable<RuntimeResult["exceptionDetails"]>) => details.exception?.description ?? (details.exception?.value !== undefined ? String(details.exception.value) : (details.text ?? "error"));

function valueText(result: RuntimeResult["result"]): string {
  if (!result || result.type === "undefined") return "undefined";
  let text: string;
  if (result.value !== undefined) text = typeof result.value === "string" ? result.value : (JSON.stringify(result.value) ?? String(result.value));
  else text = result.description ?? result.type ?? "";
  return text.length > MAX_VALUE_CHARS ? `${text.slice(0, MAX_VALUE_CHARS)}\n… ${text.length - MAX_VALUE_CHARS} more characters cut.` : text;
}

async function waitFor(nodeId: string, args: Record<string, unknown>, call?: string): Promise<BrowserResult> {
  const m = t();
  const own = await ownTab(nodeId, args);
  if (isResult(own)) return own;
  const text = textArg(args.text);
  const selector = textArg(args.selector);
  const asked = numberArg(args.timeoutMs);
  const timeout = Math.min(pace.evaluate, Math.max(0, asked ?? 10_000));
  const state = await drive(own.tab);
  const blocked = dialogOpen(state);
  if (blocked) return blocked;
  const checks = [
    text ? `(document.body && document.body.innerText.includes(${inCode(text)}))` : "",
    selector ? `!!document.querySelector(${inCode(selector)})` : "",
  ].filter(Boolean);
  const on: On = { tabId: own.tab.tabId };
  const mark = await approved(on, "browser_wait_for", call);
  const expression = `(window.__dpDoc===${inCode(mark)}||(()=>{throw new Error("dp-page-changed")})())&&(${checks.length > 0 ? checks.join(" && ") : `document.readyState === "complete"`})`;
  const what = [text ? `text "${text}"` : "", selector ? `selector ${selector}` : ""].filter(Boolean).join(" and ");
  const started = Date.now();
  for (;;) {
    const result = await cdp<RuntimeResult>(on, "Runtime.evaluate", { expression, returnByValue: true });
    if (result?.exceptionDetails) {
      if (exceptionText(result.exceptionDetails).includes("dp-page-changed")) throw new Changed();
      return refused(m.evalSelector(exceptionText(result.exceptionDetails)));
    }
    const took = Date.now() - started;
    if (result?.result?.value === true) return said(checks.length > 0 ? m.waitedFor(what, took) : m.waitedLoad(took));
    if (took >= timeout) return refused(m.waitTimeout(what || "the page to load", took));
    await sleep(Math.min(pace.poll, Math.max(1, timeout - took)));
  }
}

async function screenshot(nodeId: string, args: Record<string, unknown>, call?: string): Promise<BrowserResult> {
  const own = await ownTab(nodeId, args);
  if (isResult(own)) return own;
  const { tab } = own;
  // A hidden tab does not paint: parked for the picture, then back as it was.
  const state = await drive(tab);
  try {
    const blocked = dialogOpen(state);
    if (blocked) return blocked;
    const on: On = { tabId: tab.tabId };
    const mark = await approved(on, "browser_screenshot", call);
    // A frame of a site not allowed would be in the pixels: no picture then (a snapshot leaves it out).
    const hidden = await strangers(on, state, true);
    if (hidden.length > 0) return refused(t().shotFrames(hidden.join(", ")));
    const shot = await cdp<{ data?: string }>(on, "Page.captureScreenshot", { format: "png" });
    await still(on, mark);
    if (!shot?.data) return refused(t().failed("no picture"));
    return {
      content: [
        { type: "text", text: t().shot(tab.url, tab.title) },
        { type: "image", data: shot.data, mimeType: "image/png" },
      ],
    };
  } finally {
    if (tab.mode === "hidden") await nativePlace(tab.tabId, "hidden").catch(() => undefined);
  }
}

async function dialog(nodeId: string, args: Record<string, unknown>): Promise<BrowserResult> {
  const m = t();
  const own = await ownTab(nodeId, args);
  if (isResult(own)) return own;
  await installBrowserEvents();
  const state = tabs.get(own.tab.tabId);
  const open = state?.dialog;
  if (!state || !open) return refused(m.noDialog);
  if (typeof args.accept !== "boolean") return refused(m.notText("accept (true or false)"));
  const text = args.text === undefined || args.text === null ? undefined : textArg(args.text);
  await nativeDialog(own.tab.tabId, open.dialogId, args.accept, text);
  state.dialog = undefined;
  return said(m.dialogAnswered(open.kind, args.accept));
}

// ---- Acting ----------------------------------------------------------------------------------------------------

const ACTIONS = new Set(["click", "type", "press", "scroll", "select", "hover"]);

/** The box a ref's element has on the page: the middle of its content, in its own frame's viewport. */
async function boxOf(on: On, target: RefTarget): Promise<{ x: number; y: number }> {
  const { session, backendNodeId } = target;
  await cdp(on, "DOM.scrollIntoViewIfNeeded", { backendNodeId }, session).catch(soft);
  const model = await cdp<{ model?: { content?: number[] } }>(on, "DOM.getBoxModel", { backendNodeId }, session).catch((error: unknown) => {
    soft(error);
    throw new Problem(/find node|No node|not found/i.test(errorText(error)) ? "gone" : "hidden");
  });
  const quad = model?.model?.content;
  if (!quad || quad.length < 8) throw new Problem("hidden");
  return { x: (quad[0] + quad[2] + quad[4] + quad[6]) / 4, y: (quad[1] + quad[3] + quad[5] + quad[7]) / 4 };
}

/** Where a frame's viewport starts on the top page: its <iframe> element's content box in its parent, and the parent's own offset. */
async function offsetOf(on: On, state: TabState, session: string | undefined): Promise<{ x: number; y: number }> {
  if (!session) return { x: 0, y: 0 };
  const frame = state.frames.get(session);
  if (!frame) throw new Problem("gone");
  const owner = await cdp<{ backendNodeId?: number }>(on, "DOM.getFrameOwner", { frameId: frame.targetId }, frame.parent).catch((error: unknown) => {
    soft(error);
    throw new Problem("gone");
  });
  if (owner?.backendNodeId === undefined) throw new Problem("gone");
  await cdp(on, "DOM.scrollIntoViewIfNeeded", { backendNodeId: owner.backendNodeId }, frame.parent).catch(soft);
  const above = await offsetOf(on, state, frame.parent);
  const model = await cdp<{ model?: { content?: number[] } }>(on, "DOM.getBoxModel", { backendNodeId: owner.backendNodeId }, frame.parent).catch((error: unknown) => {
    soft(error);
    throw new Problem("hidden");
  });
  const quad = model?.model?.content;
  if (!quad || quad.length < 2) throw new Problem("hidden");
  return { x: above.x + quad[0], y: above.y + quad[1] };
}

/** A ref's middle, on the top page: a click is dispatched there, at the top level. */
async function pointOf(on: On, state: TabState, target: RefTarget): Promise<{ x: number; y: number }> {
  const inFrame = await boxOf(on, target);
  const offset = await offsetOf(on, state, target.session);
  return { x: Math.round((inFrame.x + offset.x) * 10) / 10, y: Math.round((inFrame.y + offset.y) * 10) / 10 };
}

const mouse = (on: On, params: object) => cdp(on, "Input.dispatchMouseEvent", params, undefined, pace.input);

// Windows virtual-key codes of the keys with a name.
const NAMED_KEYS: Record<string, { key: string; code: string; vk: number; text?: string }> = {
  Enter: { key: "Enter", code: "Enter", vk: 13, text: "\r" },
  Tab: { key: "Tab", code: "Tab", vk: 9 },
  Escape: { key: "Escape", code: "Escape", vk: 27 },
  Backspace: { key: "Backspace", code: "Backspace", vk: 8 },
  Delete: { key: "Delete", code: "Delete", vk: 46 },
  Insert: { key: "Insert", code: "Insert", vk: 45 },
  ArrowUp: { key: "ArrowUp", code: "ArrowUp", vk: 38 },
  ArrowDown: { key: "ArrowDown", code: "ArrowDown", vk: 40 },
  ArrowLeft: { key: "ArrowLeft", code: "ArrowLeft", vk: 37 },
  ArrowRight: { key: "ArrowRight", code: "ArrowRight", vk: 39 },
  Home: { key: "Home", code: "Home", vk: 36 },
  End: { key: "End", code: "End", vk: 35 },
  PageUp: { key: "PageUp", code: "PageUp", vk: 33 },
  PageDown: { key: "PageDown", code: "PageDown", vk: 34 },
  Space: { key: " ", code: "Space", vk: 32, text: " " },
};
const KEY_ALIASES: Record<string, string> = { esc: "Escape", return: "Enter", del: "Delete", up: "ArrowUp", down: "ArrowDown", left: "ArrowLeft", right: "ArrowRight", pgup: "PageUp", pgdn: "PageDown", " ": "Space", spacebar: "Space" };
const MODIFIERS: Record<string, number> = { alt: 1, option: 1, control: 2, ctrl: 2, meta: 4, cmd: 4, command: 4, win: 4, shift: 8 };
/** What Control+<letter> does in an editable field: CDP key events do not run the browser's own shortcuts, these commands do. */
const EDIT_COMMANDS: Record<string, string> = { a: "selectAll", c: "copy", x: "cut", v: "paste", z: "undo", y: "redo" };

export interface KeyPress {
  key: string;
  code: string;
  vk: number;
  text?: string;
  modifiers: number;
  commands?: string[];
}

/** "Enter", "a", "Control+a", "Shift+Tab", "F5": the events of one press, or undefined for a key it does not know. */
export function parseKey(spec: string): KeyPress | undefined {
  const raw = spec.trim();
  if (!raw) return undefined;
  const plus = raw.length > 1 && raw.endsWith("+");
  const parts = plus ? [...raw.slice(0, -2).split("+").filter(Boolean), "+"] : raw.split("+").map((part) => part.trim());
  const last = parts.pop() ?? "";
  let modifiers = 0;
  for (const part of parts) {
    const bit = MODIFIERS[part.toLowerCase()];
    if (bit === undefined) return undefined;
    modifiers |= bit;
  }
  const word = KEY_ALIASES[last.toLowerCase()] ?? last;
  const named = Object.keys(NAMED_KEYS).find((name) => name.toLowerCase() === word.toLowerCase());
  const shortcut = (modifiers & 7) !== 0;
  let press: KeyPress | undefined;
  if (named) {
    const key = NAMED_KEYS[named];
    press = { key: key.key, code: key.code, vk: key.vk, text: shortcut ? undefined : key.text, modifiers };
  } else if (/^f([1-9]|1[0-2])$/i.test(word)) {
    const n = Number(word.slice(1));
    press = { key: `F${n}`, code: `F${n}`, vk: 111 + n, modifiers };
  } else if ([...word].length === 1) {
    const upper = word.toUpperCase();
    const shifted = (modifiers & 8) !== 0;
    const letter = /^[a-z]$/i.test(word);
    const digit = /^[0-9]$/.test(word);
    press = {
      key: letter && shifted ? upper : word,
      code: letter ? `Key${upper}` : digit ? `Digit${word}` : "",
      vk: letter || digit ? upper.charCodeAt(0) : word.charCodeAt(0),
      text: shortcut ? undefined : letter && shifted ? upper : word,
      modifiers,
    };
    const command = EDIT_COMMANDS[word.toLowerCase()];
    if (command && (modifiers & 6) !== 0) press.commands = [command];
  }
  return press;
}

async function pressKey(on: On, press: KeyPress, session: string | undefined) {
  const base = { key: press.key, code: press.code, windowsVirtualKeyCode: press.vk, nativeVirtualKeyCode: press.vk, modifiers: press.modifiers };
  await cdp(on, "Input.dispatchKeyEvent", { ...base, type: press.text ? "keyDown" : "rawKeyDown", ...(press.text ? { text: press.text, unmodifiedText: press.text } : {}), ...(press.commands ? { commands: press.commands } : {}) }, session, pace.input);
  await cdp(on, "Input.dispatchKeyEvent", { ...base, type: "keyUp" }, session, pace.input);
}

/** In the element's own page: the option of a <select> whose label or value is `wanted`. */
const SELECT_IN_PAGE = `function (wanted) {
  var el = this;
  while (el && el.tagName !== "SELECT") el = el.parentElement;
  if (!el) return { notSelect: true };
  var norm = function (s) { return String(s == null ? "" : s).replace(/\\s+/g, " ").trim().toLowerCase(); };
  var want = norm(wanted), options = Array.prototype.slice.call(el.options), found = -1, i;
  for (i = 0; i < options.length && found < 0; i++) if (norm(options[i].label) === want || norm(options[i].text) === want || norm(options[i].value) === want) found = i;
  for (i = 0; i < options.length && found < 0; i++) if (norm(options[i].label).indexOf(want) >= 0) found = i;
  if (found < 0) return { options: options.map(function (o) { return o.label || o.text; }) };
  if (el.multiple) options[found].selected = true; else el.selectedIndex = found;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
  return { ok: true, chosen: options[found].label || options[found].text };
}`;

async function act(nodeId: string, args: Record<string, unknown>, call?: string): Promise<BrowserResult> {
  const m = t();
  const own = await ownTab(nodeId, args);
  if (isResult(own)) return own;
  const { tab } = own;
  const action = textArg(args.action)?.trim().toLowerCase();
  if (!action || !ACTIONS.has(action)) return refused(m.badAct(String(args.action ?? "")));
  const state = await drive(tab);
  const blocked = dialogOpen(state);
  if (blocked) return blocked;
  const tabId = tab.tabId;
  const on: On = { tabId };

  const refName = textArg(args.ref)?.trim().toLowerCase();
  const x = numberArg(args.x);
  const y = numberArg(args.y);
  let target: RefTarget | undefined;
  if (refName) {
    target = state.refs.get(refName);
    if (!target) return refused(m.refMissing(refName));
  } else if ((x === undefined) !== (y === undefined)) return refused(m.needTarget(action));
  const label = target?.label ?? (x !== undefined && y !== undefined ? `${x},${y}` : "");
  const named = target ? `${refName} ${target.label}` : label;
  const mark = await approved(on, "browser_act", call);
  const unlocked = await keepPasskeysOut(on, tab, state);
  if (unlocked) return refused(unlocked);
  // A ref in a frame: that frame's own site must be allowed, and its document the one the snapshot read.
  const frameDoc = target?.session ? state.frameMarks.get(target.session) : undefined;
  if (target?.session) {
    if (!frameDoc || (await frameMark(on, on.origin ?? "", target.session)) !== frameDoc) return refused(m.frameNotAllowed);
  }
  // A spot given by x,y: the frame it lands in must be one the call may act on.
  if (!target && x !== undefined && y !== undefined && !(await spotAllowed(on, state, x, y))) return refused(m.spotInFrame);
  // Keys with no ref go where the page put its focus, which may be a frame of a site not allowed.
  if (!target && (action === "type" || action === "press")) {
    const left = await strangers(on, state, false);
    if (left.length > 0) return refused(m.typeFrames(left.join(", ")));
  }
  /** Right before an input: the top document, and the frame's, are still the ones judged. */
  const ready = async () => {
    await still(on, mark);
    if (target?.session && frameDoc) await still(on, frameDoc, target.session);
  };

  try {
    // Where the pointer goes: the ref's middle on the top page, or the spot given.
    const pointer = async (): Promise<{ x: number; y: number } | undefined> => {
      if (target) return pointOf(on, state, target);
      return x !== undefined && y !== undefined ? { x, y } : undefined;
    };
    switch (action) {
      case "click":
      case "hover": {
        const at = await pointer();
        if (!at) return refused(m.needTarget(action));
        await ready();
        await mouse(on, { type: "mouseMoved", x: at.x, y: at.y });
        if (action === "hover") return withDialog(tabId, m.did.hover(named, at.x, at.y));
        await mouse(on, { type: "mousePressed", x: at.x, y: at.y, button: "left", buttons: 1, clickCount: 1 });
        await mouse(on, { type: "mouseReleased", x: at.x, y: at.y, button: "left", buttons: 0, clickCount: 1 });
        return afterInput(tabId, m.did.click(named, at.x, at.y));
      }
      case "type": {
        const text = textArg(args.text);
        if (text === undefined || text === "") return refused(m.needText("type"));
        if (target) await focus(on, state, target);
        await ready();
        await cdp(on, "Input.insertText", { text }, target?.session, pace.input);
        return withDialog(tabId, m.did.type(named, [...text].length));
      }
      case "press": {
        const spec = textArg(args.key);
        if (!spec?.trim()) return refused(m.needKey);
        const press = parseKey(spec);
        if (!press) return refused(m.badKey(spec));
        if (target) await focus(on, state, target);
        await ready();
        await pressKey(on, press, target?.session);
        return afterInput(tabId, m.did.press(spec.trim(), named));
      }
      case "scroll": {
        const deltaY = numberArg(args.deltaY) ?? 400;
        let at = await pointer();
        if (!at) {
          const metrics = await cdp<{ cssVisualViewport?: { clientWidth?: number; clientHeight?: number } }>(on, "Page.getLayoutMetrics");
          at = { x: Math.round((metrics?.cssVisualViewport?.clientWidth ?? 200) / 2), y: Math.round((metrics?.cssVisualViewport?.clientHeight ?? 200) / 2) };
        }
        await ready();
        await mouse(on, { type: "mouseWheel", x: at.x, y: at.y, deltaX: 0, deltaY });
        return withDialog(tabId, m.did.scroll(deltaY, named));
      }
      default: {
        // select
        const text = textArg(args.text);
        if (!target) return refused(m.needTarget("select"));
        if (text === undefined || text === "") return refused(m.needText("select"));
        const node = await cdp<{ object?: { objectId?: string } }>(on, "DOM.resolveNode", { backendNodeId: target.backendNodeId }, target.session).catch((error: unknown) => {
          soft(error);
          throw new Problem("gone");
        });
        const objectId = node?.object?.objectId;
        if (!objectId) throw new Problem("gone");
        await ready();
        const done = await cdp<{ result?: { value?: { ok?: boolean; chosen?: string; notSelect?: boolean; options?: string[] } } }>(
          on,
          "Runtime.callFunctionOn",
          { objectId, functionDeclaration: SELECT_IN_PAGE, arguments: [{ value: text }], returnByValue: true },
          target.session,
        );
        const value = done?.result?.value;
        if (value?.ok) return withDialog(tabId, m.did.select(named, value.chosen ?? text));
        if (value?.notSelect) return refused(m.notASelect(named));
        return refused(m.noOption(named, (value?.options ?? []).map((option) => `"${option}"`).join(", ") || "none"));
      }
    }
  } catch (error) {
    if (error instanceof Problem) return refused(error.kind === "gone" ? m.refGone(refName ?? "") : m.refHidden(refName ?? ""));
    throw error;
  }
}

/** Keyboard focus on a ref's element: by DOM.focus, else a click on it. */
async function focus(on: On, state: TabState, target: RefTarget) {
  try {
    await cdp(on, "DOM.focus", { backendNodeId: target.backendNodeId }, target.session);
  } catch (error) {
    if (error instanceof Blocked) throw error;
    const at = await pointOf(on, state, target);
    await mouse(on, { type: "mouseMoved", x: at.x, y: at.y });
    await mouse(on, { type: "mousePressed", x: at.x, y: at.y, button: "left", buttons: 1, clickCount: 1 });
    await mouse(on, { type: "mouseReleased", x: at.x, y: at.y, button: "left", buttons: 0, clickCount: 1 });
  }
}
