import type { getVersion } from "@tauri-apps/api/app";
import type { InvokeArgs, InvokeOptions } from "@tauri-apps/api/core";
import type { EventCallback, UnlistenFn } from "@tauri-apps/api/event";
import type { Window as TauriWindow } from "@tauri-apps/api/window";
import type { open, save } from "@tauri-apps/plugin-dialog";
import type { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import type { check } from "@tauri-apps/plugin-updater";

export type { InvokeArgs, InvokeOptions, UnlistenFn };
export type { DownloadEvent, Update } from "@tauri-apps/plugin-updater";

/** A one-way stream from the host to the page: passed to a command as an argument, heard through `onmessage`. */
export interface Channel<T> {
  onmessage: (message: T) => void;
}

/** What the app asks of its window. */
export type HostWindow = Pick<
  TauriWindow,
  | "close"
  | "isFocused"
  | "isMaximized"
  | "minimize"
  | "onCloseRequested"
  | "onResized"
  | "requestUserAttention"
  | "setFocus"
  | "setTitle"
  | "toggleMaximize"
  | "unminimize"
>;

export type LogLine = "info" | "warn" | "error";

/** Everything the interface needs of what runs it. `tauri.ts` is dummyPlane's window, `plain.ts` a page with nothing behind it. */
export interface Host {
  invoke: <T>(command: string, args?: InvokeArgs, options?: InvokeOptions) => Promise<T>;
  listen: <T>(event: string, handler: EventCallback<T>) => Promise<UnlistenFn>;
  createChannel: <T>() => Channel<T>;
  openUrl: typeof openUrl;
  revealItemInDir: typeof revealItemInDir;
  open: typeof open;
  save: typeof save;
  getCurrentWindow: () => HostWindow;
  check: typeof check;
  getVersion: typeof getVersion;
  /** The window's own zoom: 1 as it is. */
  setZoom: (factor: number) => Promise<void>;
  /** A line in the host's log file. */
  log: (level: LogLine, message: string) => Promise<void>;
}
