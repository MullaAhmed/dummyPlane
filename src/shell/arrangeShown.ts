import { arrangeWorkspace } from "@/agents/arrangeCanvas";
import { autoArrangeStore } from "@/app/autoArrangeSetting";
import { workspacesStore } from "@/store/workspaces";

/*
 * What the Auto-arrange and Arrange layout settings do to the canvas on screen, wherever they are set (the gear
 * menu, the Settings page).
 */

/** Auto-arrange turned on: the canvas on screen is arranged at once, one step an undo takes back. */
export function arrangeShown() {
  const workspaceId = workspacesStore.getState().activeId;
  if (workspaceId) arrangeWorkspace(workspaceId, { undoable: true });
}

/** Another layout while Auto-arrange keeps the canvas tidy: the canvas on screen takes it at once, one undoable step. Off, nothing moves until the next Arrange. */
export function arrangeShownIfAuto() {
  if (autoArrangeStore.getState().enabled) arrangeShown();
}
