import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CaptureUpdateAction, Excalidraw, getSceneVersion } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState, BinaryFileData, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import "@excalidraw/excalidraw/index.css";
import { fleetLinks } from "@/agents/wires";
import { useTheme } from "@/app/theme";
import { watchCanvasMoving } from "@/canvas/canvasMoving";
import { canvasStore, EMPTY_VIEW, viewFrom } from "@/canvas/canvasStore";
import { framesFromScene } from "@/canvas/groups";
import { isDummyPlaneLink, nodeKindOf } from "@/canvas/nodeElement";
import { DotGrid } from "@/canvas/overlay/DotGrid";
import { GroupBackdrops } from "@/canvas/overlay/GroupBackdrops";
import { StepTimelines } from "@/canvas/overlay/StepTimelines";
import { WireActivity } from "@/canvas/overlay/WireActivity";
import { wirePaths } from "@/canvas/overlay/wirePaths";
import { EXCALIDRAW_UI_OPTIONS, withSceneDefaults } from "@/canvas/sceneDefaults";
import { createSceneDerivation } from "@/canvas/sceneDerive";
import { liveNodeIds, liveNodeRects } from "@/canvas/sceneSync";
import { pinCanvasScroll } from "@/canvas/scrollPin";
import { noteHostsOf, stackedNoteIds } from "@/nodes/note/link";
import type { StoredFile } from "@/ipc/db";
import { NodeCard } from "./cards/NodeCard";
import { followerMessages } from "./messages";
import type { CanvasCopy } from "./mirror";
import { FollowerLabels, FollowerStrips } from "./overlays";
import { EmptyState } from "@/components/EmptyState";

/** Where this browser last stood on each canvas: its own, never the window's. */
const viewKey = (canvasId: string) => `dp.app.view.${canvasId}`;
type Camera = Pick<AppState, "scrollX" | "scrollY" | "zoom">;

function readCamera(canvasId: string): Camera | null {
  try {
    const raw = JSON.parse(localStorage.getItem(viewKey(canvasId)) ?? "null") as { x?: unknown; y?: unknown; zoom?: unknown } | null;
    const { x, y, zoom } = raw ?? {};
    if (typeof x !== "number" || typeof y !== "number" || typeof zoom !== "number" || ![x, y, zoom].every(Number.isFinite) || zoom <= 0) return null;
    return { scrollX: x, scrollY: y, zoom: { value: zoom as AppState["zoom"]["value"] } };
  } catch {
    return null;
  }
}

const KEEP_CAMERA_MS = 400;
/** The air kept round a canvas shown whole, and the bar's room over it with the groups' labels. */
const AIR = 32;
const TOP = 96;

function boundsOf(elements: readonly ExcalidrawElement[]) {
  return {
    minX: Math.min(...elements.map((e) => e.x)),
    minY: Math.min(...elements.map((e) => e.y)),
    maxX: Math.max(...elements.map((e) => e.x + e.width)),
    maxY: Math.max(...elements.map((e) => e.y + e.height)),
  };
}

const picturesOf = (pictures: CanvasCopy["pictures"]): BinaryFileData[] =>
  Object.values(pictures).map((file: StoredFile) => ({ id: file.id, mimeType: file.mimeType, dataURL: file.dataUrl, created: 0 }) as unknown as BinaryFileData);

const renderNode = (element: ExcalidrawElement) => <NodeCard nodeId={element.id} kind={nodeKindOf(element)} />;
/** A node's address is no page. A drawn shape's link opens as Excalidraw opens it. */
const keepNodeLinks = (element: ExcalidrawElement, event: CustomEvent) => {
  if (nodeKindOf(element)) event.preventDefault();
};

/**
 * One canvas as the window has it, looked at: Excalidraw in its view mode, over the copy the window tells. It takes no change
 * back: what moves here is this browser's camera alone. None of the window's own watchers run (`@/canvas/Canvas`): they
 * repair the layout and save, and a second one doing so would undo the first without end.
 */
export function FollowerCanvas({ canvasId, copy }: { canvasId: string; copy: CanvasCopy }) {
  const t = followerMessages.canvas;
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const theme = useTheme();
  const first = useRef(copy);
  const camera = useMemo(() => readCamera(canvasId), [canvasId]);
  const initialData = useMemo(
    () => withSceneDefaults({ elements: first.current.elements, files: Object.fromEntries(picturesOf(first.current.pictures).map((file) => [file.id, file])), appState: camera ?? {} }),
    [camera],
  );
  const keep = useRef<ReturnType<typeof setTimeout>>(undefined);

  useEffect(() => {
    canvasStore.getState().setApi(api);
    return () => {
      if (canvasStore.getState().api === api) canvasStore.getState().setApi(null);
    };
  }, [api]);
  useEffect(() => (api ? pinCanvasScroll(api.refresh) : undefined), [api]);
  useEffect(() => watchCanvasMoving(), []);

  const derive = useMemo(
    () =>
      createSceneDerivation({
        selection: () => undefined,
        scene: (elements) => {
          const store = canvasStore.getState();
          store.setFrames(framesFromScene(elements));
          store.setNodeIds(liveNodeIds(elements));
          store.setNodeRects(liveNodeRects(elements));
          store.setLinks(fleetLinks(elements));
          store.setWires(wirePaths(elements));
          store.setNoteHosts(noteHostsOf(elements));
          store.setStackedNotes(stackedNoteIds(elements));
        },
      }),
    [],
  );
  useEffect(
    () => () => {
      clearTimeout(keep.current);
      canvasStore.setState({ frames: [], nodeIds: [], nodeRects: {}, links: {}, wires: [], noteHosts: {}, stackedNotes: [], activeNode: null });
      canvasStore.getState().setView({ ...canvasStore.getState().view, selectedIds: [], tool: EMPTY_VIEW.tool, mode: null, editingFrame: null });
      derive.reset();
    },
    [derive],
  );

  // The first visit shows all of it, under the bar. Drawn once by then, so that Excalidraw knows its size.
  useEffect(() => {
    if (!api || camera || first.current.elements.length === 0) return;
    const frame = requestAnimationFrame(() => {
      const { width, height } = api.getAppState();
      const { minX, minY, maxX, maxY } = boundsOf(first.current.elements);
      const zoom = Math.min(1, (width - 2 * AIR) / (maxX - minX), (height - TOP - AIR) / (maxY - minY));
      api.updateScene({ appState: { zoom: { value: Math.max(0.1, zoom) as AppState["zoom"]["value"] }, scrollX: width / zoom / 2 - (minX + maxX) / 2, scrollY: (height + TOP - AIR) / zoom / 2 - (minY + maxY) / 2 } });
    });
    return () => cancelAnimationFrame(frame);
  }, [api, camera]);

  // What the window changed. Never in Excalidraw's own undo history.
  useEffect(() => {
    if (api) api.updateScene({ elements: copy.elements, captureUpdate: CaptureUpdateAction.NEVER });
  }, [api, copy.elements]);
  useEffect(() => {
    if (api) api.addFiles(picturesOf(copy.pictures));
  }, [api, copy.pictures]);

  const onChange = useCallback(
    (elements: readonly ExcalidrawElement[], appState: AppState) => {
      canvasStore.getState().setView(viewFrom(appState));
      const active = appState.activeEmbeddable;
      canvasStore.getState().setActiveNode(active?.state === "active" ? active.element.id : null);
      derive(elements, getSceneVersion(elements), appState.selectedElementIds);
      clearTimeout(keep.current);
      const { scrollX, scrollY, zoom, width } = appState;
      // Not a place yet: Excalidraw tells its first state before it knows its size.
      if (width === 0) return;
      keep.current = setTimeout(() => {
        try {
          localStorage.setItem(viewKey(canvasId), JSON.stringify({ x: scrollX, y: scrollY, zoom: zoom.value }));
        } catch {
          // No storage: the next visit shows the whole canvas.
        }
      }, KEEP_CAMERA_MS);
    },
    [canvasId, derive],
  );

  return (
    <div data-canvas-view data-follower-canvas={canvasId} className="absolute inset-0">
      <DotGrid />
      <GroupBackdrops />
      <FollowerLabels />
      <FollowerStrips />
      <StepTimelines />
      {copy.elements.length === 0 && (
        <div className="pointer-events-none absolute inset-0 z-[3] flex">
          <EmptyState>{t.empty}</EmptyState>
        </div>
      )}
      <div className="absolute inset-0" data-live-controls="" data-follower="">
        <Excalidraw
          theme={theme}
          excalidrawAPI={setApi}
          initialData={initialData}
          onChange={onChange}
          viewModeEnabled
          UIOptions={EXCALIDRAW_UI_OPTIONS}
          validateEmbeddable={isDummyPlaneLink}
          renderEmbeddable={renderNode}
          onLinkOpen={keepNodeLinks}
        />
      </div>
      <WireActivity />
    </div>
  );
}
