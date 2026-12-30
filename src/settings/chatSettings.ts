import { createStore, useStore } from "zustand";
import { FIXED_SETTINGS, HIDDEN_LINKS_KEY, keepFields, keptFields, keptSettings, onKept, T3_SETTINGS_KEY } from "@/chat/client/pageSettings";
import { setHourFormat } from "@/i18n/format";

/*
 * The one value of each setting a chat has, for both views (one Settings, 2026-12-30): the app owns it, the Chat view's page
 * is told it (as it opens, and as it changes) and the canvas card reads it here. It is kept where the page's own settings
 * already were (`@/chat/client/pageSettings`), by the page's names, so a change the page makes itself (the wrap button of
 * its changes) is the same value. The engine's own (snooze, settling) are in `./engineSettings`.
 */

export type SendShortcut = "enter" | "mod-enter-multiline" | "mod-enter";
export type ToolCalls = "showAll" | "hideSuccessful" | "hideAll" | "zen";
export type TimeFormat = "locale" | "12-hour" | "24-hour";

/** How a reply is read aloud, in the page's shape: the app changes what it shows and carries the rest. */
export interface ReadAloud {
  provider: string;
  environmentId: string | null;
  model: string;
  voice: string;
  speed: number;
  language: string;
  skipCodeBlocks: boolean;
  backgroundPlayback: boolean;
}

export interface ChatSettings {
  sendShortcut: SendShortcut;
  showSkillsInSlashMenu: boolean;
  toolCallVisibility: ToolCalls;
  chatWidth: "comfortable" | "wide" | "full";
  screenReaderAnnouncements: "status" | "messages" | "everything";
  /** Changes of spacing alone left out of a diff. */
  diffIgnoreWhitespace: boolean;
  wordWrap: boolean;
  diffFilesCollapsed: boolean;
  diffColorScheme: "red-green" | "blue-orange";
  pullRequestLinksOpenInApp: boolean;
  boringSidebarEnabled: boolean;
  /** Grouped by project: a row's task under its name. */
  boringSidebarMultilineRows: boolean;
  sidebarProjectGroupingMode: "repository" | "repository_path" | "separate";
  sidebarProjectSortOrder: "updated_at" | "created_at" | "manual";
  sidebarWorkingShelfEnabled: boolean;
  confirmThreadUnpin: boolean;
  confirmThreadArchive: boolean;
  confirmThreadDelete: boolean;
  usageLimitsShowUsed: boolean;
  timestampFormat: TimeFormat;
  readAloud: ReadAloud;
}

/** What a person who chose nothing gets, in both views. */
export const CHAT_DEFAULTS: ChatSettings = {
  sendShortcut: "enter",
  showSkillsInSlashMenu: true,
  toolCallVisibility: "showAll",
  chatWidth: "comfortable",
  screenReaderAnnouncements: "status",
  // Nothing is hidden from a review unasked.
  diffIgnoreWhitespace: false,
  wordWrap: true,
  diffFilesCollapsed: true,
  diffColorScheme: "red-green",
  pullRequestLinksOpenInApp: true,
  boringSidebarEnabled: false,
  boringSidebarMultilineRows: false,
  sidebarProjectGroupingMode: "repository",
  sidebarProjectSortOrder: "updated_at",
  // A chat at work stays in its place in the list.
  sidebarWorkingShelfEnabled: false,
  confirmThreadUnpin: false,
  confirmThreadArchive: false,
  confirmThreadDelete: true,
  usageLimitsShowUsed: true,
  timestampFormat: "locale",
  readAloud: { provider: "off", environmentId: null, model: "", voice: "", speed: 1, language: "auto", skipCodeBlocks: true, backgroundPlayback: true },
};

/** Where the page's own default is another than ours: it is told ours. */
const PAGE_DEFAULTS = { diffIgnoreWhitespace: true, sidebarWorkingShelfEnabled: true, usageLimitsShowUsed: false } as const;

/** No longer anyone's to change: deleting always asks, and usage counts what is used. */
const FIXED = { confirmThreadDelete: FIXED_SETTINGS.confirmThreadDelete, usageLimitsShowUsed: FIXED_SETTINGS.usageLimitsShowUsed } as const;

/** The values each choice may take: anything else kept is as if nothing was. */
const ONE_OF: { readonly [K in keyof ChatSettings]?: readonly ChatSettings[K][] } = {
  sendShortcut: ["enter", "mod-enter-multiline", "mod-enter"],
  toolCallVisibility: ["showAll", "hideSuccessful", "hideAll", "zen"],
  chatWidth: ["comfortable", "wide", "full"],
  screenReaderAnnouncements: ["status", "messages", "everything"],
  diffColorScheme: ["red-green", "blue-orange"],
  sidebarProjectGroupingMode: ["repository", "repository_path", "separate"],
  sidebarProjectSortOrder: ["updated_at", "created_at", "manual"],
  timestampFormat: ["locale", "12-hour", "24-hour"],
};

function fits<K extends keyof ChatSettings>(name: K, value: unknown): value is ChatSettings[K] {
  const choices = ONE_OF[name] as readonly unknown[] | undefined;
  if (choices) return choices.includes(value);
  if (name === "readAloud") return !!value && typeof value === "object" && typeof (value as ReadAloud).provider === "string";
  return typeof value === typeof CHAT_DEFAULTS[name];
}

const ADOPTED = "dp.chatSettings";

/**
 * Once: the page saved every setting each time it saved one, its own defaults among them. Where its default is not ours, a
 * value equal to it was nobody's choice: it is taken out, and ours stands. Any other kept value was chosen and stays.
 */
function adopt() {
  if (typeof localStorage === "undefined" || localStorage.getItem(ADOPTED)) return;
  const kept = keptFields();
  keepFields({}, Object.entries(PAGE_DEFAULTS).flatMap(([name, value]) => (kept[name] === value ? [name] : [])));
  localStorage.setItem(ADOPTED, "1");
}

function read(): ChatSettings {
  const kept = keptFields();
  const chosen = (Object.keys(CHAT_DEFAULTS) as (keyof ChatSettings)[]).map((name) => [name, fits(name, kept[name]) ? kept[name] : CHAT_DEFAULTS[name]]);
  return { ...(Object.fromEntries(chosen) as unknown as ChatSettings), ...FIXED };
}

adopt();
export const chatSettingsStore = createStore<ChatSettings>()(read);
setHourFormat(chatSettingsStore.getState().timestampFormat);
chatSettingsStore.subscribe((s) => setHourFormat(s.timestampFormat));

/** Read again: what is kept changed. Nothing redraws unless a value did. */
export function rereadChatSettings() {
  const next = read();
  const now = chatSettingsStore.getState();
  if ((Object.keys(next) as (keyof ChatSettings)[]).some((name) => JSON.stringify(next[name]) !== JSON.stringify(now[name]))) chatSettingsStore.setState(next);
}
onKept(rereadChatSettings);

export const useChatSetting = <K extends keyof ChatSettings>(name: K): ChatSettings[K] => useStore(chatSettingsStore, (s) => s[name]);
export const chatSetting = <K extends keyof ChatSettings>(name: K): ChatSettings[K] => chatSettingsStore.getState()[name];

const told = new Set<(values: Partial<ChatSettings>) => void>();

/** Told each value the person changes in dummyPlane: the open page is sent it (`@/chat/client/bridge`). */
export function onChatSettingSet(listener: (values: Partial<ChatSettings>) => void): () => void {
  told.add(listener);
  return () => told.delete(listener);
}

export function setChatSetting<K extends keyof ChatSettings>(name: K, value: ChatSettings[K]) {
  keepFields({ [name]: value });
  for (const listener of told) listener({ [name]: value });
}

/** What the page is told of all of it: what is kept, ours where its own default is another, and what is fixed here. */
export function pageValues(): Record<string, unknown> {
  const now = chatSettingsStore.getState();
  const ours = Object.keys(PAGE_DEFAULTS).map((name) => [name, now[name as keyof ChatSettings]]);
  return { ...keptFields(), ...Object.fromEntries(ours), ...FIXED_SETTINGS };
}

/** The settings a page that opens starts with, in its address (`@/chat/client/layout`). */
export const pageStartSettings = (): Record<string, string> => ({
  ...keptSettings(),
  [T3_SETTINGS_KEY]: JSON.stringify(pageValues()),
  // The list's foot links, whose row is gone: none hidden, whatever was saved.
  [HIDDEN_LINKS_KEY]: "[]",
});
