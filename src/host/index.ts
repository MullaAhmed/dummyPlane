// The one door to what runs the interface: nothing outside this folder imports @tauri-apps (scripts/host-door.test.mjs).
import { tauriHost } from "./tauri";
import type { Host } from "./types";

export { UserAttentionType } from "@tauri-apps/api/window";
export type { Channel, DownloadEvent, Host, HostWindow, InvokeArgs, InvokeOptions, LogLine, UnlistenFn, Update } from "./types";

// dummyPlane's window unless `choose.ts` finds none. Tests mock Tauri's modules under it.
let host: Host = tauriHost;

export function setHost(next: Host) {
  host = next;
}

// Arguments are passed on as given, none added: what a call sends is what its caller wrote.
export const invoke: Host["invoke"] = (...args) => host.invoke(...args);
export const listen: Host["listen"] = (...args) => host.listen(...args);
export const createChannel: Host["createChannel"] = () => host.createChannel();
export const openUrl: Host["openUrl"] = (...args) => host.openUrl(...args);
export const revealItemInDir: Host["revealItemInDir"] = (...args) => host.revealItemInDir(...args);
export const open: Host["open"] = (...args) => host.open(...args);
export const save: Host["save"] = (...args) => host.save(...args);
export const getCurrentWindow: Host["getCurrentWindow"] = () => host.getCurrentWindow();
export const check: Host["check"] = (...args) => host.check(...args);
export const getVersion: Host["getVersion"] = () => host.getVersion();
export const setZoom: Host["setZoom"] = (factor) => host.setZoom(factor);
export const log: Host["log"] = (...args) => host.log(...args);
