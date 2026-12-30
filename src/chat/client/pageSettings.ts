/*
 * How the person set the Chat view's page up (the page's own settings: how it looks and behaves), kept by the app for the client.
 * The page keeps them in its storage, and it is a new origin at every start (`./layout.ts` says why its columns are kept
 * the same way): without this, every one went back to its default each time the app opened. A new address each time is
 * the safer of the two ways: whatever else a page left in its storage is gone with it.
 *
 * Named one by one, and nothing else is carried: no draft, no history, no consent (the microphone's), no sign-in, no
 * theme (the app's own is laid over the page), nothing the app sets itself (what Enter does while an agent works,
 * `followUpBehavior`, is one rule for the card and the page: one saved before is dropped).
 */

/** The page's settings of one browser (`ClientSettings`), those carried over. */
export const CARRIED_SETTINGS = [
  "appearanceContrast",
  "boringSidebarEnabled",
  "boringSidebarMultilineRows",
  "chatWidth",
  "composerRichTextEnabled",
  "confirmThreadArchive",
  "confirmThreadDelete",
  "confirmThreadUnpin",
  "diffColorScheme",
  "diffFilesCollapsed",
  "diffIgnoreWhitespace",
  "diffLayout",
  "effortDisplay",
  "fontFamilyCode",
  "fontFamilyComposer",
  "fontFamilySans",
  "fontFamilyTerminal",
  "fontSizeCode",
  "fontSizeInterface",
  "fontSizePrompt",
  "fontSizeTerminal",
  "htmlPreviewWidth",
  "language",
  "mathRenderingEnabled",
  "panelAnimationDurationMs",
  "persistComposerContextStrip",
  "proactivePanelsEnabled",
  "pullRequestLinksOpenInApp",
  "readAloud",
  "screenReaderAnnouncements",
  "sendShortcut",
  "showSkillsInSlashMenu",
  "sideThreadOpenTarget",
  "sidebarProjectGroupingMode",
  "sidebarProjectSortOrder",
  "sidebarRowLayout",
  "sidebarThreadSortOrder",
  "sidebarWorkingShelfEnabled",
  "speechCorrectionWord",
  "speechCustomWords",
  "speechLanguage",
  "speechRemoveFillerWords",
  "speechSilenceFiltering",
  "speechStreaming",
  "speechTranslateToEnglish",
  "threadDetailsItems",
  "threadDetailsOrder",
  "timestampFormat",
  "toolCallVisibility",
  "usageLimitsShowUsed",
  "voiceShortcutMode",
  "wordWrap",
] as const;

/** Where the page keeps them, all in one. */
export const T3_SETTINGS_KEY = "t3code:client-settings:v1";

/**
 * What nobody can change in dummyPlane's window, as its Settings has no row for it and the page's own are not shown there:
 * the page is told these whatever was saved, and what was saved stays as it was. Each is the page's default, but the two
 * last: deleting always asks, and usage counts what is used.
 */
export const FIXED_SETTINGS = {
  appearanceContrast: 100,
  panelAnimationDurationMs: 0,
  fontFamilySans: "",
  fontFamilyComposer: "",
  fontFamilyCode: "",
  fontFamilyTerminal: "",
  fontSizeInterface: 16,
  fontSizePrompt: 14,
  fontSizeCode: 13,
  fontSizeTerminal: 12,
  htmlPreviewWidth: "chat",
  effortDisplay: "label",
  mathRenderingEnabled: false,
  composerRichTextEnabled: true,
  sideThreadOpenTarget: "panel",
  proactivePanelsEnabled: false,
  persistComposerContextStrip: false,
  language: "en",
  sidebarThreadSortOrder: "updated_at",
  confirmThreadDelete: true,
  usageLimitsShowUsed: true,
} as const;

/** What the page keeps under a key of its own: open or shut, on or off. */
const SWITCH_KEYS = [
  "t3code:typography-advanced",
  "t3code:sidebar:settled-expanded",
  "t3code:sidebar:snoozed-expanded",
  "t3code:sidebar:working-expanded",
  "t3code.diffFileTreeOpen",
  "t3code.diffHideTestFiles",
  "t3code.fileExplorerOpen",
  "t3code.pullRequestFileTreeOpen",
  "t3code.renderBrowserFile",
  "t3code.renderMarkdown",
  "t3code.renderMermaid",
  "t3code.renderTable",
] as const;

/** And as a list or an object of its own: the links hidden at the sidebar's foot, what the Usage page shows. */
export const HIDDEN_LINKS_KEY = "t3code.hiddenNavigationEntries";
const USAGE_PAGE_KEY = "t3code:usage-page-preferences:v1";
const USAGE_FIELDS = ["metric", "windowDays", "hiddenProviders"];

/** The longest text kept under one key: a dictionary of the person's own words is the largest. */
const LONGEST = 20_000;

const fieldsOf = (value: unknown, names: readonly string[]): string | null => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const kept = Object.fromEntries(names.flatMap((name) => (Object.hasOwn(value, name) ? [[name, (value as Record<string, unknown>)[name]]] : [])));
  return Object.keys(kept).length === 0 ? null : JSON.stringify(kept);
};

/** What is carried of `raw`, the page's text under `key`: only what is named above, or null for nothing. */
export function readSetting(key: unknown, raw: unknown): string | null {
  if (typeof key !== "string" || typeof raw !== "string" || raw.length > 4 * LONGEST) return null;
  if ((SWITCH_KEYS as readonly string[]).includes(key)) return raw === "true" || raw === "false" ? raw : null;
  if (key !== T3_SETTINGS_KEY && key !== HIDDEN_LINKS_KEY && key !== USAGE_PAGE_KEY) return null;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return null;
  }
  const kept =
    key === T3_SETTINGS_KEY
      ? fieldsOf(value, CARRIED_SETTINGS)
      : key === USAGE_PAGE_KEY
        ? fieldsOf(value, USAGE_FIELDS)
        : Array.isArray(value) && value.length <= 20 && value.every((one) => typeof one === "string" && /^[A-Za-z-]{1,40}$/.test(one))
          ? JSON.stringify(value)
          : null;
  return kept !== null && kept.length <= LONGEST ? kept : null;
}

/** Those of `raw` that are carried, by the page's key: a page's, a storage's or an address's, read the same way. */
export function readSettings(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return Object.fromEntries(
    Object.entries(raw).flatMap(([key, value]) => {
      const kept = readSetting(key, value);
      return kept === null ? [] : [[key, kept]];
    }),
  );
}

/** Where the app keeps them. */
const STORAGE_KEY = "dp.t3.settings";

/** The settings the app kept. */
export function keptSettings(): Record<string, string> {
  try {
    return readSettings(JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}"));
  } catch {
    return {};
  }
}

const heard = new Set<() => void>();

/** Told each time what is kept changes: what reads the page's settings outside it (`@/settings/chatSettings`). */
export function onKept(listener: () => void): () => void {
  heard.add(listener);
  return () => heard.delete(listener);
}

function keep(all: Record<string, string>) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(all));
  } catch {
    // No storage: it holds in the page until the app ends.
    return;
  }
  for (const listener of heard) listener();
}

/** The page's object as said, its fixed values put back to what was kept: the page only says what it was told. */
function unfixed(said: string): string {
  const before = keptFields();
  const now = Object.entries(JSON.parse(said) as Record<string, unknown>).filter(([name]) => !(name in FIXED_SETTINGS));
  return JSON.stringify({ ...Object.fromEntries(now), ...Object.fromEntries(Object.keys(FIXED_SETTINGS).flatMap((name) => (name in before ? [[name, before[name]]] : []))) });
}

/** A setting the page said it saved. */
export function keepSetting(said: unknown) {
  const { key, value } = (said ?? {}) as { key?: unknown; value?: unknown };
  const kept = readSetting(key, value);
  if (kept !== null) keep({ ...keptSettings(), [key as string]: key === T3_SETTINGS_KEY ? unfixed(kept) : kept });
}

/** The fields of the page's one object of settings, as kept. */
export function keptFields(): Record<string, unknown> {
  try {
    const fields = JSON.parse(keptSettings()[T3_SETTINGS_KEY] ?? "{}") as unknown;
    return fields && typeof fields === "object" && !Array.isArray(fields) ? (fields as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** Fields of the page's object written by the app: `set` over what is kept, `drop` taken out of it. */
export function keepFields(set: Record<string, unknown>, drop: readonly string[] = []) {
  const fields = Object.fromEntries(Object.entries({ ...keptFields(), ...set }).filter(([name]) => !drop.includes(name)));
  const kept = readSetting(T3_SETTINGS_KEY, JSON.stringify(fields));
  const all = keptSettings();
  if (kept === null) delete all[T3_SETTINGS_KEY];
  else all[T3_SETTINGS_KEY] = kept;
  keep(all);
}
