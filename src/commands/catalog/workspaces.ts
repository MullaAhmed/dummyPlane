import { closeTab, deleteCanvas, reopenLast } from "@/shell/workspaceActions";
import { canRemove, isCanvas, isLibrary, isOutput, workspacesStore } from "@/store/workspaces";
import { openCodeWorkspace } from "@/studio/navigate";
import type { Command, CommandContext } from "../command";
import { requestUi } from "../uiRequests";
import { command, sectionNamed } from "./define";
import { inProject } from "./navigation";

const section = sectionNamed((s) => s.workspaces);

const onScreen = () => {
  const { workspaces, activeId } = workspacesStore.getState();
  return workspaces.find((w) => w.id === activeId);
};

/** The canvas on screen, but the project's last one, like the tab's ×. */
const canvasThatMayGo = (ctx: CommandContext) => {
  const workspace = onScreen();
  return ctx.project && isCanvas(workspace) && canRemove(workspacesStore.getState().workspaces, workspace);
};
const withClosed = (ctx: CommandContext) => inProject(ctx) && workspacesStore.getState().closed.length > 0;

export const WORKSPACES: readonly Command[] = [
  command("workspace.new", {
    section,
    available: inProject,
    run: async () => {
      await workspacesStore.getState().create();
    },
  }),
  command("workspace.code", {
    section,
    available: inProject,
    run: openCodeWorkspace,
  }),
  command("workspace.rename", {
    section,
    // An output's tab reads its output's title, the Library's is its page's: not names to change here.
    available: (ctx) => inProject(ctx) && !isOutput(onScreen()) && !isLibrary(onScreen()),
    run: (ctx) => {
      if (ctx.workspaceId) requestUi({ kind: "renameWorkspace", id: ctx.workspaceId });
    },
  }),
  command("workspace.close", {
    section,
    available: canvasThatMayGo,
    run: async () => {
      const workspace = onScreen();
      if (workspace) await closeTab(workspace);
    },
  }),
  command("workspace.reopen", { section, shortcut: "Ctrl+Shift+T", available: withClosed, run: reopenLast }),
  command("workspace.closed", { section, available: withClosed, run: () => requestUi({ kind: "closedCanvases" }) }),
  command("workspace.delete", {
    section,
    available: canvasThatMayGo,
    run: async () => {
      const workspace = onScreen();
      if (workspace) await deleteCanvas(workspace);
    },
  }),
];
