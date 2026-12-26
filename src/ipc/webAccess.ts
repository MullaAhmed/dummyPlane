import { listen } from "@/host";
import { BRIDGE_TOLD, type BridgeSay, type BridgeTold, type Right } from "@/host/wire";
import { call } from "./invoke";

/** How a browser reaches this PC: from itself, over the local network, or over the person's tailnet. */
export type Way = "pc" | "wifi" | "tailscale";

/** Why a way that is on is not open (`Problem` and `Trouble` in src-tauri/src/chat_client). */
export type ReachProblem = "noNetwork" | "otherNetwork" | "portsInUse" | "missing" | "stopped" | "signedOut" | "noHttps" | "noRight" | "failed";

/** The local network, or the tailnet: turned on or not, and its address while it is open. */
export interface Reach {
  on: boolean;
  url: string | null;
  problem: ReachProblem | null;
}

/** A link that pairs one browser, with its QR code: the path of the dark squares in a square of `size`. */
export interface PairingLink {
  url: string;
  seconds: number;
  qr: { size: number; path: string };
}

/** A browser paired with web access. Times in milliseconds since 1970. */
export interface PairedBrowser {
  id: string;
  name: string;
  way: Way;
  /** What it may use. One paired before the whole app was served has its chats alone. */
  rights: (Right | "unknown")[];
  paired: number;
  seen: number;
  connected: boolean;
}

/** Web access as it stands (src-tauri/src/chat_client/web_access.rs). */
export interface WebAccess {
  /** The address on this PC, while it is on. */
  url: string | null;
  wifi: Reach;
  tailscale: Reach;
  devices: PairedBrowser[];
}

export const webAccessState = () => call<WebAccess>("web_access_state");

/** Turns it on (the engine must run), or renews its session on an engine that started again. */
export const webAccessStart = () => call<WebAccess>("web_access_start");
export const webAccessStop = () => call<WebAccess>("web_access_stop");

/** Opens or closes a way from other devices. `pressed`: by the person now, not their choice put back at the start. */
export const webAccessReach = (way: Exclude<Way, "pc">, on: boolean, pressed: boolean) => call<WebAccess>("web_access_reach", { way, on, pressed });

/** A link that pairs the browser it is opened in, by `way`: once, within five minutes. */
export const webAccessLink = (way: Way) => call<PairingLink>("web_access_link", { way });
export const webAccessForget = (id: string) => call<WebAccess>("web_access_forget", { id });

/** Tells every page in the person's browsers, or `page` alone. */
export const webAccessSay = (message: object, page?: number) => call<void>("web_access_say", { message, page: page ?? null });

/** What a page said; page 0 is the server's own word (a browser was paired, a network changed). */
export const onWebAccessTold = (heard: (told: { page: number; message: unknown }) => void) => listen<{ page: number; message: unknown }>("web-access-told", ({ payload }) => heard(payload));

/** Says `body` to a page of the whole app in a browser, or to every one of them (`page` null). At most 16 MB. */
export const appBridgeSay = ({ page, body }: BridgeSay) => call<void>("app_bridge_say", { page, body });

/** What the pages of the whole app say, and when each arrives and leaves. */
export const onAppBridgeTold = (heard: (told: BridgeTold) => void) => listen<BridgeTold>(BRIDGE_TOLD, ({ payload }) => heard(payload));
