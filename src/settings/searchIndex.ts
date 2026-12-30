import { AGENTS } from "@/agents/catalog";
import { fullAutoMessages } from "@/agents/fullAutoMessages";
import { geminiExtensionMessages } from "@/agents/geminiExtensionMessages";
import { browserMessages } from "@/chat/beside/browser/messages";
import { messages } from "@/i18n";
import { memoryMessages } from "@/memory/messages";
import { modelProxyMessages } from "@/modelProxy/messages";
import { shellMessages } from "@/shell/messages";
import { webAccessMessages } from "@/webAccess/messages";
import { folderMessages } from "@/worktrees/page/folderMessages";
import { worktreesMessages } from "@/worktrees/page/messages";
import { settingsMessages } from "./messages";
import type { SettingsSectionId } from "./sectionIds";

/*
 * What Settings' search finds: every row of every section, by its name and the line under it. A row drawn and not listed
 * here fails `searchIndex.test.ts`.
 */

export interface FoundSetting {
  section: SettingsSectionId;
  /** What the search goes to and marks, as a selector inside the section; null for the section itself. */
  at: string | null;
  /** For a row not always drawn: what is, and turns it on. */
  or?: string;
  /** Mark the group around `at`, which alone is too small to see (a swatch, a tile). */
  group?: true;
  /** A row the app's window alone draws. */
  inWindow?: true;
  name: string;
  hint?: string;
}

const row = (setting: string) => `[data-setting="${setting}"]`;

/** Every row, in the order of the page. */
export function settingsIndex(): FoundSetting[] {
  const s = messages(settingsMessages);
  const t = messages(shellMessages).settings;
  const levels = messages(shellMessages).modelLevels;
  const web = messages(webAccessMessages);
  const folder = messages(folderMessages);
  const trees = messages(worktreesMessages).fresh;
  const browser = messages(browserMessages);
  const fullAuto = messages(fullAutoMessages);
  const gemini = messages(geminiExtensionMessages);
  const proxy = messages(modelProxyMessages);
  const guidance = messages(memoryMessages).pointer;
  const chat = s.chat;

  const found = (section: SettingsSectionId, setting: string, name: string, hint?: string, more?: Partial<FoundSetting>): FoundSetting => ({ section, at: row(setting), name, hint, ...more });
  const general = (setting: string, name: string, hint?: string, more?: Partial<FoundSetting>) => found("general", setting, name, hint, more);
  const inChat = (setting: string, words: { label: string; hint?: string }, more?: Partial<FoundSetting>) => found("chat", setting, words.label, words.hint, more);
  const agents = (setting: string, name: string, hint?: string, more?: Partial<FoundSetting>) => found("agents", setting, name, hint, more);
  const readingRow = { or: row("readAloud") };
  const advanced = { or: row("default-agent") };

  return [
    general("keep-running", s.keepRunning.label, s.keepRunning.hint),
    general("sign-in", s.keepRunning.signIn, s.keepRunning.signInHint.off, { or: row("keep-running") }),
    general("native-notifications", t.nativeNotifications, s.hints.nativeNotifications),
    general("follow-waiting", t.followWaiting, s.hints.followWaiting),
    general("finish-alerts", t.finishAlerts, s.hints.finishAlerts),
    general("corner-widget", t.cornerWidget, s.hints.cornerWidget),
    general("auto-arrange", t.autoArrange, s.hints.autoArrange),
    general("arrange-layout", t.arrangeLayout, s.hints.arrangeLayout),
    general("timestampFormat", s.timeFormat.label, s.timeFormat.hint),
    general("app-version", s.search.version, s.search.versionHint),
    general("auto-updates", t.autoUpdates, s.hints.autoUpdates),
    general("keyboard-shortcuts", s.shortcuts.label),
    general("package-licences", s.packageLicences.label, s.packageLicences.hint, { inWindow: true }),
    general("help", t.openLogs, s.hints.help, { group: true }),
    general("help", t.troubleshoot.replace(/…$/, ""), s.hints.help, { group: true }),
    { section: "general", at: "[data-licences]", name: s.groups.licences, hint: s.hints.licences },

    { section: "themes", at: "[data-palette-choice]", group: true, name: t.theme, hint: s.hints.theme },
    found("themes", "diffColorScheme", s.diffColours.label, s.diffColours.hint),
    found("themes", "textSize", s.textSize.label, s.textSize.hint, { inWindow: true }),
    found("themes", "text-app", s.text.app, s.hints.textApp),
    found("themes", "text-terminal", s.text.terminal, s.hints.textTerminal),
    { section: "themes", at: "[data-ground-choice]", group: true, name: s.groups.background, hint: s.hints.background },
    found("themes", "ground-dim", s.ground.dim, s.hints.dim, { or: "[data-ground-choice]" }),
    found("themes", "ground-blur", s.ground.blur, s.hints.blur, { or: "[data-ground-choice]" }),
    found("themes", "glass-frost", s.ground.frost, s.hints.frost),
    found("themes", "glass-opacity", s.ground.opacity, s.hints.opacity),
    found("themes", "glass-terminal-opacity", s.ground.terminalOpacity, s.hints.terminalOpacity),

    inChat("sendShortcut", { label: chat.send.label, hint: chat.send.hints.enter }),
    inChat("showSkillsInSlashMenu", chat.skills),
    inChat("toolCallVisibility", chat.tools),
    inChat("chatWidth", chat.width),
    inChat("screenReaderAnnouncements", chat.reader),
    inChat("diffIgnoreWhitespace", chat.spaces),
    inChat("wordWrap", chat.wrap),
    inChat("diffFilesCollapsed", chat.files),
    inChat("pullRequestLinksOpenInApp", chat.pulls),
    inChat("boringSidebarEnabled", chat.grouped),
    inChat("boringSidebarMultilineRows", chat.twoLines, { or: row("boringSidebarEnabled") }),
    inChat("sidebarProjectGroupingMode", chat.combine),
    inChat("sidebarProjectSortOrder", chat.order),
    inChat("sidebarWorkingShelfEnabled", chat.working),
    inChat("sidebarRowLayout", chat.rows, { inWindow: true }),
    inChat("confirmThreadUnpin", chat.unpin),
    inChat("confirmThreadArchive", chat.archive),
    inChat("snooze-choices", chat.snooze),
    inChat("snoozeLimitedThreads", chat.snoozeLimited),
    inChat("sidebarAutoSettleOnMerge", chat.merged),
    inChat("sidebarAutoSettleAfterDays", chat.quiet),
    inChat("sidebarAutoSettleKeepPullRequests", chat.keepPulls, { or: row("sidebarAutoSettleAfterDays") }),
    inChat("readAloud", chat.voiceFrom),
    inChat("readAloudVoice", chat.voice, readingRow),
    inChat("readAloudSpeed", chat.speed, readingRow),
    inChat("readAloudSkipCode", chat.code, readingRow),
    inChat("readAloudPreview", chat.preview, readingRow),

    agents("full-auto", fullAuto.label, fullAuto.front),
    agents("model-router", t.modelRouter, s.hints.modelRouter),
    { section: "agents", at: "[data-model-levels]", name: levels.title, hint: levels.claudeNote },
    agents("routing-guidance", guidance.label, guidance.line),
    agents("model-proxy", proxy.toggle, proxy.hint, { or: row("model-router") }),
    agents("agent-browser", browser.access.row, undefined, { or: row("model-router") }),
    agents("native-browser", browser.native.setting, browser.native.settingHint, { or: row("model-router") }),
    agents("subagent-terminals", t.subagentTerminals, s.hints.subagentTerminals),
    agents("max-spawned", t.maxSpawned, s.hints.maxSpawned),
    agents("stop-finished", t.stopFinished, s.hints.stopFinished),
    agents("stop-idle", t.stopIdle, s.hints.stopIdle),
    agents("low-priority", t.lowPriority, s.hints.lowPriority),
    agents("copy-on-select", s.copyOnSelect, s.hints.copyOnSelect),
    agents("usage-read", s.usageRead, s.hints.usageRead),
    agents("default-agent", s.defaultAgent, s.hints.defaultAgent),
    agents("codex-guard", t.codexGuard, s.codexGuard.front, advanced),
    agents("gemini-extension", gemini.rowLabel(AGENTS.gemini.label), gemini.rowHint(AGENTS.gemini.label), advanced),

    found("worktrees", "agents-folder", folder.title, folder.hint),
    found("worktrees", "new-worktrees", trees.group, `${trees.base}. ${trees.baseHint}. ${trees.prefix}`),
    found("worktrees", "worktree-setup", trees.setup, undefined, { or: row("agents-folder") }),
    found("worktrees", "scratch-folders", folder.scratch.title, folder.scratch.hint, { or: row("agents-folder") }),

    found("web-access", "web-access", web.toggle, web.toggleHint),
    found("web-access", "web-access-wifi", web.ways.wifi, web.wifiHint, { or: row("web-access") }),
    found("web-access", "web-access-tailscale", web.ways.tailscale, web.tailscaleHint, { or: row("web-access") }),
    found("web-access", "paired-browsers", web.browsers, undefined, { or: row("web-access") }),
  ];
}

/** Those of `all` that have every word of `query`: by their names first, then by their names and hints. */
export function findSettings(all: readonly FoundSetting[], query: string): FoundSetting[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const has = (text: string) => words.every((word) => text.toLowerCase().includes(word));
  const byName = all.filter((one) => has(one.name));
  return [...byName, ...all.filter((one) => !byName.includes(one) && has(`${one.name} ${one.hint ?? ""}`))];
}
