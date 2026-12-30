import { Fragment, memo, useEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from "react";
import { Check, ChevronDown, ChevronRight } from "lucide-react";
import { holdFoldsForStrip, moveStrip, openFolded, setStripOpen } from "@/agents/foldWatch";
import { forwardWheel } from "@/agents/linkOverlay";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { chromeZoom } from "@/nodes/chromeZoom";
import { MinimizedCard } from "@/nodes/terminal/MinimizedCard";
import { Hint } from "@/shell/buttons";
import { useActivity } from "@/store/agentActivity";
import { nodeNameOf, terminalOf, useNodes } from "@/store/nodes";
import { useTerminalStatus } from "@/store/terminalStatus";
import { canvasStore, useCanvas } from "../canvasStore";
import { canvasMessages } from "../messages";
import { stripColumns, STRIP_GAP, STRIP_HEAD, STRIP_HEIGHT, STRIP_PADDING, type Strip } from "../strips";
import { SceneLayer } from "./layers";
import { namedInStrip } from "./wirePaths";

/** Past this many names, two lines may not hold them: the ones lit come first. */
const NAMES_IN_TWO_LINES = 10;
/** How far the pointer goes, on screen, before a press on the strip is a drag of it, not a click. */
const DRAG_FROM = 4;

/**
 * The strips of the finished sub-agents (../strips.ts), drawn where their folded agents stand: one line of names, or, open,
 * their small cards, the ones a minimized terminal is. A press on the line opens it, on its head folds it; on a card, the
 * agent's terminal opens again. While a node is picked, the names its lines run to are lit (./WireActivity).
 *
 * Over the nodes, as the groups' labels (./GroupLabels): a folded agent's own element under it is locked and shows
 * nothing, so the strip moves itself: dragged, from its line or a card, it stays where it is let go (@/agents/foldWatch
 * `moveStrip`), as a sub-agent dragged does, until its group is arranged. With a drawing tool the press is the tool's. The
 * wheel stays the canvas's.
 */
export function FinishedStrips() {
  const frames = useCanvas((s) => s.frames);
  const strips = frames.flatMap((f) => (f.group?.folded ? [] : (f.strips ?? [])));
  const live = useCanvas((s) => s.view.tool === "selection");
  const zoom = useCanvas((s) => chromeZoom(s.view.zoom));
  if (strips.length === 0) return null;
  return (
    <div className="pointer-events-none absolute inset-0 z-[3] overflow-hidden" style={{ "--dp-zoom": zoom } as CSSProperties}>
      <SceneLayer>
        {strips.map((strip) => (
          <FinishedStrip key={strip.rootId} strip={strip} live={live} />
        ))}
      </SceneLayer>
    </div>
  );
}

const FinishedStrip = memo(function FinishedStrip({ strip, live }: { strip: Strip; live: boolean }) {
  const { rootId, ids, open, x, y, width, height } = strip;
  const t = useMessages(canvasMessages).strip;
  const names = useNodes((s) => ids.map((id) => nodeNameOf(s.nodes[id])).join("\n")).split("\n");
  // As one line, so that a wire redrawn elsewhere draws no strip again.
  const lit = useCanvas((s) => [...namedInStrip(s.wires, strip, s.activeNode ?? (s.view.selectedIds.length === 1 ? s.view.selectedIds[0] : null))].join(" ")).split(" ");
  const named = ids.map((id, i) => ({ id, name: names[i], lit: lit.includes(id) }));
  const shown = named.length > NAMES_IN_TWO_LINES ? [...named.filter((n) => n.lit), ...named.filter((n) => !n.lit)] : named;
  const Chevron = open ? ChevronDown : ChevronRight;
  const drag = useStripDrag(rootId, live, x, y);
  return (
    <section
      aria-label={t.label(ids.length)}
      data-strip={rootId}
      data-open={open || undefined}
      data-dragging={drag.shift ? true : undefined}
      className={cn("absolute flex flex-col overflow-hidden rounded-xl border border-dp-line bg-dp-terminal-head text-dp-text", drag.shift && "cursor-grabbing shadow-lg")}
      style={{ left: x, top: y, width, height, ...(drag.shift ? { transform: `translate(${drag.shift.x}px, ${drag.shift.y}px)` } : {}) }}
      onWheel={forwardWheel}
      {...drag.handlers}
    >
      <Hint label={t.open} expanded={open}>
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setStripOpen(rootId, !open)}
          className={cn(
            "flex w-full shrink-0 items-center gap-2.5 px-4 text-left outline-none hover:bg-dp-hover focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:ring-inset",
            live && "pointer-events-auto",
          )}
          style={{ height: open ? STRIP_HEAD : "100%" }}
        >
          <Check aria-hidden className="size-4 shrink-0 text-dp-ok" />
          <span className="shrink-0 dp-chrome-name font-medium">{t.finished(ids.length)}</span>
          {!open && (
            <span className="line-clamp-2 min-w-0 dp-chrome-text text-dp-text-2">
              {shown.map(({ id, name, lit }, i) => (
                <Fragment key={id}>
                  {i > 0 && ", "}
                  <span data-strip-name={id} data-lit={lit || undefined} className={lit ? "rounded-sm bg-dp-accent px-1 font-medium text-dp-on-accent" : undefined}>
                    {name}
                  </span>
                </Fragment>
              ))}
            </span>
          )}
          {open && <span className="dp-chrome-text text-dp-text-2">{t.fold}</span>}
          <Chevron aria-hidden className="ml-auto size-4 shrink-0 text-dp-text-2" />
        </button>
      </Hint>
      {open && (
        <ul className="grid" style={{ gap: STRIP_GAP, padding: `0 ${STRIP_PADDING}px`, gridTemplateColumns: `repeat(${stripColumns(width)}, minmax(0, 1fr))`, gridAutoRows: STRIP_HEIGHT }}>
          {named.map(({ id, lit }) => (
            <FoldedCard key={id} nodeId={id} lit={lit} live={live} />
          ))}
        </ul>
      )}
    </section>
  );
});

/**
 * A press on the strip that the pointer takes further than DRAG_FROM drags it: it follows the pointer, then stays where it
 * is let go; the click that ends the drag opens nothing. `shift`: how far it is from its place, in the scene's units, until
 * the scene has it there.
 */
function useStripDrag(rootId: string, live: boolean, x: number, y: number) {
  const [shift, setShift] = useState<{ x: number; y: number } | null>(null);
  const press = useRef<{ id: number; x: number; y: number; on: Element | null; moving: boolean } | null>(null);
  const dragged = useRef(false);
  // The scene put it where it was let go: it stands there of itself.
  useEffect(() => setShift(null), [x, y]);
  useEffect(() => () => void (press.current?.moving && holdFoldsForStrip(false)), []);
  /** How far the pointer went from `from`, in the scene's units. */
  const away = (event: PointerEvent, from: { x: number; y: number }) => {
    const zoom = canvasStore.getState().view.zoom || 1;
    return { x: (event.clientX - from.x) / zoom, y: (event.clientY - from.y) / zoom };
  };
  const end = (event: PointerEvent<HTMLElement>, drop: boolean) => {
    const p = press.current;
    if (!p || p.id !== event.pointerId) return;
    press.current = null;
    if (!p.moving) return;
    dragged.current = true;
    if (p.on?.hasPointerCapture(event.pointerId)) p.on.releasePointerCapture(event.pointerId);
    holdFoldsForStrip(false);
    if (!drop || !moveStrip(rootId, away(event, p))) setShift(null);
  };
  return {
    shift,
    handlers: {
      onPointerDown: (event: PointerEvent<HTMLElement>) => {
        dragged.current = false;
        if (!live || event.button !== 0) return;
        const on = event.target instanceof Element ? (event.target.closest("button, li") ?? event.target) : null;
        press.current = { id: event.pointerId, x: event.clientX, y: event.clientY, on, moving: false };
      },
      onPointerMove: (event: PointerEvent<HTMLElement>) => {
        const p = press.current;
        if (!p || p.id !== event.pointerId) return;
        if (!p.moving) {
          if (Math.hypot(event.clientX - p.x, event.clientY - p.y) < DRAG_FROM) return;
          p.moving = true;
          p.on?.setPointerCapture(event.pointerId);
          holdFoldsForStrip(true);
        }
        setShift(away(event, p));
      },
      onPointerUp: (event: PointerEvent<HTMLElement>) => end(event, true),
      onPointerCancel: (event: PointerEvent<HTMLElement>) => end(event, false),
      // The click a drag ends with is no press on the strip, nor on a card.
      onClickCapture: (event: MouseEvent) => {
        if (!dragged.current) return;
        dragged.current = false;
        event.stopPropagation();
      },
    },
  };
}

/** A folded agent's card, in an open strip: the whole of it opens its terminal, as its Expand does for the keyboard. */
function FoldedCard({ nodeId, lit, live }: { nodeId: string; lit: boolean; live: boolean }) {
  const payload = useNodes((s) => terminalOf(s.nodes[nodeId]));
  const status = useTerminalStatus(nodeId);
  const activity = useActivity(nodeId);
  if (!payload) return null;
  return (
    <li
      data-strip-card={nodeId}
      data-lit={lit || undefined}
      onClick={() => openFolded(nodeId)}
      className={cn("cursor-pointer overflow-hidden rounded-lg border hover:border-dp-text-2", lit ? "border-dp-accent" : "border-dp-line", live && "pointer-events-auto")}
    >
      <MinimizedCard nodeId={nodeId} payload={payload} status={status} activity={activity} />
    </li>
  );
}
