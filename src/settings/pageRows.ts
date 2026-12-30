import type { SettingsSectionId } from "./sectionIds";

/*
 * Where dummyPlane's Settings holds what the Chat view's page has a setting for (one Settings, 2026-12-30): what leads to
 * the page's settings in the window opens here, on the row. `pageRows.test.ts` holds that every setting the page's search
 * knows and still shows has a place (`t3/setting-rows.json`), so an update of the page cannot bring back a second one
 * unseen.
 */

/** A section, and in it the row's `data-setting`; no row: dummyPlane has none for it, and the section says what stands for it. */
export type AppRow = readonly [SettingsSectionId, row?: string];

export const PAGE_ROWS: Readonly<Record<string, AppRow>> = {
  // General
  "project-grouping": ["chat", "sidebarProjectGroupingMode"],
  "project-order": ["chat", "sidebarProjectSortOrder"],
  "working-shelf": ["chat", "sidebarWorkingShelfEnabled"],
  "unpin-confirmation": ["chat", "confirmThreadUnpin"],
  "archive-confirmation": ["chat", "confirmThreadArchive"],
  "time-format": ["general", "timestampFormat"],
  // Deleting always asks; the app is English; usage counts what is used; the list's foot links are gone.
  "delete-confirmation": ["chat"],
  "language": ["general"],
  "usage-limits-show-used": ["general"],
  "navigation-entries": ["chat"],
  // Appearance
  "chat-width": ["chat", "chatWidth"],
  "sidebar-row-layout": ["chat", "sidebarRowLayout"],
  "word-wrap": ["chat", "wordWrap"],
  // The page takes the app's colours and fonts and follows its motion: the theme rules them, and Text size.
  "setting-appearance-contrast": ["themes"],
  "interface-font": ["themes", "textSize"],
  "prompt-font": ["themes", "textSize"],
  "code-font": ["themes", "textSize"],
  "separate-fonts": ["themes", "textSize"],
  "font-smoothing": ["themes"],
  "panel-animations": ["themes"],
  "html-preview-width": ["chat"],
  "thread-details-items": ["chat"],
  "effort-display": ["chat"],
  "math-rendering": ["chat"],
  "composer-context": ["chat"],
  // Chat
  "send-shortcut": ["chat", "sendShortcut"],
  "skills-in-slash-menu": ["chat", "showSkillsInSlashMenu"],
  "tool-call-visibility": ["chat", "toolCallVisibility"],
  "screen-reader-announcements": ["chat", "screenReaderAnnouncements"],
  "composer-rich-text": ["chat"],
  "side-thread-open-target": ["chat"],
  // Diffs and pull requests
  "diff-color-scheme": ["themes", "diffColorScheme"],
  "hide-whitespace-changes": ["chat", "diffIgnoreWhitespace"],
  "default-diff-file-state": ["chat", "diffFilesCollapsed"],
  "pull-request-links-open-in-app": ["chat", "pullRequestLinksOpenInApp"],
  "diff-layout": ["chat"],
  "proactive-panels": ["chat"],
  // Chats, Labs, Voice
  "snooze-options": ["chat", "snooze-choices"],
  "snooze-limited-threads": ["chat", "snoozeLimitedThreads"],
  "auto-settle-merged-threads": ["chat", "sidebarAutoSettleOnMerge"],
  "auto-settle-inactive-threads": ["chat", "sidebarAutoSettleAfterDays"],
  "days-before-auto-settle": ["chat", "sidebarAutoSettleAfterDays"],
  "keep-threads-with-pull-requests": ["chat", "sidebarAutoSettleKeepPullRequests"],
  "boring-sidebar": ["chat", "boringSidebarEnabled"],
  "boring-sidebar-multiline": ["chat", "boringSidebarMultilineRows"],
  "read-aloud": ["chat", "readAloud"],
  // Keybindings, Maintenance, About, Archive
  "keybindings": ["general", "keyboard-shortcuts"],
  "open-source-licenses": ["general", "package-licences"],
  "app-version": ["general", "app-version"],
  "diagnostics": ["general"],
  "privacy-policy": ["general"],
  "git-fetch-interval": ["general"],
  "archive": ["archive"],
};

/**
 * Each setting the page shows that has no row here, and why none is needed: the app fixes its values
 * (`FIXED_SETTINGS`), the person changes it elsewhere in the page, or it holds no value of theirs.
 */
export const WITHOUT_ROW: Readonly<Record<string, { fixed: readonly string[] } | { changedBy: string } | { noValue: string }>> = {
  "delete-confirmation": { fixed: ["confirmThreadDelete"] },
  "language": { fixed: ["language"] },
  "usage-limits-show-used": { fixed: ["usageLimitsShowUsed"] },
  "setting-appearance-contrast": { fixed: ["appearanceContrast"] },
  "interface-font": { fixed: ["fontFamilySans", "fontSizeInterface"] },
  "prompt-font": { fixed: ["fontFamilyComposer", "fontSizePrompt"] },
  "code-font": { fixed: ["fontFamilyCode", "fontSizeCode", "fontFamilyTerminal", "fontSizeTerminal"] },
  "panel-animations": { fixed: ["panelAnimationDurationMs"] },
  "html-preview-width": { fixed: ["htmlPreviewWidth"] },
  "effort-display": { fixed: ["effortDisplay"] },
  "math-rendering": { fixed: ["mathRenderingEnabled"] },
  "composer-context": { fixed: ["persistComposerContextStrip"] },
  "composer-rich-text": { fixed: ["composerRichTextEnabled"] },
  "side-thread-open-target": { fixed: ["sideThreadOpenTarget"] },
  "proactive-panels": { fixed: ["proactivePanelsEnabled"] },
  "thread-details-items": { changedBy: "a right click on the chat's details card" },
  "diff-layout": { changedBy: "the changes' own toolbar" },
  "navigation-entries": { noValue: "the list's foot links are sent as none hidden" },
  "separate-fonts": { noValue: "with the fonts fixed, one field or two shows the same" },
  "font-smoothing": { noValue: "not carried over a start (macOS alone shows it)" },
  "archive": { noValue: "a section of its own" },
  "privacy-policy": { noValue: "a link, which the build leaves out" },
  "diagnostics": { noValue: "a link to figures" },
  "git-fetch-interval": { noValue: "the engine's own, which the page may not write" },
};

/** A page of the page's settings, where nothing names a row: the section that holds what it did. */
const PAGE_SECTIONS: Readonly<Record<string, SettingsSectionId | "plugins">> = {
  general: "general",
  appearance: "themes",
  chat: "chat",
  diffs: "chat",
  keybindings: "general",
  voice: "chat",
  threads: "chat",
  labs: "chat",
  maintenance: "general",
  diagnostics: "general",
  about: "general",
  "open-source-licenses": "general",
  archived: "archive",
  providers: "agents",
  browser: "agents",
  tools: "plugins",
  worktrees: "worktrees",
  connections: "web-access",
  access: "web-access",
};

export type PagePlace = { plugins: true } | { section: SettingsSectionId; row?: string };

/** Where what the page asked for stands here: its settings page's name ("" for the settings as a whole) and the row's id. */
export function placeOfPageSetting(page: unknown, row: unknown): PagePlace {
  const found = typeof row === "string" && Object.hasOwn(PAGE_ROWS, row) ? PAGE_ROWS[row] : typeof row === "string" && row.startsWith("keybinding-") ? PAGE_ROWS.keybindings : undefined;
  if (found) return found[1] ? { section: found[0], row: found[1] } : { section: found[0] };
  const section = typeof page === "string" && Object.hasOwn(PAGE_SECTIONS, page) ? PAGE_SECTIONS[page]! : "general";
  return section === "plugins" ? { plugins: true } : { section };
}
