import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Excalidraw, getSceneVersion } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState, BinaryFileData, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import "@excalidraw/excalidraw/index.css";
import { fleetLinks } from "@/agents/wires";
import { useTheme } from "@/app/theme";
import { watchCanvasMoving } from "@/canvas/canvasMoving";
import { canvasStore, EMPTY_VIEW, useCanvas, viewFrom } from "@/canvas/canvasStore";
import { framesFromScene, hiddenNodeIds } from "@/canvas/groups";
import { isDummyPlaneLink, nodeKindOf, type NodeKind } from "@/canvas/nodeElement";
import { DotGrid } from "@/canvas/overlay/DotGrid";
import { GroupBackdrops } from "@/canvas/overlay/GroupBackdrops";
import { StepTimelines } from "@/canvas/overlay/StepTimelines";
import { WireActivity } from "@/canvas/overlay/WireActivity";
import { wirePaths } from "@/canvas/overlay/wirePaths";
import { EXCALIDRAW_UI_OPTIONS, withSceneDefaults } from "@/canvas/sceneDefaults";
import { createSceneDerivation } from "@/canvas/sceneDerive";
import { liveNodeIds, liveNodeRects } from "@/canvas/sceneSync";
import { pinCanvasScroll } from "@/canvas/scrollPin";
import { installTopmost, overOf } from "@/canvas/topmost";
import { noteHostsOf, stackedNoteIds } from "@/nodes/note/link";
import type { StoredFile } from "@/ipc/db";
import { nodesStore } from "@/store/nodes";
import { NodeCard } from "./cards/NodeCard";
import { CloseAgent } from "./cards/CloseAgent";
import { createCanvasEditing, editingStore, useEditing, type CanvasEditing } from "./editing";
import { EditBar } from "./EditBar";
import { makeEdit, noticeEdit } from "./edits";
import { followerMessages } from "./messages";
import type { CanvasCopy } from "./mirror";
import { FollowerLabels, FollowerStrips } from "./overlays";
import { useStand } from "./state";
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
 * One canvas as the window has it: Excalidraw over the copy the window tells, in its view mode until the person edits
 * (`./editing`): what they change then goes to the window, which alone writes. None of the window's own watchers run (`@/canvas/Canvas`): they
 * repair the layout and save, and a second one doing so would undo the first without end.
 */
export function FollowerCanvas({ canvasId, copy }: { canvasId: string; copy: CanvasCopy }) {
  const t = followerMessages.canvas;
  const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  const theme = useTheme();
  const first = useRef(copy);
  const on = useEditing();
  const editing = useRef<CanvasEditing | null>(null);
  const root = useRef<HTMLDivElement>(null);
  const [closing, setClosing] = useState<string | null>(null);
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
  // Where cards overlap, the one on top alone takes the pointer, as in the window.
  useEffect(() => (api ? installTopmost() : undefined), [api]);

  const derive = useMemo(
    () =>
      createSceneDerivation({
        selection: () => undefined,
        scene: (elements) => {
          const store = canvasStore.getState();
          const frames = framesFromScene(elements);
          store.setFrames(frames);
          // In the scene's own order: no card grows over the others here.
          store.setOver(overOf(elements, hiddenNodeIds(frames)));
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
      canvasStore.setState({ frames: [], nodeIds: [], nodeRects: {}, over: {}, links: {}, wires: [], noteHosts: {}, stackedNotes: [], activeNode: null });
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

  useEffect(() => {
    if (!api) return;
    const mine = (editing.current = createCanvasEditing(canvasId, api));
    return () => {
      mine.dispose();
      editing.current = null;
    };
  }, [api, canvasId]);
  useEffect(() => editing.current?.show(copy), [api, copy]);
  useEffect(() => {
    if (!api) return;
    editing.current?.turn(on);
    // Elbow arrows are the PC's: here one is drawn straight.
    api.updateScene({ appState: { currentItemArrowType: "sharp", selectedElementIds: {}, selectedGroupIds: {}, activeEmbeddable: null } });
    if (!on) api.setActiveTool({ type: "selection" });
  }, [api, on]);
  const tool = useCanvas((s) => s.view.tool);
  useEffect(() => editing.current?.guard(), [tool]);

  /** Delete: drawings are erased by Excalidraw; a node goes by its own way, and by no other. */
  const removeSelected = useCallback((): boolean => {
    const elements = api?.getSceneElements().filter((e) => api.getAppState().selectedElementIds[e.id]) ?? [];
    const words = followerMessages.edits;
    const of = (...kinds: (NodeKind | null)[]) => elements.filter((e) => nodeKindOf(e) !== null && kinds.includes(nodeKindOf(e)));
    const agents = of("terminal", "fleet");
    if (agents.length === 1) setClosing(agents[0].id);
    else if (agents.length > 1) noticeEdit(words.agentsOne);
    else if (elements.some((e) => e.type === "frame")) noticeEdit(words.groupKept);
    else if (elements.some((e) => nodeKindOf(e) !== null && nodeKindOf(e) !== "note")) noticeEdit(words.onPc);
    else {
      const notes = of("note");
      for (const { id } of notes) {
        const record = nodesStore.getState().nodes[id];
        if (record?.kind === "note") void makeEdit("noteGone", { nodeId: id, was: record.payload.text }).then((done) => done && noticeEdit(words.gone.note, done.id));
      }
      return notes.length > 0;
    }
    return true;
  }, [api]);

  // What the person does, before Excalidraw hears of it.
  useEffect(() => {
    if (!on) return;
    const touch = () => editing.current?.touch();
    const down = (event: KeyboardEvent) => {
      const inField = (event.target as Element).closest?.("input, textarea, select, [contenteditable]");
      if (!inField && root.current?.contains(event.target as Node) && (event.key === "Delete" || event.key === "Backspace") && removeSelected()) {
        event.preventDefault();
        event.stopPropagation();
        return;
      }
      editing.current?.keyDown(inField ? "" : event.key);
    };
    const up = (event: KeyboardEvent) => editing.current?.keyUp(event.key);
    const ways = ["pointerdown", "paste", "cut"] as const;
    for (const way of ways) window.addEventListener(way, touch, true);
    window.addEventListener("keydown", down, true);
    window.addEventListener("keyup", up, true);
    return () => {
      for (const way of ways) window.removeEventListener(way, touch, true);
      window.removeEventListener("keydown", down, true);
      window.removeEventListener("keyup", up, true);
    };
  }, [on, removeSelected]);
  useEffect(() => {
    if (api) api.addFiles(picturesOf(copy.pictures));
  }, [api, copy.pictures]);

  const onChange = useCallback(
    (elements: readonly ExcalidrawElement[], appState: AppState) => {
      canvasStore.getState().setView(viewFrom(appState));
      const active = appState.activeEmbeddable;
      canvasStore.getState().setActiveNode(active?.state === "active" ? active.element.id : null);
      // While the canvas is edited a press on a card selects it, and never puts the person inside: the next drag moves it.
      if (active?.state === "active" && editingStore.getState().on) queueMicrotask(() => canvasStore.getState().api?.updateScene({ appState: { activeEmbeddable: null } }));
      derive(elements, getSceneVersion(elements), appState.selectedElementIds);
      editing.current?.changed();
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
    <div ref={root} data-canvas-view data-follower-canvas={canvasId} className="absolute inset-0">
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
      <div className="absolute inset-0" data-live-controls="" data-follower="" data-editing={on || undefined}>
        <Excalidraw
          theme={theme}
          excalidrawAPI={setApi}
          initialData={initialData}
          onChange={onChange}
          viewModeEnabled={!on}
          UIOptions={EXCALIDRAW_UI_OPTIONS}
          validateEmbeddable={isDummyPlaneLink}
          renderEmbeddable={renderNode}
          onLinkOpen={keepNodeLinks}
        />
      </div>
      <WireActivity />
      <div className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center max-[1180px]:bottom-13">
        <EditBar
          canvasId={canvasId}
          onDelete={() => {
            if (removeSelected()) return;
            const container = root.current?.querySelector<HTMLElement>(".excalidraw");
            container?.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", code: "Delete", bubbles: true, cancelable: true }));
          }}
        />
      </div>
      {closing && <Closing nodeId={closing} onDone={() => setClosing(null)} />}
    </div>
  );
}

/** An agent's card deleted is the agent closed, with its question. */
function Closing({ nodeId, onDone }: { nodeId: string; onDone: () => void }) {
  const stand = useStand(nodeId);
  return stand && <CloseAgent nodeId={nodeId} stand={stand} onDone={onDone} />;
}
