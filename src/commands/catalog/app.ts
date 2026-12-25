import { showAbout } from "@/app/about";
import { openLogDir } from "@/app/logs";
import { checkForUpdate } from "@/app/updates";
import { chooseFleetAgent } from "@/fleet/fleetAgent";
import { addProject } from "@/home/addProject";
import { closeWindow, minimizeWindow, toggleMaximizeWindow, windowStore } from "@/shell/windowState";
import { showTroubleshooting } from "@/shell/troubleshoot";
import { askFresh } from "@/worktrees/fresh/freshStore";
import { enterSettings, openSettings, openSettingsAt, settingsOpen } from "@/settings/settingsStore";
import { projectsStore } from "@/store/projects";
import type { Command } from "../command";
import { command, sectionNamed } from "./define";
import { catalog } from "./messages";
import { inProject } from "./navigation";

const always = () => true;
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
  // offered in a project and on Home. On screen already, Ctrl+, hands it the keyboard.
  command("app.settings", {
    section: help,
    shortcut: "Ctrl+,",
    available: (ctx) => ctx.project || projectsStore.getState().view === "home",
    run: () => (settingsOpen() ? void enterSettings() : openSettings()),
  }),
  command("app.settings.menus", { section: help, available: inProject, run: () => void openSettings("menus") }),
  command("app.settings.modelLevels", { section: help, available: inProject, run: () => openSettingsAt("agents", "[data-model-levels]") }),
  // Opens the choice itself, in its dialog, not Settings: a command opened it, so it shows at once. In Help with the other
  // settings, not in Agents, where "fleet" would rank it between Fleet and Fleet: <type>, the commands that make one.
  command("app.settings.fleetAgent", { section: help, available: inProject, run: () => void chooseFleetAgent({ instant: true }) }),
  command("app.about", { section: help, available: always, run: () => showAbout() }),
  command("app.updates", { section: help, available: always, run: () => checkForUpdate({ manual: true }) }),
  command("app.logs", { section: help, available: always, run: () => openLogDir() }),
  command("app.troubleshoot", { section: help, available: always, run: () => showTroubleshooting({ instant: true }) }),
];
