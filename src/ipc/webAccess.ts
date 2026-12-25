import { listen } from "@tauri-apps/api/event";
import { call } from "./invoke";

/** A browser paired with web access. Times in milliseconds since 1970. */
export interface PairedBrowser {
  id: string;
  name: string;
  paired: number;
  seen: number;
  connected: boolean;
}

/** Web access as it stands (src-tauri/src/chat_client/web_access.rs). */
export interface WebAccess {
  /** The address, while it is on. */
  url: string | null;
  devices: PairedBrowser[];
}

export const webAccessState = () => call<WebAccess>("web_access_state");

/** Turns it on (the engine must run), or renews its session on an engine that started again. */
export const webAccessStart = () => call<WebAccess>("web_access_start");
export const webAccessStop = () => call<WebAccess>("web_access_stop");

/** A link that pairs the browser it is opened in: once, within five minutes. */
export const webAccessLink = () => call<string>("web_access_link");
export const webAccessForget = (id: string) => call<WebAccess>("web_access_forget", { id });

/** Tells every page in the person's browsers, or `page` alone. */
export const webAccessSay = (message: object, page?: number) => call<void>("web_access_say", { message, page: page ?? null });

/** What a page said; page 0 is the server's own word (a browser was paired). */
export const onWebAccessTold = (heard: (told: { page: number; message: unknown }) => void) => listen<{ page: number; message: unknown }>("web-access-told", ({ payload }) => heard(payload));
