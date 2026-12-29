// dummyPlane's own window. Each member looks its Tauri function up when called, never when this module loads.
import { getVersion } from "@tauri-apps/api/app";
import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open, save } from "@tauri-apps/plugin-dialog";
import { LogLevel } from "@tauri-apps/plugin-log";
import { openUrl, revealItemInDir } from "@tauri-apps/plugin-opener";
import { check } from "@tauri-apps/plugin-updater";
import type { Host, LogLine } from "./types";

const levels = (): Record<LogLine, LogLevel> => ({ info: LogLevel.Info, warn: LogLevel.Warn, error: LogLevel.Error });

export const tauriHost: Host = {
  invoke: (...args) => invoke(...args),
  listen: (...args) => listen(...args),
  createChannel: <T>() => new Channel<T>(),
  openUrl: (...args) => openUrl(...args),
  revealItemInDir: (...args) => revealItemInDir(...args),
  open: (...args) => open(...args),
  save: (...args) => save(...args),
  getCurrentWindow: () => getCurrentWindow(),
  check: (...args) => check(...args),
  getVersion: () => getVersion(),
  setZoom: (factor) => getCurrentWebview().setZoom(factor),
  // The plugin names the log's target after the caller's stack (`webview::write@http://localhost:1420/src/app/log.ts:12:54`): a short one reads better.
  log: (level, message) => invoke<void>("plugin:log|log", { level: levels()[level], message, location: "webview" }),
};
