/*
 * The built-in browser (Windows): each chat's tabs are native WebView2 views the app makes itself, on child windows of
 * the main window, in a profile of the chat's project. The page never reaches the app: no Tauri IPC, no host objects,
 * and all its traffic runs through the app's guard proxy (src-tauri/src/browser/proxy.rs). Design: docs/design/native-browser.md.
 *
 * This file is the contract between the Rust side (src-tauri/src/browser/commands.rs) and the UI and agent tools.
 */
import type { PickAnswer } from "@/engine/picked";
import { listen, type UnlistenFn } from "@/host";
import { call } from "./invoke";

/** A rectangle in device pixels of the main webview (CSS px × devicePixelRatio, rounded: callers snap first). */
export interface DeviceRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** live: shown at `rect`, takes input. parked: rendering and drivable, outside the window (an agent works in it).
 * hidden: not rendering (IsVisible false): input and screenshots wait until it is parked or live again. */
export type ViewMode = "live" | "parked" | "hidden";

export interface NativeTab {
  tabId: string;
  threadId: string;
  url: string;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  /** Set for a tab an agent opened (its chat's id); a tab the person opened has none. */
  openedByAgent: boolean;
  /** The tab whose window.open made it. */
  openerTabId?: string;
  /** In the project's agents' profile, apart from the person's sign-ins (what agents open under Full auto). */
  agentsProfile?: boolean;
  /** Passkeys, Windows Hello, print and payment are kept out of it: an agent's tab, or a person's an agent worked in. */
  locked?: boolean;
  /** A lock for an agent was taken out of the person's tab again, and the page shown may still have a part of it. */
  lockLeft?: boolean;
  /** A part of the person's page did not get its passkey lock: it stays blank, and agents get nothing of the page. */
  frameSilent?: boolean;
  /** The windows its page asked for that were not opened (no click or key first, or too many at once). */
  popupsDropped?: number;
  mode: ViewMode;
}

export interface NativeDialog {
  dialogId: string;
  kind: "alert" | "confirm" | "prompt" | "beforeunload";
  message: string;
  defaultText: string;
}

export interface NativeDownload {
  downloadId: string;
  url: string;
  /** Where it is written, once the person (or a rule) said yes. */
  path?: string;
  state: "asked" | "inProgress" | "completed" | "interrupted" | "refused";
}

/** A page's HTTP sign-in request in the person's own tab, asked inside the app (never the page's own words). */
export interface NativeAuth {
  authId: string;
  /** The full origin asking: scheme, host and port. */
  origin: string;
  scheme: "Basic" | "Digest" | "NTLM" | "Negotiate" | "another scheme";
  https: boolean;
  /** The origin of the tab's page when it asked: another than `origin` means a part of the page from another site asks. */
  pageOrigin?: string;
}

/** Why the app closed a tab by itself: its passkey lock no longer answered, or its page process ended while locked. */
export type NativeClosedReason = "lockGone" | "pageFailed" | "frameHeld";

/** What the Rust side tells, on the event "browser-native". */
export type NativeBrowserEvent =
  | { kind: "tab"; tab: NativeTab }
  /** `reason`: a check closed it (its passkey lock no longer answered, or its page process ended while locked). */
  | { kind: "closed"; tabId: string; threadId: string; reason?: NativeClosedReason }
  | { kind: "dialog"; tabId: string; threadId: string; dialog: NativeDialog }
  | { kind: "dialogClosed"; tabId: string; threadId: string; dialogId: string }
  | { kind: "download"; tabId: string; threadId: string; download: NativeDownload }
  /** The person's tab: a page asks for a sign-in, answered with `nativeAnswerAuth`. */
  | { kind: "auth"; tabId: string; threadId: string; auth: NativeAuth }
  | { kind: "authClosed"; tabId: string; threadId: string; authId: string }
  /** A tab an agent works in: a page asked for a sign-in and it was refused (no prompt opened). */
  | { kind: "authRefused"; tabId: string; threadId: string; origin: string; scheme: string }
  | { kind: "focus"; tabId: string; threadId: string; focused: boolean }
  /** A key the app keeps for itself, pressed while the page had the keyboard (the page never sees it). */
  | { kind: "shortcut"; tabId: string; threadId: string; key: string; ctrl: boolean; shift: boolean; alt: boolean }
  /** The guard proxy stopped: every page is cut off (fail closed) until it is up again. */
  | { kind: "proxy"; up: boolean; reason?: string };

/** What the browser's guard proxy did since the app started: counts only, never an address (null off Windows). */
export const nativeCounters = () => call<{ allowed: number; refused: number; tunnelsOpen: number; failures: number } | null>("browser_native_counters");

/** Is the built-in browser there: Windows, the WebView2 runtime, and the setting on. */
export const nativeBrowserAvailable = () => call<{ available: boolean; reason?: string }>("browser_native_available");

/** A new tab for a chat, in its project's profile; blank without a url. */
/** `callId`: the agent's call, by which the guard marks a Full auto open for the project's agents' profile. */
export const nativeOpen = (threadId: string, projectFolder: string, url?: string, openedByAgent = false, callId?: string) =>
  call<NativeTab>("browser_native_open", { threadId, projectFolder, url, openedByAgent, call: callId ?? null });

/** A new tab of the person's at the address another tab stands at: a page may have sent that tab there. */
export const nativeOpenShown = (threadId: string, projectFolder: string, url?: string) =>
  call<NativeTab>("browser_native_open", { threadId, projectFolder, url, openedByAgent: false, call: null, shown: true });

export const nativeTabs = (threadId: string) => call<NativeTab[]>("browser_native_tabs", { threadId });
export const nativeClose = (tabId: string) => call<void>("browser_native_close", { tabId });
/** All of a chat's tabs, when the chat goes. */
export const nativeCloseChat = (threadId: string) => call<void>("browser_native_close_chat", { threadId });

/** `byAgent`: an agent's guarded call. Else the person's, who takes the tab over (it is no longer the agent's own). */
/** `callId`: an agent's call, whose hook's ticket the move needs. */
export const nativeNavigate = (tabId: string, url: string, byAgent = false, callId?: string) => call<void>("browser_native_navigate", { tabId, url, byAgent, call: callId ?? null });
export const nativeHistory = (tabId: string, action: "back" | "forward" | "reload" | "stop", byAgent = false, callId?: string) =>
  call<void>("browser_native_history", { tabId, action, byAgent, call: callId ?? null });
/** Before an agent acts, runs a script or moves a tab: its passkey locks are checked (an agent's tab, closed when they no
 * longer answer) or put in place (a person's tab, for the rest of its life). Fails when the tab is not locked. */
export const nativeLock = (tabId: string) => call<void>("browser_native_lock", { tabId });
/** A chat's tabs for its agent's list: under Full auto, the person's are only counted. */
export const nativeAgentTabs = (threadId: string) => call<{ tabs: NativeTab[]; personsHidden: number }>("browser_native_agent_tabs", { threadId });

/** Where the view is and how: `rect` is needed for live. */
export const nativePlace = (tabId: string, mode: ViewMode, rect?: DeviceRect) => call<void>("browser_native_place", { tabId, mode, rect });

/** Give the page the keyboard (after a click into a live view). */
/** The call's own ticket from the guard (spent once): its id for the call's CDP calls, and the origin it was judged on. */
export const nativeTicket = (tabId: string, tool: string, callId?: string) => call<{ ticket: string; origin: string } | null>("browser_native_ticket", { tabId, tool, call: callId ?? null });
/** Whether a frame at `url` may be read or acted on by the tab's chat: its site allowed by the person. */
export const nativeFrameAllowed = (tabId: string, url: string) => call<boolean>("browser_native_frame_allowed", { tabId, url });
export const nativeFocus = (tabId: string) => call<void>("browser_native_focus", { tabId });

/** The view's pixels as the screen has them (PrintWindow): 7-9 ms, exact. Raw bytes: width (u32 LE), height (u32 LE),
 * then BGRA rows, top first. Only for a live or parked view; a hidden one keeps its last picture on the UI side. */
export async function nativePicture(tabId: string): Promise<ImageData> {
  const raw = await call<ArrayBuffer>("browser_native_picture", { tabId });
  const view = new DataView(raw);
  const w = view.getUint32(0, true);
  const h = view.getUint32(4, true);
  const src = new Uint8Array(raw, 8);
  const px = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < px.length; i += 4) {
    px[i] = src[i + 2];
    px[i + 1] = src[i + 1];
    px[i + 2] = src[i];
    px[i + 3] = 255;
  }
  return new ImageData(px, w, h);
}

/**
 * The person's button: waits for the element they click in the tab's page, outlined by the browser itself, and answers what
 * the host read of it. An error is one word for why it cannot be now (`picked::refusal`), or a failure. No agent's tool
 * calls it.
 */
export const nativePick = (tabId: string) => call<PickAnswer | { cancelled: true }>("browser_native_pick", { tabId });
export const nativePickCancel = (tabId: string) => call<void>("browser_native_pick_cancel", { tabId });

/** Answer a page's alert / confirm / prompt. */
export const nativeDialog = (tabId: string, dialogId: string, accept: boolean, text?: string) =>
  call<void>("browser_native_dialog", { tabId, dialogId, accept, text });

/** Answer a download's question. */
export const nativeAuthPending = (tabId: string) => call<NativeAuth[]>("browser_native_auth_pending", { tabId });
/** What is typed goes to that one request: it is not kept here, nor logged on either side. */
export const nativeAnswerAuth = (tabId: string, authId: string, answer: { username: string; password: string } | null) =>
  call<void>("browser_native_answer_auth", { tabId, authId, accept: answer !== null, username: answer?.username ?? null, password: answer?.password ?? null });
export const nativeDownload = (tabId: string, downloadId: string, allow: boolean) => call<void>("browser_native_download", { tabId, downloadId, allow });

/** One Chrome DevTools Protocol call on a tab (through CallDevToolsProtocolMethod: no debugging port). `session` for a
 * frame or worker attached with Target.setAutoAttach (flatten). For agent tools only, after their guard said yes. */
/** `ticket`: the call's spent ticket (`nativeTicket`); a call that reads or acts on the page is refused without it. */
export const nativeCdp = (tabId: string, method: string, params: object = {}, session?: string, ticket?: string) =>
  call<unknown>("browser_native_cdp", { tabId, method, params, session, ticket });

/** CDP events of a tab, from now on, on the event "browser-native-cdp": { tabId, method, params, session }. */
export const nativeCdpSubscribe = (tabId: string, methods: string[]) => call<void>("browser_native_cdp_subscribe", { tabId, methods });

export interface NativeCdpEvent {
  tabId: string;
  method: string;
  params: unknown;
  session?: string;
}

export const onNativeBrowser = (f: (e: NativeBrowserEvent) => void): Promise<UnlistenFn> => listen<NativeBrowserEvent>("browser-native", (e) => f(e.payload));
export const onNativeCdp = (f: (e: NativeCdpEvent) => void): Promise<UnlistenFn> => listen<NativeCdpEvent>("browser-native-cdp", (e) => f(e.payload));

/** The setting: built-in (default on Windows) or the engine's streamed browser. */
export const nativeBrowserSetting = () => call<boolean>("browser_native_setting");
export const setNativeBrowserSetting = (on: boolean) => call<void>("browser_native_set_setting", { on });
