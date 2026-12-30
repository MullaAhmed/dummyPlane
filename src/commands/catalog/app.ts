import { showAbout } from "@/app/about";
import { openLogDir } from "@/app/logs";
import { checkForUpdate } from "@/app/updates";
import { addProject } from "@/home/addProject";
import { closeWindow, minimizeWindow, toggleMaximizeWindow, windowStore } from "@/shell/windowState";
import { showTroubleshooting } from "@/shell/troubleshoot";
import { askFresh } from "@/worktrees/fresh/freshStore";
import { showShortcutsWindow } from "../shortcutsWindow";
import { openLibrary } from "@/libraryPage/libraryPageStore";
import { openUsage } from "@/usagePage/usagePageStore";
import { leaveSettings, openSettings, openSettingsAt, settingsShows } from "@/settings/settingsStore";
import { projectsStore } from "@/store/projects";
import type { Command, CommandContext } from "../command";
import { command, sectionNamed } from "./define";
import { messages } from "@/i18n";
import { commandsMessages } from "../messages";
import { catalog } from "./messages";
import { inProject } from "./navigation";

const always = () => true;
/**
 * Settings opens in a project (its tab) and on Home (its floating page). On screen, its own commands stay: under its tab
 * the canvas is not live, so the context says no project.
 */
const settingsAvailable = (ctx: CommandContext) => ctx.project || projectsStore.getState().view === "home" || settingsShows();
const projects = sectionNamed((s) => s.projects);
const windowSection = sectionNamed((s) => s.window);
const help = sectionNamed((s) => s.help);

/** Projects, Window and Help, the last sections of the palette. */
export const APP: readonly Command[] = [
  command("project.add", { section: projects, available: () => projectsStore.getState().view === "home", run: () => addProject() }),
  command("project.worktreeChat", { section: projects, available: inProject, run: () => askFresh() }),
  command("window.minimize", { section: windowSection, available: always, run: () => minimizeWindow() }),
  command("window.maximize", {
    label: () => (windowStore.getState().maximized ? catalog().restore : catalog().maximize),
    section: windowSection,
    available: always,
    run: () => toggleMaximizeWindow(),
  }),
  command("window.close", { section: windowSection, available: always, run: () => closeWindow() }),
  // Settings opens as the project's Settings tab (ProjectView draws it), or as its floating page on Home (App draws it):
  // offered in a project and on Home. On screen already, Ctrl+, goes back to what was there before. Never Escape: fields own it.
  command("app.settings", {
    label: () => (settingsShows() ? messages(commandsMessages).closeSettings : catalog().commands["app.settings"].label),
    section: help,
    shortcut: "Ctrl+,",
    available: settingsAvailable,
    run: () => (settingsShows() ? leaveSettings() : openSettings()),
  }),
  // One command for each section of Settings, so the search bar finds a page by its name or what it holds.
  ...(
    [
      ["app.settings.general", "general", settingsAvailable],
      ["app.settings.themes", "themes", settingsAvailable],
      ["app.settings.chat", "chat", settingsAvailable],
      ["app.settings.archive", "archive", settingsAvailable],
      ["app.settings.agents", "agents", settingsAvailable],
      ["app.settings.worktrees", "worktrees", inProject],
      ["app.settings.webAccess", "web-access", settingsAvailable],
    ] as const
  ).map(([id, section, available]) => command(id, { section: help, available, run: () => void openSettings(section) })),
  // The Library's lists, each found by its name or what it holds. Their ids are older than the page: menus may keep them.
  ...(
    [
      ["app.settings.agentPresets", "presets"],
      ["app.settings.fleets", "fleets"],
      ["app.settings.skills", "skills"],
      ["app.settings.plugins", "plugins"],
      ["app.settings.library", "shared"],
    ] as const
  ).map(([id, section]) => command(id, { section: help, available: inProject, run: () => openLibrary(section) })),
  command("app.usage", { section: help, available: inProject, run: () => openUsage() }),
  command("app.settings.modelRouter", { section: help, available: settingsAvailable, run: () => openSettingsAt("agents", '[data-setting="model-router"]') }),
  command("app.settings.menus", { section: help, available: inProject, run: () => void openSettings("menus") }),
  command("app.settings.modelLevels", { section: help, available: inProject, run: () => openSettingsAt("agents", "[data-model-levels]") }),
  // Leads to its row, under Advanced, which unfolds for it. In Help with the other
  // settings, not in Agents, where "fleet" would rank it between Fleet and Fleet: <type>, the commands that make one.
  command("app.settings.fleetAgent", { section: help, available: inProject, run: () => openSettingsAt("agents", "[data-fleet-agent]") }),
  command("app.shortcuts", { section: help, available: always, run: () => showShortcutsWindow({ instant: true }) }),
  command("app.about", { section: help, available: always, run: () => showAbout() }),
  command("app.updates", { section: help, available: always, run: () => checkForUpdate({ manual: true }) }),
  command("app.logs", { section: help, available: always, run: () => openLogDir() }),
  command("app.troubleshoot", { section: help, available: always, run: () => showTroubleshooting({ instant: true }) }),
];
