import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type Ref, type RefObject } from "react";
import { CaptureUpdateAction, mutateElement } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { Copy, Trash2 } from "lucide-react";
import { Presence, useComposedRefs } from "radix-ui/internal";
import { useTheme } from "@/app/theme";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useMessages } from "@/i18n";
import { originFrom, recentPress } from "@/lib/nearPress";
import { PANEL_MOTION, unpointed } from "@/lib/panelMotion";
import { cn } from "@/lib/utils";
import { NODE_HEADER_HEIGHT } from "@/nodes/terminal/NodeHeader";
import { screenRectOf } from "@/agents/placement";
import { isWire } from "@/agents/wires";
import { useLaneOccupied } from "@/shell/lane";
import { coversNotice, workArea } from "@/shell/layout";
import { useNodes } from "@/store/nodes";
import { PEN_COLORS } from "@/theme/penColors";
import { displayColorFor } from "@/theme/sceneColors";
import { canvasStore, useCanvas } from "./canvasStore";
import {
  arrowTypeOf,
  deleteSelection,
  duplicateSelection,
  isConnector,
  restyleSelection,
  roughnessOf,
  type ArrowType,
  type Restyle,
  type Roughness,
} from "./drawnSelection";
import { foldEditPanel, setOverNotice, takeKeyboardOpen, useEditPanel } from "./editPanel";
import { canvasMessages } from "./messages";
import { keepCanvasFocus, PanelAction } from "./PanelAction";
import { besideRect, type PanelPlace } from "./panelPlace";
import { selectedEditId, TerminalEdit } from "./TerminalEdit";

const TRANSPARENT = "transparent";
const NOTHING_DRAWN: ExcalidrawElement[] = [];
/** Excalidraw's roughness 0, 1 and 2: its architect, artist and cartoonist. */
const SLOPPINESS = ["clean", "sketchy", "rough"] as const;
const ROUGHNESS_LEVELS: readonly Roughness[] = [0, 1, 2];
const ARROW_TYPES: readonly ArrowType[] = ["sharp", "round", "elbow"];

/**
 * The small panel that replaces Excalidraw's properties panel. A drawn element
 * gets its stroke and background colours, Duplicate and Delete, and a line or
 * an arrow also its sloppiness (and an arrow its type), at the canvas's left
 * edge. A terminal's or a Fleet's Edit, in its header (nodes/terminal/EditButton.tsx),
 * selects it alone and opens its edit panel (TerminalEdit) beside it, on its right,
 * else its left, its top on the node's, else under the node's header, never over that
 * Edit, in the work area (panelPlace.ts): it follows the node as the view moves. It closes from its X or that Edit, when another
 * selection comes and when a work window opens (agents/panelFold.ts): an open panel
 * never stands beside a node unasked. Nothing shows beside a node selected alone
 * until then: its Edit is in its header. It does not show in reading mode.
 */
export function SelectionPanel() {
  const selection = useCanvas((s) => s.drawnSelection);
  // A wire is an arrow, but no drawing: agents, their nodes and wires selected bring no colours.
  const drawn = selection.some((element) => !isWire(element)) ? selection : NOTHING_DRAWN;
  const readOnly = useCanvas((s) => s.view.mode === "reading");
  const selectedIds = useCanvas((s) => s.view.selectedIds);
  // The terminal or Fleet selected alone: the one with an edit panel (the names below say terminal, as the code does).
  const terminalId = useNodes((s) => selectedEditId(selectedIds, s.nodes));
  // The node whose panel was opened from its header's Edit; selecting another, or none, folds it. So does reading mode, which
  // hides it, and the canvas's going: no panel waits open for a canvas that is not there.
  const openFor = useEditPanel();
  useEffect(() => {
    if (openFor !== null && (openFor !== terminalId || readOnly)) foldEditPanel();
  }, [openFor, terminalId, readOnly]);
  useEffect(() => () => foldEditPanel(), []);
  const open = terminalId !== null && openFor === terminalId;
  const beside = useTerminalPlace(open ? terminalId : null);
  // The header's Edit and the panel hand the keyboard to each other (P2 #1).
  const panelRef = useRef<HTMLDivElement>(null);
  const foldingFrom = useKeyboardHandOff(open, terminalId, panelRef);
  useEscapeFolds(open ? terminalId : null, panelRef);
  // What the panel last showed: folded, it is drawn as it was while its exit runs.
  const shown = useRef<{ nodeId: string; place: PanelPlace | undefined }>(null);
  if (open && terminalId) shown.current = { nodeId: terminalId, place: beside };
  // A node selected alone shows nothing here until its Edit opens the panel.
  return (
    <>
      <Presence.Root present={open && !readOnly}>
        <EditPanel
          ref={panelRef}
          open={open}
          shown={shown.current}
          onFold={() => {
            foldingFrom();
            foldEditPanel();
          }}
        />
      </Presence.Root>
      {drawn.length > 0 && !readOnly && !terminalId && (
        // A drawing's panel is one native scroller, the small card it is, at the canvas's left edge.
        <div data-selection-panel="" className={cn("z-10 w-56 overflow-y-auto rounded-lg p-3", "dp-glass-strong absolute top-1/2 left-[70px] max-h-[calc(100%-120px)] -translate-y-1/2")}>
          <DrawnControls drawn={drawn} />
        </div>
      )}
    </>
  );
}

/**
 * A terminal's or a Fleet's panel (PANEL_WIDTH): it keeps its title and tabs in place and scrolls the page under them,
 * bounded by a max-height only, which a ScrollArea's viewport cannot follow. It stands on the canvas's layer (canvas
 * furniture, shell/layout.ts), beside its node, with 16 px corners and padding, as the Agents panel.
 */
function EditPanel({ ref, open, shown, onFold }: { ref: Ref<HTMLDivElement>; open: boolean; shown: { nodeId: string; place: PanelPlace | undefined } | null; onFold: () => void }) {
  const [openedAtOnce] = useState(unpointed);
  const panel = useRef<HTMLDivElement>(null);
  const refs = useComposedRefs(panel, ref);
  // Opened from the keyboard (Enter or Space on that Edit), the panel gives it to its X, the control that closes it, as a
  // disclosure's button keeps it; a press leaves the keyboard where it was. Taken here: `Presence` draws the panel a
  // commit after it is asked for.
  const shownId = shown?.nodeId;
  useLayoutEffect(() => {
    if (open && takeKeyboardOpen()) panel.current?.querySelector<HTMLElement>("[data-fold]")?.focus({ preventScroll: true });
  }, [open, shownId]);
  // From the Edit that opened it, as a popover grows from its button.
  useLayoutEffect(() => {
    const press = recentPress();
    const box = panel.current;
    if (box && press) box.style.transformOrigin = originFrom(press.box, { left: box.offsetLeft, top: box.offsetTop });
  }, []);
  // Its height is its page's: read again as that changes. By its own box, which its entrance does not scale.
  const { left, top, bottom, maxHeight } = shown?.place ?? {};
  useLayoutEffect(() => {
    const box = panel.current;
    if (!open || !box) return;
    const read = () => setOverNotice(coversNotice({ left: box.offsetLeft, bottom: box.offsetTop + box.offsetHeight }, box.offsetParent?.clientHeight ?? window.innerHeight));
    read();
    const watch = new ResizeObserver(read);
    watch.observe(box);
    return () => {
      watch.disconnect();
      setOverNotice(false);
    };
  }, [open, shownId, left, top, bottom, maxHeight]);
  if (!shown) return null;
  const { nodeId, place } = shown;

  return (
    <div
      ref={refs}
      data-selection-panel=""
      data-state={open ? "open" : "closed"}
      data-instant={(open ? openedAtOnce : unpointed()) ? "" : undefined}
      inert={!open}
      className={cn("z-10 flex w-84 flex-col overflow-hidden rounded-xl p-4 dp-glass-strong absolute", PANEL_MOTION, !place && "top-1/2 left-[70px] max-h-[calc(100%-120px)] -translate-y-1/2")}
      style={place}
    >
      <TerminalEdit nodeId={nodeId} onFold={onFold} />
    </div>
  );
}

/**
 * Where the open Edit panel of `terminalId` sits, beside the node on screen (else clear of its header, which zooms with
 * it), in the work area as it is now (left of the lane while the Agents panel stands in it); none when no panel is open
 * or the node's place is not known yet.
 */
function useTerminalPlace(terminalId: string | null): PanelPlace | undefined {
  const rect = useCanvas((s) => (terminalId ? s.nodeRects[terminalId] : undefined));
  const scrollX = useCanvas((s) => s.view.scrollX);
  const scrollY = useCanvas((s) => s.view.scrollY);
  const zoom = useCanvas((s) => s.view.zoom);
  const width = useCanvas((s) => s.view.width);
  const height = useCanvas((s) => s.view.height);
  const area = workArea(useLaneOccupied());
  if (!rect || width === 0 || height === 0) return undefined;
  const screen = screenRectOf(rect, { scrollX, scrollY, zoom, offsetLeft: 0, offsetTop: 0 });
  return besideRect(screen, NODE_HEADER_HEIGHT * zoom, { width, height }, area);
}

/** A node's Edit in its header (nodes/terminal/EditButton.tsx): what opens its panel, and where the keyboard goes back. */
const editButtonOf = (nodeId: string) => document.querySelector<HTMLElement>(`[data-edit-node="${nodeId}"]`);

/**
 * Where the keyboard goes when the panel folds back (EditPanel takes it as it opens). Closed from its X with the keyboard
 * in it, the panel hands it back to the header's Edit; a panel folded by a new selection leaves it alone. Without
 * this, it fell to the page's body. Returns what the panel calls as it folds itself.
 */
function useKeyboardHandOff(open: boolean, nodeId: string | null, panelRef: RefObject<HTMLDivElement | null>) {
  const back = useRef(false);
  useLayoutEffect(() => {
    if (!open && back.current && nodeId) editButtonOf(nodeId)?.focus({ preventScroll: true });
    back.current = false;
  }, [open, nodeId]);
  return () => {
    const active = document.activeElement;
    back.current = active !== null && (panelRef.current?.contains(active) ?? false);
  };
}

/**
 * Escape closes the open Edit panel and gives its Edit the keyboard: pressed in the panel, on that Edit, on the canvas (where
 * a mouse press on the Edit leaves the keyboard), or with nothing holding the keyboard. A field's is the field's, a menu or a dialog closes itself first, and an agent's never comes here.
 */
function useEscapeFolds(nodeId: string | null, panelRef: RefObject<HTMLDivElement | null>) {
  useEffect(() => {
    if (!nodeId) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const target = event.target as HTMLElement;
      const ours = target === document.body || target === editButtonOf(nodeId) || target.classList.contains("excalidraw-container") || (panelRef.current?.contains(target) ?? false);
      if (!ours || target.closest("input, textarea, [contenteditable]")) return;
      event.preventDefault();
      event.stopPropagation();
      foldEditPanel();
      editButtonOf(nodeId)?.focus({ preventScroll: true });
    };
    // Heard on the way down: inside the canvas, a press on the way up stops before the document.
    document.addEventListener("keydown", onKeyDown, true);
    return () => document.removeEventListener("keydown", onKeyDown, true);
  }, [nodeId, panelRef]);
}

function DrawnControls({ drawn }: { drawn: ExcalidrawElement[] }) {
  const t = useMessages(canvasMessages).selection;
  const theme = useTheme();
  const swatches: SwatchOption[] = PEN_COLORS.map(({ scene }, i) => ({ scene, name: t.colorNames[i], color: displayColorFor(scene, theme) }));
  const backgrounds: SwatchOption[] = [{ scene: TRANSPARENT, name: t.transparent, color: null }, ...swatches];

  // The first element shows the values in force; a change applies to all of them.
  const { strokeColor, backgroundColor } = drawn[0];
  const connector = drawn.find(isConnector);
  const arrow = drawn.find((element) => element.type === "arrow");

  const apply = (patch: Restyle) =>
    withApi((api) => {
      const selected = api.getAppState().selectedElementIds;
      api.updateScene({
        elements: restyleSelection(api.getSceneElementsIncludingDeleted(), selected, patch),
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
      if ("arrowType" in patch && patch.arrowType === "elbow") routeElbows(api, selected);
    });

  const duplicate = () =>
    withApi((api) => {
      const { elements, copies } = duplicateSelection(api.getSceneElementsIncludingDeleted(), api.getAppState().selectedElementIds, {
        offset: 20,
        newId: () => crypto.randomUUID(),
      });
      if (copies.length === 0) return;
      api.updateScene({
        elements,
        appState: { selectedElementIds: Object.fromEntries(copies.map((id) => [id, true as const])) },
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      });
    });

  const remove = () =>
    withApi((api) =>
      api.updateScene({
        elements: deleteSelection(api.getSceneElementsIncludingDeleted(), api.getAppState().selectedElementIds),
        appState: { selectedElementIds: {}, selectedGroupIds: {} },
        captureUpdate: CaptureUpdateAction.IMMEDIATELY,
      }),
    );

  return (
    <div className="grid gap-3">
      <Row label={t.stroke}>
        <Swatches label={t.stroke} swatches={swatches} value={strokeColor} onPick={(scene) => apply({ strokeColor: scene })} />
      </Row>
      <Row label={t.background}>
        <Swatches label={t.background} swatches={backgrounds} value={backgroundColor} onPick={(scene) => apply({ backgroundColor: scene })} />
      </Row>
      {connector && (
        <Row label={t.sloppiness}>
          <Segmented
            label={t.sloppiness}
            options={ROUGHNESS_LEVELS.map((level) => ({ value: level, text: t.sloppinessLevels[SLOPPINESS[level]] }))}
            value={roughnessOf(connector)}
            onPick={(roughness) => apply({ roughness })}
          />
        </Row>
      )}
      {arrow && (
        <Row label={t.arrowType}>
          <Segmented
            label={t.arrowType}
            options={ARROW_TYPES.map((value) => ({ value, text: t.arrowTypes[value] }))}
            value={arrowTypeOf(arrow)}
            onPick={(arrowType) => apply({ arrowType })}
          />
        </Row>
      )}
      <div className="flex gap-1.5">
        <PanelAction icon={<Copy className="size-3.5" />} label={t.duplicate} onClick={duplicate} />
        <PanelAction icon={<Trash2 className="size-3.5" />} label={t.delete} onClick={remove} danger />
      </div>
    </div>
  );
}

function withApi(run: (api: ExcalidrawImperativeAPI) => void) {
  const api = canvasStore.getState().api;
  if (api) run(api);
}

/**
 * An arrow just made elbowed holds only its two ends; Excalidraw routes the
 * elbow from them when the arrow is touched, which a no-op change does.
 */
function routeElbows(api: ExcalidrawImperativeAPI, selected: Readonly<Record<string, true>>) {
  for (const element of api.getSceneElementsIncludingDeleted()) {
    if (selected[element.id] !== true || element.type !== "arrow" || element.isDeleted) continue;
    try {
      mutateElement(element, {});
    } catch (error) {
      console.warn(`arrow ${element.id}: could not route the elbow`, error);
    }
  }
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid gap-1.5">
      <p className="dp-label">{label}</p>
      {children}
    </div>
  );
}

type SwatchOption = { scene: string; name: string; color: string | null };

/**
 * A row of colours, one of them in force. Each colour is a tab stop of its
 * own (no roving focus): on the canvas, the arrows belong to Excalidraw, which
 * nudges the selection with them. A press keeps the keyboard on the canvas.
 */
function Swatches({ label, swatches, value, onPick }: { label: string; swatches: readonly SwatchOption[]; value: string; onPick: (scene: string) => void }) {
  return (
    <ToggleGroup
      type="single"
      rovingFocus={false}
      aria-label={label}
      value={value}
      // Pressing the colour shown again clears the group's value: it applies that colour instead, to a mixed selection too.
      onValueChange={(scene) => onPick(scene || value)}
      className="flex-wrap"
    >
      {swatches.map(({ scene, name, color }) => (
        <Tooltip key={scene}>
          <TooltipTrigger asChild>
            <ToggleGroupItem
              value={scene}
              aria-label={`${label}: ${name}`}
              onMouseDown={keepCanvasFocus}
              // Styled on aria-checked: the tooltip's trigger takes over data-state.
              variant="swatch"
              className={cn(
                "border",
                color === null ? "border-dashed border-dp-line focus-visible:border-dp-line" : "border-dp-line/60 focus-visible:border-dp-line/60",
              )}
              style={color === null ? undefined : { backgroundColor: color }}
            />
          </TooltipTrigger>
          <TooltipContent side="bottom" sideOffset={6}>
            {name}
          </TooltipContent>
        </Tooltip>
      ))}
    </ToggleGroup>
  );
}

/** One choice out of a few, side by side: the chosen one is filled. Like the colours, no roving focus on the canvas. */
function Segmented<V extends string | number>(props: {
  label: string;
  options: readonly { value: V; text: string }[];
  value: V;
  onPick: (value: V) => void;
}) {
  return (
    <ToggleGroup
      type="single"
      rovingFocus={false}
      aria-label={props.label}
      value={String(props.value)}
      // As for the colours: the choice shown, pressed again, applies to the whole selection.
      onValueChange={(picked) => {
        const option = props.options.find(({ value }) => String(value) === (picked || String(props.value)));
        if (option) props.onPick(option.value);
      }}
      spacing={1}
      className="w-full rounded-md bg-dp-field p-0.5"
    >
      {props.options.map(({ value, text }) => (
        <ToggleGroupItem
          key={value}
          value={String(value)}
          onMouseDown={keepCanvasFocus}
          variant="choice"
          size="xs"
          className="flex-1"
        >
          {text}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
