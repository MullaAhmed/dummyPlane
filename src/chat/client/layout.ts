/*
 * The widths the person gave the page's own columns (its sidebar, its right panel, the file tree of its changes and of its
 * files), kept by the app for the client. The client keeps them in its page's storage, and that page is a new origin
 * at every start (`http://dp-<random>.localhost:<random port>`, `src-tauri/src/chat_client`): without this, every
 * column went back to its default each time the app opened. So the page says each width it saves (`layout`), the app
 * keeps it with its own sizes (`@/lib/split`), and the next page is opened with them in its address, `#dp-layout=…`,
 * which the page writes into its storage before the page reads it (`t3/columns.ts`).
 */
import { readSettings } from "./pageSettings";

/** The storage keys of the page's columns, as the page writes them (the page and the app agree on this list alone). */
export const T3_WIDTH_KEYS = ["chat_thread_sidebar_width", "t3code:preview-panel-width", "t3code:diff-file-tree-width", "t3code.fileExplorerWidth"] as const;

/** The right panel keeps a width for each thread (`t3code:preview-panel-width:<environment>:<thread>`). */
const PANEL_OF_THREAD = /^t3code:preview-panel-width:[A-Za-z0-9:_.-]{1,200}$/;

/** How many threads' panel widths the app keeps: the latest set. */
export const PANEL_WIDTHS_KEPT = 30;

/** The widths that make sense for a column: anything else is not kept and not written. */
export const T3_WIDTH_MIN = 100;
export const T3_WIDTH_MAX = 4000;

/** The groups folded in the page's list, as the page keeps them (a list of its own keys): carried over a start as the widths are. */
export const T3_FOLDS_KEY = "t3code:sidebar:collapsed-groups";
/** Where the app keeps them, and how many: the latest folded. */
const FOLDS_STORAGE_KEY = "dp.t3.folds";
const FOLDS_KEPT = 100;

/** Whether the page's sidebar shows, as the page keeps it: hidden by the person, it stays so at the next start. */
export const T3_SIDEBAR_KEY = "chat_thread_sidebar_open";
const SIDEBAR_STORAGE_KEY = "dp.t3.sidebar";

/** "true" or "false" as the page writes it, or null for anything else. */
export function readSidebar(raw: unknown): boolean | null {
  return raw === true || raw === "true" ? true : raw === false || raw === "false" ? false : null;
}

/** Whether the app kept the page's sidebar hidden. */
export function keptSidebarHidden(): boolean {
  try {
    return readSidebar(localStorage.getItem(SIDEBAR_STORAGE_KEY)) === false;
  } catch {
    return false;
  }
}

export function keepSidebar(open: boolean) {
  try {
    localStorage.setItem(SIDEBAR_STORAGE_KEY, String(open));
  } catch {
    // No storage: it holds in the page until the app ends.
  }
}

/** The folds a page said, or a storage holds: a list of short names, or null for anything else. */
export function readFolds(raw: unknown): string[] | null {
  try {
    const parsed: unknown = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed) || !parsed.every((id) => typeof id === "string" && /^[A-Za-z0-9:_.-]{1,200}$/.test(id))) return null;
    return (parsed as string[]).slice(-FOLDS_KEPT);
  } catch {
    return null;
  }
}

/** The folds the app kept. */
export function keptFolds(): string[] {
  try {
    return readFolds(localStorage.getItem(FOLDS_STORAGE_KEY)) ?? [];
  } catch {
    return [];
  }
}

export function keepFolds(folds: string[]) {
  try {
    localStorage.setItem(FOLDS_STORAGE_KEY, JSON.stringify(folds));
  } catch {
    // No storage: they hold in the page until the app ends.
  }
}

/** The name of a column's width in the app's own sizes. */
export const splitKeyOf = (key: string) => `t3:${key}`;

export const isWidthKey = (key: unknown): key is string => typeof key === "string" && ((T3_WIDTH_KEYS as readonly string[]).includes(key) || PANEL_OF_THREAD.test(key));

/** The widths of the page's columns in the app's sizes (`t3:<key>`): the page's keys and their numbers, in the order they were set. */
export function widthsOf(sizes: Record<string, number>): Record<string, number> {
  return Object.fromEntries(Object.entries(sizes).flatMap(([name, width]) => (name.startsWith("t3:") && isWidthKey(name.slice(3)) ? [[name.slice(3), width]] : [])));
}

/** The names, in the app's sizes, of the oldest thread panel widths beyond the ones kept. */
export function panelWidthsToDrop(sizes: Record<string, number>): string[] {
  const panels = Object.keys(sizes).filter((name) => name.startsWith("t3:") && PANEL_OF_THREAD.test(name.slice(3)));
  return panels.slice(0, Math.max(0, panels.length - PANEL_WIDTHS_KEPT));
}

/** A width a page said or a storage holds (a number, or the page's text of one: "356"): whole pixels in range, or null. */
export function readWidth(raw: unknown): number | null {
  const n = typeof raw === "number" ? raw : typeof raw === "string" && /^\s*\d+(\.\d+)?\s*$/.test(raw) ? Number(raw) : Number.NaN;
  return Number.isFinite(n) && n >= T3_WIDTH_MIN && n <= T3_WIDTH_MAX ? Math.round(n) : null;
}

const PREFIX = "#dp-layout=";

/** Where the page's own settings stand in it (`./pageSettings.ts`): no key of the page's. */
const SETTINGS_FIELD = "dp:settings";

/** The address fragment that carries `widths`, `folds`, a hidden sidebar and the page's `settings` to a page that opens: empty when there is none to carry. */
export function layoutHash(widths: Record<string, unknown>, folds: string[] = [], sidebarHidden = false, settings: Record<string, string> = {}): string {
  const kept: Record<string, unknown> = Object.fromEntries(Object.entries(widths).flatMap(([key, raw]) => (isWidthKey(key) && readWidth(raw) !== null ? [[key, readWidth(raw)]] : [])));
  if (folds.length > 0) kept[T3_FOLDS_KEY] = folds;
  if (sidebarHidden) kept[T3_SIDEBAR_KEY] = false;
  if (Object.keys(settings).length > 0) kept[SETTINGS_FIELD] = settings;
  return Object.keys(kept).length === 0 ? "" : PREFIX + encodeURIComponent(JSON.stringify(kept));
}

/** The widths an address fragment carries, only those a column of the page's may have. */
export function layoutOf(hash: string): Record<string, number> {
  if (!hash.startsWith(PREFIX)) return {};
  try {
    const parsed: unknown = JSON.parse(decodeURIComponent(hash.slice(PREFIX.length)));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    return Object.fromEntries(Object.entries(parsed).flatMap(([key, raw]) => (isWidthKey(key) && readWidth(raw) !== null ? [[key, readWidth(raw) as number]] : [])));
  } catch {
    return {};
  }
}

/** The folds an address fragment carries. */
export function foldsOf(hash: string): string[] {
  if (!hash.startsWith(PREFIX)) return [];
  try {
    const parsed = JSON.parse(decodeURIComponent(hash.slice(PREFIX.length))) as Record<string, unknown> | null;
    return readFolds(parsed?.[T3_FOLDS_KEY]) ?? [];
  } catch {
    return [];
  }
}

/** Whether an address fragment asks for a hidden sidebar. */
export function sidebarHiddenOf(hash: string): boolean {
  if (!hash.startsWith(PREFIX)) return false;
  try {
    return (JSON.parse(decodeURIComponent(hash.slice(PREFIX.length))) as Record<string, unknown> | null)?.[T3_SIDEBAR_KEY] === false;
  } catch {
    return false;
  }
}

/** The page's settings an address fragment carries, by the page's key: only those the app may keep. */
export function settingsOf(hash: string): Record<string, string> {
  if (!hash.startsWith(PREFIX)) return {};
  try {
    return readSettings((JSON.parse(decodeURIComponent(hash.slice(PREFIX.length))) as Record<string, unknown> | null)?.[SETTINGS_FIELD]);
  } catch {
    return {};
  }
}

/** Whether an address fragment is one of ours. */
export const hasLayout = (hash: string) => hash.startsWith(PREFIX);
