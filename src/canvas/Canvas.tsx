import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type DragEvent, type ReactNode, type Ref } from "react";
import { CaptureUpdateAction, Excalidraw, getSceneVersion, newElementWith } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState, BinaryFiles, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import "@excalidraw/excalidraw/index.css";
import { logError, toastError } from "@/lib/errorToast";
import { usePalette, useTheme } from "@/app/theme";
import { InlineProblem } from "@/components/InlineProblem";
import { completeArrival } from "@/commands/pendingArrival";
import { createUnlinkWatch } from "@/agents/unlinkNotice";
import { assignMissingNames } from "@/agents/naming";
import { dismissResumeOffer, offerResumeAll } from "@/agents/ResumeAllToast";
import { withSpawnedChildren } from "@/agents/spawnFamily";
import { createGroupItemsWatch } from "@/agents/groupItemsWatch";
import { createDeciderHomeWatch } from "@/autonomy/decider";
import { createNestWatch } from "@/agents/nestWatch";
import { createSpawnDragWatch, reflowSpawnTreesOf } from "@/agents/spawnTree";
import { arrangeWorkspace } from "@/agents/arrangeCanvas";
import { createAutoArrangeWatch } from "@/agents/autoArrange";
import { isMinimized } from "@/nodes/terminal/minimize";
import { adoptCopies } from "@/agents/terminals";
import { scheduleWireUpkeep } from "@/agents/wireUpkeep";
import { fleetLinks } from "@/agents/wires";
import { onFlushAll } from "@/lib/flush";
import { NodeHost } from "@/nodes/NodeHost";
import { noteHostsOf, stackedNoteIds } from "@/nodes/note/link";
import { createNoteActivation, createNoteWatch, onNodesGone } from "@/nodes/note/notes";
import { onChatsGone, watchBrowsers } from "@/nodes/browser/watch";
import { releaseTeamPermission, setFleetClosed } from "@/mission/store";
import { disposeTerminal, focusTerminal } from "@/nodes/terminal/registry";
import { nodesStore } from "@/store/nodes";
import { closingNeedsAsk } from "@/agents/closeAsk";
import { uiStore } from "@/store/ui";
import { setActiveTerminal } from "./activeTerminal";
import { createActivationTracker } from "./activation";
import { currentWorkArea } from "@/shell/lane";
import { skipCanvasStop } from "./tabStops";
import { CanvasHeld, canvasStore, EMPTY_VIEW, fullSizeView, useCanvas, viewFrom } from "./canvasStore";
import { installCtrlSelect } from "./ctrlSelect";
import { installDeleteAsk } from "./deleteAsk";
import { installFarPress } from "./farPress";
import { installDoubleClickSelect } from "./doubleClickSelect";
import { arrivedInPlace } from "./arrive";
import { activatedByPress, installLiveControls } from "./liveControls";
import { drawnOrder, installGrownOnTop } from "./grownOnTop";
import { installMessageUnderPointer } from "./messageUnderPointer";
import { installPinchZoom } from "./pinchZoom";
import { installSelectInCard } from "./selectInCard";
import { scheduleEraserGuard } from "./eraserGuard";
import { framesFromScene, hiddenNodeIds } from "./groups";
import { installTopmost, overOf } from "./topmost";
import { drawnSelectionOf } from "./drawnSelection";
import { EmptyCanvas, isEmptyScene } from "./EmptyCanvas";
import { SelectionPanel } from "./SelectionPanel";
import { openLinkText } from "@/links/openLink";
import { isDummyPlaneLink, nodeKindOf } from "./nodeElement";
import { classifyAddedNodes } from "./nodeCopies";
import { createRemovalGuard, type RemovalVerdict } from "./removalGuard";
import { pinCanvasScroll } from "./scrollPin";
import { DotGrid } from "./overlay/DotGrid";
import { GroupBackdrops } from "./overlay/GroupBackdrops";
import { ElsewhereCards, ElsewhereWires } from "./overlay/ElsewhereCards";
import { FinishedStrips } from "./overlay/FinishedStrips";
import { GroupLabels } from "./overlay/GroupLabels";
import { StepTimelines } from "./overlay/StepTimelines";
import { WireActivity } from "./overlay/WireActivity";
import { wirePaths } from "./overlay/wirePaths";
import { cachedElements, keepScene, loadScene, onScenesChanged, rememberScene, saveImages, type LoadedScene } from "./sceneCache";
import { EXCALIDRAW_UI_OPTIONS, withSceneDefaults } from "./sceneDefaults";
import { sceneGone, sceneReady } from "./sceneReady";
import { createSceneDerivation } from "./sceneDerive";
import { createSceneSync, liveNodeIds, liveNodeRects } from "./sceneSync";
import { messages, useMessages } from "@/i18n";
import { canvasMessages } from "./messages";
import { watchCanvasMoving } from "./canvasMoving";

const reportSaveError = (error: unknown) => toastError(messages(canvasMessages).saveFailed, { error });
/** The images' own, in its own toast: they are tried again at every change, and one toast says so for as long as they fail. */
const reportImagesNotSaved = (error: unknown) => toastError(messages(canvasMessages).imagesNotSaved, { error, id: "scene-images-not-saved" });

/**
 * One Excalidraw instance per workspace; remounted (via `key`) when switching. A scene that
 * failed to load says why and offers to try again (a failed read is not kept: loadScene reads anew).
 *
 * `covered`: another tab stands over it (Code, Memory, Settings, an output's). It stays mounted, undrawn, so that coming
 * back rebuilds nothing; for all the rest of the app it is gone, as a canvas taken down is: its place in the canvas store
 * is empty, and what an agent changes in its scene goes to the stored scene. A scene changed so is no longer the one kept
 * here: the canvas is then let go, and made anew from the stored one at the return.
 */
export function Canvas({ workspaceId, covered = false }: { workspaceId: string; covered?: boolean }) {
  const [scene, setScene] = useState<LoadedScene | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const status = useRef<HTMLDivElement>(null);
  const t = useMessages(canvasMessages);

  const letGo = useCallback(() => setScene(null), []);
  const wanted = scene === null && !covered;
  useEffect(() => {
    if (!wanted) return;
    let alive = true;
    loadScene(workspaceId).then(
      (loaded) => alive && setScene(loaded),
      (failure: unknown) => {
        if (!alive) return;
        logError(messages(canvasMessages).loadFailed, failure);
        setError(String(failure));
      },
    );
    return () => {
      alive = false;
    };
  }, [workspaceId, attempt, wanted]);

  const retry = () => {
    // The button goes with the error: the keyboard on it stays on the status that says "Loading…", not on the page's body.
    if (status.current?.contains(document.activeElement)) status.current.focus({ preventScroll: true });
    setError(null);
    setAttempt((n) => n + 1);
  };

  if (error)
    return (
      <Centered ref={status}>
        {/* The status around it speaks: the problem adds no live region of its own. */}
        <InlineProblem place="row" role={null} title={t.loadFailed} next={t.loadNext} error={error} action={{ label: t.retryLoad, onClick: retry }} />
      </Centered>
    );
  if (!scene) return covered ? null : <Centered ref={status}>{t.loading}</Centered>;
  return <LoadedCanvas workspaceId={workspaceId} scene={scene} covered={covered} letGo={letGo} />;
}

/** The canvas's place while it has no scene: the words said to screen readers too, and a place for the keyboard to wait. */
function Centered({ ref, children }: { ref?: Ref<HTMLDivElement>; children: ReactNode }) {
  return (
    <div ref={ref} role="status" tabIndex={-1} className="absolute inset-0 grid place-items-center text-sm text-dp-text-2 outline-none">
      {children}
    </div>
  );
}

/** What a canvas taken down loses, and one kept under another tab lets go of too: a node being worked in, the selection, the modes. */
const AT_REST = {
  activeEmbeddable: null,
  selectedElementIds: {},
  selectedGroupIds: {},
  selectedLinearElement: null,
  editingGroupId: null,
  editingFrame: null,
  contextMenu: null,
  openMenu: null,
  openPopup: null,
  openDialog: null,
  viewModeEnabled: false,
  zenModeEnabled: false,
};

/** A menu, a panel or a dialog opened from the canvas stands outside it, in the page's body: it goes only with the canvas. */
const OPEN_FROM_CANVAS = '[aria-haspopup][aria-expanded="true"]';
const EXCALIDRAW_DIALOG = ".excalidraw-modal-container";

/** The nodes a closing question names; the others that left with them only wait for its answer. */
const isAgentOrFleet = (nodeId: string) => ["terminal", "fleet"].includes(nodesStore.getState().nodes[nodeId]?.kind ?? "");

const renderNode = (element: ExcalidrawElement) => <NodeHost element={element as Parameters<typeof NodeHost>[0]["element"]} />;

function LoadedCanvas({ workspaceId, scene, covered, letGo }: { workspaceId: string; scene: LoadedScene; covered: boolean; letGo: () => void }) {
  const [mounted, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
  // Null while covered: nothing that acts on the canvas on screen reaches this one.
  const api = covered ? null : mounted;
  const root = useRef<HTMLDivElement>(null);
  /** The elements last handed to the stored scene: while they are still the ones there, this canvas is what is stored. */
  const stored = useRef<readonly ExcalidrawElement[] | undefined>(scene.initialData.elements ?? undefined);
  const inStep = useCallback(() => cachedElements(workspaceId) === stored.current, [workspaceId]);
  const under = useRef(covered);
  const gate = useMemo(() => ({ held: covered }), []);
  const theme = useTheme();
  const palette = usePalette();
  const initialData = useMemo(() => withSceneDefaults(scene.initialData), [scene]);
  // A running agent never leaves unasked, nor one being started again; sceneSync tells which nodes left.
  const guardRemovals = useMemo(() => createRemovalGuard(closingNeedsAsk, scene.initialData.elements ?? [], isAgentOrFleet), [scene]);
  const removedNow = useRef<string[]>([]);
  // Whether the scene holds nothing: the invitation's. Read from the loaded scene first, so a workspace with terminals never flashes it before Excalidraw's first change.
  const [empty, setEmpty] = useState(() => isEmptyScene(scene.initialData.elements ?? []));

  // The shell (rails, zoom, panels) drives the Excalidraw instance on screen.
  useEffect(() => {
    canvasStore.getState().setApi(api);
    return () => {
      if (canvasStore.getState().api === api) canvasStore.getState().setApi(null);
    };
  }, [api]);

  // Switching palettes recolors the wires still in the old accent (the scene's onChange does not fire between two dark palettes).
  useEffect(() => {
    if (api) scheduleWireUpkeep(api, api.getSceneElementsIncludingDeleted());
  }, [api, palette]);

  // A box scrolled under the canvas would leave Excalidraw's hit tests off by that much (after a resize).
  useEffect(() => (api ? pinCanvasScroll(api.refresh) : undefined), [api]);

  // A chat card grown over its neighbours is over them for Excalidraw too.
  useEffect(() => (api ? installGrownOnTop() : undefined), [api]);
  // Deleting a selection that holds a running agent asks before anything goes.
  useEffect(() => (api ? installDeleteAsk() : undefined), [api]);
  // Where nodes overlap, the one on top alone takes the pointer. Before all that follow: they read what it leaves.
  useEffect(() => (api ? installTopmost() : undefined), [api]);
  // Ctrl+click on a node adds it to the selection, or takes it out. Before the double-click's, which two of them are not.
  useEffect(() => (api ? installCtrlSelect() : undefined), [api]);
  // While it moves, the glass lays no blur (canvasMoving.ts, index.css).
  useEffect(() => watchCanvasMoving(), []);
  useEffect(() => (api ? skipCanvasStop() : undefined), [api]);
  // A click or a double-click on a terminal or the Fleet selects it, whatever tool is active (a drag still draws or pans).
  useEffect(() => (api ? installDoubleClickSelect() : undefined), [api]);
  // A click anywhere on a card seen from afar goes to its agent. After the double-click's, whose selection it replaces.
  useEffect(() => (api ? installFarPress() : undefined), [api]);
  // A press on a control of a node that is not the active one activates it and stays the control's.
  useEffect(() => (api ? installLiveControls() : undefined), [api]);
  // A message of a chat card not active yet shows its time under the pointer, as on the active one.
  useEffect(() => (api ? installMessageUnderPointer() : undefined), [api]);
  // Ctrl+wheel and a pinch inside the active board or file zoom the canvas too (pinchZoom.ts).
  useEffect(() => (api ? installPinchZoom() : undefined), [api]);
  // The words of a chat card not active yet are selected by a drag on them, as on the active one (./selectInCard.ts).
  useEffect(() => (api ? installSelectInCard() : undefined), [api]);
  // With the selection tool, an inactive node's controls take the pointer (theme/excalidraw.css).
  const liveControls = useCanvas((s) => s.view.tool === "selection");
  // A node selected alone: Excalidraw's link bar has nothing of the user's to show there (theme/excalidraw.css hides it).
  const nodeAlone = useCanvas((s) => s.view.selectedIds.length === 1 && s.nodeIds.includes(s.view.selectedIds[0]));

  // A Ctrl+P target of this workspace waits for its scene to be on screen.
  useEffect(() => {
    if (!api) return;
    const frame = requestAnimationFrame(() => {
      completeArrival(workspaceId);
      sceneReady(workspaceId);
    });
    return () => {
      cancelAnimationFrame(frame);
      sceneGone(workspaceId);
    };
  }, [api, workspaceId]);

  // What the overlays and panels read of the scene, derived only when the scene (or the selection) changed: not per pan frame.
  const derive = useMemo(
    () =>
      createSceneDerivation({
        selection: (elements, selected) => canvasStore.getState().setDrawnSelection(drawnSelectionOf(elements, selected)),
        scene: (elements) => {
          setEmpty(isEmptyScene(elements));
          const store = canvasStore.getState();
          const frames = framesFromScene(elements);
          store.setFrames(frames);
          store.setOver(overOf(drawnOrder(elements), hiddenNodeIds(frames)));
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

  // The next workspace must not show this one's groups before its first change.
  useEffect(() => {
    if (covered) return;
    return () => {
      canvasStore.getState().setFrames([]);
      canvasStore.getState().setNodeIds([]);
      canvasStore.getState().setNodeRects({});
      canvasStore.getState().setOver({});
      canvasStore.getState().setLinks({});
      canvasStore.getState().setWires([]);
      canvasStore.getState().setDrawnSelection([]);
      canvasStore.getState().setNoteHosts({});
      canvasStore.getState().setStackedNotes([]);
      canvasStore.getState().setActiveNode(null);
      // What belongs to this canvas alone: its selection, its tool, its mode and the frame it was renaming. The place
      // and the size stay, as what is placed or drawn next reads them with no guard against a zero size.
      const { view } = canvasStore.getState();
      canvasStore.getState().setView({ ...view, selectedIds: [], tool: EMPTY_VIEW.tool, mode: null, editingFrame: null });
      // Emptied: the next change derives them again, even a pan's.
      derive.reset();
    };
  }, [derive, covered]);

  const sync = useMemo(
    () =>
      createSceneSync(
        { elements: scene.initialData.elements ?? [], savedFileIds: scene.savedFileIds },
        {
          saveScene: (elementsJson, appStateJson, nodeIds) => keepScene(workspaceId, elementsJson, appStateJson, nodeIds),
          saveFiles: (files) => saveImages(workspaceId, files),
          imagesNotSaved: reportImagesNotSaved,
          onSceneChanged: (elements, appState, files, savedFileIds) => {
            stored.current = elements;
            rememberScene(workspaceId, elements, appState, files, savedFileIds);
          },
          // An undo can bring back a node whose row the last scene save purged.
          onNodesAdded: (ids) => {
            const elements = canvasStore.getState().api?.getSceneElementsIncludingDeleted() ?? [];
            const added = classifyAddedNodes(ids, elements, (id) => id in nodesStore.getState().nodes);
            // An undo can bring back a node whose row the last scene save purged.
            added.restored.forEach((id) => void nodesStore.getState().persist(id).catch(reportSaveError));
            // A closed fleet brought back takes its mission up again.
            added.restored.forEach((id) => setFleetClosed(id, false));
            // A spawned agent brought back takes its place in its tree again.
            reflowSpawnTreesOf(workspaceId, added.restored);
            if (added.copies.length) void adoptCopies(workspaceId, added.copies).catch(reportSaveError);
          },
          onNodesRemoved: (ids) => {
            removedNow.current = ids;
          },
          onElements: createUnlinkWatch(scene.initialData.elements ?? []),
        },
      ),
    [workspaceId, scene],
  );

  useEffect(() => {
    const unregister = onFlushAll(() => sync.flush());
    return () => {
      unregister();
      void sync.flush()?.catch(reportSaveError);
    };
    // Covered, it saves at once too, before anything writes the stored scene.
  }, [sync, covered]);

  // Terminals saved before plan A have no name yet.
  useEffect(() => {
    void assignMissingNames(workspaceId, liveNodeIds(scene.initialData.elements ?? [])).catch(reportSaveError);
  }, [workspaceId, scene]);

  // After the scene is shown, restored terminals have their status.
  useEffect(() => {
    if (covered) return;
    const timer = setTimeout(() => offerResumeAll(workspaceId), 800);
    return () => {
      clearTimeout(timer);
      dismissResumeOffer(workspaceId);
    };
  }, [workspaceId, covered]);

  const trackActivation = useMemo(() => createActivationTracker(), []);
  const watchSpawnDrags = useMemo(() => createSpawnDragWatch(workspaceId), [workspaceId]);
  // Quick notes stay beside their terminal or Fleet as it moves, and take the keyboard when clicked (src/nodes/note).
  const watchNotes = useMemo(() => createNoteWatch(), []);
  // A group of groups fits them, follows its drag with them, and goes when one is left (src/agents/nests.ts).
  const watchNests = useMemo(() => createNestWatch(), []);
  // An output or a board the user takes out of its agent's group stays out; an agent dropped into a group brings in its own (src/agents/groupItemsWatch.ts).
  const watchGroupItems = useMemo(() => createGroupItemsWatch(), []);
  // The Decider follows its agents' group, unless the user put it in or out of one by hand (src/autonomy/decider.ts).
  const watchDeciderHome = useMemo(() => createDeciderHomeWatch(workspaceId), [workspaceId]);
  const activateNote = useMemo(() => createNoteActivation(), []);
  // Auto-arrange: a node opened or closed, a terminal minimized or expanded, and the canvas tidies itself.
  const watchLayout = useMemo(() => createAutoArrangeWatch({ isMinimized, arrange: () => arrangeWorkspace(workspaceId, { undoable: false }) }), [workspaceId]);
  useEffect(() => () => watchLayout.dispose(), [watchLayout, covered]);

  const onChange = useCallback(
    (elements: readonly ExcalidrawElement[], appState: AppState, files: BinaryFiles) => {
      const version = getSceneVersion(elements);
      // Under another tab, only what was still on its way is kept (a picture loaded, a text just left); the rest waits for the return.
      if (under.current) {
        if (!inStep()) return;
        sync.onChange(elements, appState, files, version);
        // At once: a save still waiting would land on what an agent writes to the stored scene meanwhile.
        void sync.flush()?.catch(reportSaveError);
        return;
      }
      sync.onChange(elements, appState, files, version);
      const verdict = guardRemovals(elements, removedNow.current);
      removedNow.current = [];
      settleRemovals(verdict);
      // A note with text the user deleted is offered back; a closed terminal's or Fleet's notes all go with it, and come back with it (an undo).
      onNodesGone(workspaceId, verdict.dispose);
      // A closed chat's browser goes with it, and comes back with it.
      onChatsGone(verdict.dispose);
      // A closed spawned agent's tree closes up (flowchart layout).
      reflowSpawnTreesOf(workspaceId, verdict.dispose);
      watchSpawnDrags(elements, appState, version);
      watchLayout(elements, appState, version);
      watchNotes(elements, appState, version);
      watchBrowsers(elements);
      watchNests(elements, appState, version);
      watchGroupItems(elements, appState, version);
      watchDeciderHome(elements, appState, version);
      activateNote(appState.activeEmbeddable);
      canvasStore.getState().setView(viewFrom(appState));
      const active = appState.activeEmbeddable;
      canvasStore.getState().setActiveNode(active?.state === "active" ? active.element.id : null);
      derive(elements, version, appState.selectedElementIds);
      if (mounted) scheduleWireUpkeep(mounted, elements);
      // The eraser never erases a node: with it active, the nodes are locked, which it skips.
      if (mounted) scheduleEraserGuard(mounted, elements, appState.activeTool.type === "eraser", version);
      const activated = trackActivation(appState.activeEmbeddable);
      if (activated) setActiveTerminal(activated);
      // Deferred: changing the view from inside onChange would re-enter it. Not for a press on one of the node's
      // controls (liveControls.ts): the view stays, or the click would land beside the control, and the keyboard stays on it.
      // Nor for an arrival that leaves the view (a launch): the person keeps their zoom, and the view stays where it was.
      const keepView = activated !== null && (activatedByPress(activated) || arrivedInPlace(activated));
      if (activated && mounted && !keepView) requestAnimationFrame(() => showAtFullSize(mounted, activated));
    },
    [sync, guardRemovals, trackActivation, watchSpawnDrags, watchLayout, watchNotes, watchNests, watchGroupItems, watchDeciderHome, activateNote, derive, workspaceId, mounted, inStep],
  );

  // On a tab's way out and back, before anything is painted. The canvas on screen first, then this.
  const changed = useRef(onChange);
  useLayoutEffect(() => {
    changed.current = onChange;
  });
  useLayoutEffect(() => {
    if (covered === under.current) return;
    // Left before it was there: nothing of it to keep.
    if (!mounted) return covered ? letGo() : undefined;
    if (covered) {
      under.current = true;
      gate.held = true;
      if (!inStep() || root.current?.querySelector(OPEN_FROM_CANVAS) || document.querySelector(EXCALIDRAW_DIALOG)) return letGo();
      mounted.updateScene({ appState: AT_REST });
      if (mounted.getAppState().activeTool.type !== "selection") mounted.setActiveTool({ type: "selection" });
      return;
    }
    under.current = false;
    // The window may have changed size meanwhile.
    mounted.refresh();
    canvasStore.getState().setApi(mounted);
    changed.current(mounted.getSceneElementsIncludingDeleted(), mounted.getAppState(), mounted.getFiles());
    gate.held = false;
    // Heard once by all, with the canvas whole again.
    canvasStore.setState({});
  }, [covered, mounted, gate, inStep, letGo]);

  // Covered and its scene changed by an agent, or by an Undo: what is kept here is no longer that scene.
  useLayoutEffect(() => (covered ? onScenesChanged(() => !inStep() && letGo()) : undefined), [covered, inStep, letGo]);

  return (
    <CanvasHeld value={gate}>
      {/* `data-canvas-view`: what gives the canvas the keyboard closes the floating Settings page over it (src/settings/SettingsPage.tsx). */}
      <div ref={root} data-canvas-view className="absolute inset-0">
        <DotGrid />
        <GroupBackdrops />
        <GroupLabels />
        <FinishedStrips />
        <StepTimelines />
        <ElsewhereCards />
        <EmptyCanvas show={empty} />
        <div className="absolute inset-0" data-live-controls={liveControls ? "" : undefined} data-node-alone={nodeAlone ? "" : undefined} onDropCapture={openDroppedLink}>
          <Excalidraw
            theme={theme}
            excalidrawAPI={setApi}
            initialData={initialData}
            onChange={onChange}
            UIOptions={EXCALIDRAW_UI_OPTIONS}
            validateEmbeddable={isDummyPlaneLink}
            renderEmbeddable={renderNode}
            onLinkOpen={keepNodeLinks}
            onPaste={openPastedLink}
          />
        </div>
        <ElsewhereWires />
        <WireActivity />
        <SelectionPanel />
      </div>
    </CanvasHeld>
  );
}

/**
 * A node's link is its address on the canvas (`dummyplane://…`), not a page: Excalidraw draws no link icon at
 * its corner (scripts/excalidraw-link-icon.mjs), and where it still opens one (reading mode, where the whole
 * node counts as its link) it opens nothing. A drawn shape's link opens as Excalidraw opens it.
 */
function keepNodeLinks(element: ExcalidrawElement, event: CustomEvent) {
  if (nodeKindOf(element)) event.preventDefault();
  // A shape that links to an upstream thread opens it here, not in the browser.
  else if (element.link && openLinkText(element.link, "person")) event.preventDefault();
}

/** An upstream thread link pasted on the canvas opens its thread instead of becoming a text shape (`@/links/openLink`). */
function openPastedLink(data: { text?: string }): boolean {
  const text = data.text?.trim();
  return !(text && openLinkText(text, "person"));
}

/** The same for one dropped there: from a browser, a chat, a terminal. */
function openDroppedLink(event: DragEvent) {
  const text = (event.dataTransfer.getData("text/uri-list").split(/\r?\n/).find((line) => line && !line.startsWith("#")) ?? event.dataTransfer.getData("text/plain")).trim();
  if (!text || !openLinkText(text, "person")) return;
  event.preventDefault();
  event.stopPropagation();
}

/**
 * An activated terminal is shown at 100 %, where xterm text is sharp
 * and mouse selection lines up; the view is only moved when it was zoomed.
 */
function showAtFullSize(api: ExcalidrawImperativeAPI, nodeId: string) {
  focusTerminal(nodeId);
  if (api.getAppState().zoom.value === 1) return;
  const element = api.getSceneElements().find((e) => e.id === nodeId);
  if (!element) return;
  api.updateScene({ appState: fullSizeView(element, api.getAppState(), currentWorkArea()) });
}

/**
 * Frees the terminals that may go; puts back the running agents that left
 * unasked, and what left with them, as they were and outside the undo history, then asks.
 */
function settleRemovals({ dispose, restore, ask }: RemovalVerdict) {
  for (const id of dispose) {
    if (nodesStore.getState().nodes[id]?.kind === "fleet") {
      setFleetClosed(id, true);
      releaseTeamPermission(id);
    }
    disposeTerminal(id);
  }
  if (restore.length === 0) return;
  // Deferred: changing the scene from inside onChange would re-enter it.
  requestAnimationFrame(() => {
    const api = canvasStore.getState().api;
    if (!api) return;
    const current = api.getSceneElementsIncludingDeleted();
    const now = new Map(current.map((e) => [e.id, e]));
    // The earlier state, its version above the one it replaces.
    const back = new Map(restore.map((e) => [e.id, { ...newElementWith(e, {}, true), version: Math.max(e.version, now.get(e.id)?.version ?? 0) + 1 }]));
    api.updateScene({
      elements: [...current.map((e) => back.get(e.id) ?? e), ...restore.filter((e) => !now.has(e.id)).map((e) => back.get(e.id)!)],
      captureUpdate: CaptureUpdateAction.NEVER,
    });
    if (ask && "group" in ask) uiStore.getState().setClosingGroup(ask.group);
    else if (ask) uiStore.getState().setClosing(withSpawnedChildren(ask));
  });
}

