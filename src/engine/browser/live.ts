/** The browser of one chat, kept from the engine: its tabs, what a screen may do to them, and the picture of one. */
import { engineStart } from "@/ipc/engine";
import { followStream } from "../follow";
import { engineLink } from "../link";
import { waitBefore, type EngineSupervisor } from "../supervisor";
import type { ViewportSetting } from "./devices";
import { createPreviewStreamClient, PREVIEW_STREAM_BASE_PATH, type DeviceHubAccess, type PreviewStreamClient, type PreviewStreamEvents, type PreviewStreamTarget } from "./stream";
import { activate, applyEvent, applyList, applyTab, closeFailed, closeStarted, noTabs, type BrowserEvent, type BrowserTab, type TabList, type ThreadTabs } from "./tabs";

export interface Browser {
  state(): ThreadTabs;
  /** A new tab, blank without an address. The address is one `resolveAddressBarInput` gave. */
  open(what?: { url?: string; viewport?: ViewportSetting; profileId?: string }): Promise<BrowserTab>;
  resize(tabId: string, viewport: ViewportSetting): Promise<void>;
  close(tabId: string): Promise<void>;
  select(tabId: string): void;
  stop(): void;
}

/** The tabs of a chat, read again at each connection and followed from then on. Going somewhere in a tab, back, forward
 * and reload are inputs of its picture. */
export function followBrowser(threadId: string, onState: (state: ThreadTabs) => void, supervisor: EngineSupervisor = engineLink): Browser {
  let state = noTabs;
  let stopped = false;
  const set = (next: ThreadTabs) => {
    if (next === state || stopped) return;
    state = next;
    onState(state);
  };
  const call = (tag: string, payload: object) => {
    const on = supervisor.connection;
    return on ? on.call(tag, { threadId, ...payload }) : Promise.reject(new Error("The engine is not connected"));
  };
  const read = async () => {
    const on = supervisor.connection;
    // An answer older than what the stream has said meanwhile changes nothing: asked again.
    for (let tries = 0; on && tries < 3 && !stopped; tries += 1) {
      const list = (await on.call("preview.list", { threadId })) as TabList;
      if (on !== supervisor.connection) return;
      const next = applyList(state, list);
      if (next !== state) return set(next);
    }
  };
  const taken = (tab: unknown) => {
    set(applyTab(state, tab as BrowserTab));
    return tab as BrowserTab;
  };

  supervisor.want();
  const stop = followStream(supervisor, {
    tag: "subscribePreviewEvents",
    payload: () => {
      // After the subscribe has gone out, so nothing falls between the two. A list that fails is read at the next one.
      queueMicrotask(() => void read().catch(() => {}));
      return {};
    },
    onValue: (value) => {
      const event = value as BrowserEvent;
      if (event.threadId === threadId) set(applyEvent(state, event));
    },
  });

  return {
    state: () => state,
    open: async (what = {}) => {
      const tab = taken(await call("preview.open", { ...what, runtime: "server" }));
      set(activate(state, tab.tabId));
      return tab;
    },
    resize: async (tabId, viewport) => {
      taken(await call("preview.resize", { tabId, viewport }));
    },
    close: async (tabId) => {
      set(closeStarted(state, tabId));
      try {
        await call("preview.close", { tabId });
      } catch (error) {
        set(closeFailed(state, tabId));
        throw error;
      }
    },
    select: (tabId) => set(activate(state, tabId)),
    stop: () => {
      stopped = true;
      stop();
    },
  };
}

export interface EngineDoor {
  /** Where the engine is now, and the token that opens it. */
  at?: () => Promise<{ url: string; token: string }>;
  fetch?: typeof fetch;
}

/** New tickets refused this many times running: the picture is given up. */
const TRIES = 5;

async function reach({ at = engineStart, fetch: doFetch = globalThis.fetch }: EngineDoor) {
  const { url, token } = await at();
  const base = url.replace(/\/+$/, "");
  const send = async (address: string, init: RequestInit = {}) => {
    // The stream's addresses carry its ticket, spent by then: the token alone opens them.
    const to = new URL(address);
    to.searchParams.delete("wsTicket");
    const response = await doFetch(to.href, { ...init, headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok) throw new Error((await response.text().catch(() => "")) || `The engine answered ${response.status}`);
    return response;
  };
  const access = (query: Record<string, string>): DeviceHubAccess => ({
    httpBase: `${base}${PREVIEW_STREAM_BASE_PATH}`,
    wsBase: `${base.replace(/^http/, "ws")}${PREVIEW_STREAM_BASE_PATH}`,
    query,
    credentials: false,
  });
  return { base, send, access };
}

export type PictureEvents = Omit<PreviewStreamEvents, "onUnauthorized"> & {
  /** No new ticket gets in: nothing more is tried. */
  onFailed?: (error: unknown) => void;
};

/** The picture of a tab and the hand on it. A ticket opens one socket: a lost one is taken up with a new ticket. */
export function openPicture(target: Omit<PreviewStreamTarget, "access">, events: PictureEvents, door: EngineDoor = {}): PreviewStreamClient {
  let client: PreviewStreamClient | null = null;
  let stopped = false;
  let paused = target.paused === true;
  let cap = { maxWidth: target.maxWidth, maxHeight: target.maxHeight };
  let refused = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The attempt of this moment: an earlier one that answers late opens nothing. */
  let current = 0;

  const again = (error: unknown) => {
    if (stopped) return;
    events.onConnectedChange(false);
    refused += 1;
    if (refused > TRIES) return events.onFailed?.(error);
    timer = setTimeout(start, waitBefore(refused));
  };
  const start = async () => {
    const mine = (current += 1);
    try {
      const { base, send, access } = await reach(door);
      const granted = (await (await send(`${base}/api/auth/websocket-ticket`, { method: "POST" })).json()) as { ticket: string };
      if (stopped || mine !== current) return;
      client = createPreviewStreamClient(
        { ...target, ...cap, paused, access: access({ wsTicket: granted.ticket }) },
        {
          ...events,
          onConnectedChange: (connected) => {
            if (connected) refused = 0;
            events.onConnectedChange(connected);
          },
          onUnauthorized: () => {
            client?.stop();
            client = null;
            again(new Error("The engine refused the picture's ticket"));
          },
        },
      );
    } catch (error) {
      if (mine === current) again(error);
    }
  };
  void start();

  return {
    send: (input) => client?.send(input) ?? false,
    setPaused: (next) => {
      paused = next;
      client?.setPaused(next);
    },
    setFrameCap: (maxWidth, maxHeight) => {
      cap = { maxWidth, maxHeight };
      // An engine that cannot change the size on an open socket gets a new one.
      if (client && !client.setFrameCap(maxWidth, maxHeight)) {
        client.stop();
        client = null;
        void start();
      }
      return true;
    },
    stop: () => {
      stopped = true;
      clearTimeout(timer);
      client?.stop();
      client = null;
    },
  };
}

/** Answers the file picker a page opened (`onFileChooser`) with the person's files. */
export async function uploadFiles(chooser: { uploadUrl: string }, files: readonly (Blob & { name?: string })[], door: EngineDoor = {}): Promise<void> {
  const { send } = await reach(door);
  const body = new FormData();
  for (const file of files) body.append("file", file, file.name ?? "file");
  await send(chooser.uploadUrl, { method: "POST", body });
}

/** A file a page offered for download (`onDownload`). */
export async function downloadFile(download: { url: string }, door: EngineDoor = {}): Promise<Blob> {
  const { send } = await reach(door);
  return (await send(download.url)).blob();
}
