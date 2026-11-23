import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import { canvasOnScreen } from "@/canvas/canvasOnScreen";
import { createNodeElement } from "@/canvas/nodeElement";
import type { Point } from "@/agents/terminals";
import { nodesStore } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";

/**
 * Puts a file node at `at`, else at the center of the view, for a path relative to the
 * project (issue #49). From the code workspace, it goes to the last canvas shown.
 */
export async function insertFileNode(path: string, at?: Point): Promise<void> {
  const api = await canvasOnScreen();
  const workspaceId = workspacesStore.getState().activeId;
  if (!api || !workspaceId) return;
  const { width, height, scrollX, scrollY, zoom } = api.getAppState();
  const center = at ?? { x: width / 2 / zoom.value - scrollX, y: height / 2 / zoom.value - scrollY };
  const element = createNodeElement("file", center);
  nodesStore
    .getState()
    .create(element.id, { workspaceId, kind: "file", payload: { path } })
    .then(() => {
      api.updateScene({
        elements: [...api.getSceneElementsIncludingDeleted(), element],
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
    })
    .catch((error: unknown) => console.warn("file node not inserted", error));
}
