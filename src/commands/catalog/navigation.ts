import { arrive, arrivingNode } from "@/canvas/arrive";
import { overview, releaseToCanvas } from "@/canvas/canvasFocus";
import { canvasStore } from "@/canvas/canvasStore";
import { framesFromScene, hiddenNodeIds } from "@/canvas/groups";
import { stepTerminal, terminalOrder } from "@/canvas/terminalOrder";
import { fitScene, zoomTo } from "@/canvas/viewActions";
import { agentsPanelStore, setAgentsPanel } from "@/agents/agentsPanelState";
import { canOpenGitWindow, openGitWindow } from "@/git/gitWindowStore";
import { currentWaitingAgents } from "@/agents/waitingAgents";
import { focusCommandBar } from "@/shell/commandBarFocus";
import { projectsStore } from "@/store/projects";
import { isCanvas, workspacesStore } from "@/store/workspaces";
import { openMemory } from "@/memory/memoryStore";
import { startHarnessReview } from "@/suggestions/analyst";
import { inCodeWorkspace, openGoToLine } from "@/studio/GoToLine";
import { inputOf, type Command, type CommandContext } from "../command";
import { goToNextWaiting } from "../goToRun";
import { command, sectionNamed } from "./define";
import { catalog } from "./messages";
import { openPalette } from "../paletteState";

export const inProject = (ctx: CommandContext) => ctx.project;
const withTerminals = (ctx: CommandContext) => ctx.project && ctx.terminalCount > 0;
/** The command bar stands on a canvas alone; the other tabs keep the key for their own. */
const onCanvasTab = () => {
  const { workspaces, activeId } = workspacesStore.getState();
  const tab = workspaces.find((w) => w.id === activeId);
  return tab === undefined || isCanvas(tab);
};
const withWaiting = (ctx: CommandContext) => ctx.project && currentWaitingAgents().length > 0;
const always = () => true;

/**
 * Ctrl+Tab and Ctrl+Shift+Tab: the next terminal in reading order, then the arrival. Among the terminals on the
 * screen: those a folded group keeps off it are for Go to, Ctrl+P and the Agents panel, which unfold it
 * (`arrive`), not for a key that is pressed over and over to go round.
 */
function step(direction: 1 | -1, ctx: CommandContext) {
  const api = canvasStore.getState().api;
  if (!api) return;
  const elements = api.getSceneElements();
  const hidden = hiddenNodeIds(framesFromScene(elements));
  const order = terminalOrder(elements).filter((id) => !hidden.has(id));
  const target = stepTerminal(order, arrivingNode() ?? ctx.terminalId, direction);
  if (target) arrive(target);
}

const nav = sectionNamed((s) => s.navigation);

export const NAVIGATION: readonly Command[] = [
  command("terminal.next", { section: nav, shortcut: "Ctrl+Tab", available: withTerminals, run: (ctx) => step(1, ctx) }),
  command("terminal.previous", { section: nav, shortcut: "Ctrl+Shift+Tab", available: withTerminals, run: (ctx) => step(-1, ctx) }),
  command("agent.nextWaiting", { section: nav, available: withWaiting, run: (ctx) => goToNextWaiting(ctx.terminalId) }),
  command("palette.goTo", { section: nav, shortcut: "Ctrl+P", available: always, run: (ctx) => openPalette("goTo", ctx) }),
  command("canvas.overview", { section: nav, shortcut: "Ctrl+Shift+A", available: inProject, run: (ctx) => overview(inputOf(ctx)) }),
  command("canvas.release", { section: nav, shortcut: "Shift+Escape", available: inProject, run: () => releaseToCanvas() }),
  command("canvas.fit", { section: nav, available: inProject, run: (ctx) => fitScene(inputOf(ctx)) }),
  command("canvas.zoom100", { section: nav, available: inProject, run: () => zoomTo(1) }),
  command("commandBar.focus", { section: nav, shortcut: "Ctrl+Shift+M", available: (ctx) => ctx.project && onCanvasTab(), run: () => void focusCommandBar() }),
  command("agentsPanel.toggle", {
    label: () => (agentsPanelStore.getState().open ? catalog().hideAgentsPanel : catalog().showAgentsPanel),
    section: nav,
    available: inProject,
    run: () => setAgentsPanel(!agentsPanelStore.getState().open),
  }),
  // The Memory tab, which holds the notes: its id is from when it held them alone.
  command("notes.open", { section: nav, available: inProject, run: () => openMemory() }),
  // The Suggestions inbox's button, from the keyboard: asks first, then opens the analyst agent.
  command("harness.improve", {
    section: nav,
    available: inProject,
    run: () => {
      const projectId = workspacesStore.getState().projectId;
      if (projectId) void startHarnessReview(projectId);
    },
  }),
  // The branch chip's window, from the keyboard: offered where the chip is, in a repository. On the Code page, its Changes.
  command("git.window", {
    section: nav,
    shortcut: "Ctrl+Shift+B",
    available: (ctx) => canOpenGitWindow(ctx.project),
    run: () => openGitWindow(),
  }),
  command("project.home", { section: nav, available: inProject, run: () => projectsStore.getState().goHome() }),
  command("project.close", { section: nav, available: inProject, run: () => projectsStore.getState().close() }),
  command("editor.goToLine", { section: nav, shortcut: "Ctrl+G", available: () => inCodeWorkspace(), run: () => openGoToLine() }),
  command("palette.functions", { section: nav, shortcut: "Ctrl+Shift+P", available: always, run: (ctx) => openPalette("functions", ctx) }),
];
