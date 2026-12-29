import { useEffect, useState, type MouseEvent, type PointerEvent } from "react";
import { Check, X } from "lucide-react";
import { ICONS } from "@/commands/icons";
import { paletteStore } from "@/commands/paletteState";
import { useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { projectsStore } from "@/store/projects";
import { uiStore } from "@/store/ui";
import { workspacesStore } from "@/store/workspaces";
import type { Point } from "@/agents/terminals";
import { arcKey, backOrClose, cancelArcIntent, lineAt, pointItemByKeyboard, pointTo, viewOf } from "./arc";
import { chooseSlot } from "./choose";
import { radialMessages } from "./messages";
import { aimAt, DIAL_RADIUS, DISC_RADIUS, HIT_RADIUS, HUB_RADIUS, LABEL_H, labelWidth, placeAt, slotPosition } from "./gesture";
import { closeRadial, radialStore, updateRadial, useRadial } from "./radialState";
import type { RingLine } from "./rings";
import { dialPath, EDGE_INSET, glassMask, wedgePath } from "./wedge";

/** The ring closes when its context goes: another workspace or project, a dialog, the palette. */
function closeOnLeave() {
  const close = () => {
    if (radialStore.getState().ring) closeRadial();
  };
  const unsubscribes = [
    workspacesStore.subscribe((s, prev) => s.activeId !== prev.activeId && close()),
    projectsStore.subscribe((s, prev) => (s.view !== prev.view || s.activeId !== prev.activeId) && close()),
    uiStore.subscribe((s) => (s.closing !== null || s.closingGroup !== null) && close()),
    paletteStore.subscribe((s) => s.open && close()),
  ];
  return () => unsubscribes.forEach((unsubscribe) => unsubscribe());
}

/** A press on the ring leaves the keyboard where it was: after "Paste", Enter still goes to the terminal. */
const keepKeyboard = (event: PointerEvent) => event.preventDefault();

/** With the mouse, after a click: the place pointed at follows the pointer. A slide's is install.ts's. */
function follow(event: PointerEvent) {
  const { ring } = radialStore.getState();
  if (!ring) return;
  // The pointer takes the wheel back from the keyboard: the wedges ease again.
  if (ring.keyboard) updateRadial({ keyboard: false });
  if (ring.pressed) return;
  const pointer: Point = { x: event.clientX, y: event.clientY };
  pointTo(placeAt(ring.center, pointer, viewOf(ring).count), pointer);
}

/** The pointer left the wheel: nothing is pointed at, an open level stays open. */
function unpoint() {
  const { ring } = radialStore.getState();
  if (!ring || ring.pressed) return;
  cancelArcIntent();
  if (ring.arc) {
    if (ring.item != null) updateRadial({ item: null });
  } else if (ring.hovered !== null) updateRadial({ hovered: null });
}

interface WedgeProps {
  line: RingLine;
  /** Its place and the ring's count: its outline, and where its glyph and name sit. */
  place: number;
  count: number;
  pointed: boolean;
  pressed: boolean;
  /** Data attributes that say which place it is. */
  data: Record<string, string | number>;
  /** A wedge with a level: whether it is open (never, while its wedge is on screen). */
  expanded?: boolean;
  onFocus?: () => void;
  onBlur?: () => void;
  onClick?: () => void;
}

/**
 * One command of the dial or of a level: a rounded wedge of the ring, as Open Tangerine's wheel draws them, the glyph
 * over its short name. A real button, for the keyboard and assistive technology, but not for the mouse: the hit circle
 * takes the pointer. It covers the dial's box and has no fill and no clip of its own: the glass and its tint are the layers
 * under it (DialDisc, DialTint), and one SVG draws what its state adds (index.css, by data-state) and its edge. At rest,
 * the edge alone. Pointed and able to run (lit), a veil of the ink over the same glass, as a selected tab of the bars; a
 * danger one, a veil of the danger's. Greyed (off), the third text step, never opacity; greyed and pointed (held), a
 * fainter veil and text-2. Every petal stays in its place: the glass is one masked layer, and a petal that moved would
 * leave its glass behind. Marked (the saved layout, the default agent), an accent edge and a tick. A wedge that opens a level carries a chevron (a greyed one opens none, and
 * carries none). Both marks stand under the name, on its middle, so that glyph and name stay centered in every wedge.
 */
function Wedge({ line, place, count, pointed, pressed, data, expanded, onFocus, onBlur, onClick }: WedgeProps) {
  const state = line.enabled ? (pointed ? (line.danger ? "danger" : "lit") : "rest") : pointed ? "held" : "off";
  const opens = line.opens && line.enabled && !line.more;
  const path = wedgePath(place, count, EDGE_INSET);
  const center = slotPosition(place, count);
  const width = labelWidth(count);
  return (
    // A raw button, not shadcn's: the wedge is placed by the dial's geometry, and Button's box, border and hover would fight it.
    <button
      type="button"
      // Only the arrows reach a wedge: Tab closes the ring (install.ts), and assistive technology can still focus one.
      tabIndex={-1}
      {...data}
      aria-label={line.label}
      aria-disabled={!line.enabled}
      aria-description={line.reason ?? line.note ?? undefined}
      aria-expanded={expanded}
      data-state={state}
      data-pressed={(pressed && line.enabled) || undefined}
      className={cn(
        "group pointer-events-none absolute outline-none transition-colors duration-(--dp-dur-fast) ease-(--dp-ease-out) [[data-keyboard]_&]:transition-none",
        line.enabled ? "text-dp-text" : pointed ? "text-dp-text-2" : "text-dp-text-3",
      )}
      style={{
        left: -DIAL_RADIUS,
        top: -DIAL_RADIUS,
        width: 2 * DIAL_RADIUS,
        height: 2 * DIAL_RADIUS,
      }}
      onPointerDown={keepKeyboard}
      // Only the keyboard focuses a wedge (the pointer's press keeps the focus where it was).
      onFocus={onFocus}
      onBlur={onBlur}
      onClick={() => line.enabled && onClick?.()}
    >
      <svg aria-hidden className="pointer-events-none absolute inset-0 size-full" viewBox={`0 0 ${2 * DIAL_RADIUS} ${2 * DIAL_RADIUS}`}>
        <path d={path} fillRule="evenodd" className="dp-dial-more" />
        <path d={path} fillRule="evenodd" className="dp-dial-veil" />
        <path data-radial-edge d={path} className="dp-dial-edge" />
        {/* Marked or focused: the accent, 2 px, inside the outline too. */}
        <path data-radial-ring d={wedgePath(place, count, 1)} className={cn("fill-none stroke-2", line.marked ? "stroke-dp-accent" : "stroke-transparent", "group-focus-visible:stroke-dp-accent")} />
      </svg>
      <span
        data-radial-label
        className="absolute flex flex-col items-center justify-center gap-1"
        style={{ left: DIAL_RADIUS + center.x - width / 2, top: DIAL_RADIUS + center.y - LABEL_H / 2, width, height: LABEL_H }}
      >
        <span>
          <line.Icon className={cn("size-5", line.enabled && line.danger && "text-dp-danger")} />
        </span>
        {/* One line, never wrapped: a name that outgrows the wedge ends in an ellipsis, and the hub tells it whole. */}
        <span className="block max-w-full truncate text-center text-xs leading-4 font-medium">{line.short}</span>
        {(opens || line.marked) && (
          <span className={"absolute top-full flex text-dp-text-2"}>
            {line.marked && <Check aria-hidden data-radial-marked className="size-3 text-dp-accent" />}
            {opens && <ICONS.opensLevel aria-hidden data-radial-opens className="size-3 rotate-90" />}
          </span>
        )}
      </span>
    </button>
  );
}

/**
 * The glass of the wedges and the hub: the wheel's one blurring layer (index.css, .dp-dial-glass), a plain round box masked
 * to their outlines (glassMask), so that the gaps, and all between the petals' outer corners, show the canvas untouched: no
 * circle behind them (the user, 2026-12-26). One layer, and never a clip-path: a wedge that blurred inside its own was
 * painted by Chromium as a rectangle. In the preview it blurs nothing: the Settings pane under it is glass already.
 */
function DialDisc({ glass, places, count }: { glass: boolean; places: readonly number[]; count: number }) {
  return (
    <div
      aria-hidden
      data-radial-disc
      className={cn("pointer-events-none absolute rounded-full", glass && "dp-dial-glass")}
      style={{ left: -DISC_RADIUS, top: -DISC_RADIUS, width: 2 * DISC_RADIUS, height: 2 * DISC_RADIUS, maskImage: glassMask(places, count) }}
    />
  );
}

/** The petals' and the hub's tint over that glass: the panes' own (index.css), and the thin wash that holds their words over anything (--dp-dial-hold). */
function DialTint({ places, count }: { places: readonly number[]; count: number }) {
  const path = dialPath(places, count);
  return (
    <svg
      aria-hidden
      className="pointer-events-none absolute"
      style={{ left: -DIAL_RADIUS, top: -DIAL_RADIUS, width: 2 * DIAL_RADIUS, height: 2 * DIAL_RADIUS }}
      viewBox={`0 0 ${2 * DIAL_RADIUS} ${2 * DIAL_RADIUS}`}
    >
      <path data-radial-tint fillRule="evenodd" d={path} className="dp-dial-pane" />
      <path fillRule="evenodd" d={path} className="dp-dial-hold" />
    </svg>
  );
}

export interface RingDrawingProps {
  /** The dial's places, clockwise from the top; an empty one is null. */
  lines: readonly (RingLine | null)[];
  /** The place pointed at, by the pointer, the slide or the arrows. */
  pointed: number | null;
  /** The place the mouse holds down. */
  pressed?: number | null;
  /** Inside a level: its key (a new one enters anew), its name, and whether the keyboard opened it (it is there at once). */
  level?: { key: string; label: string; instant: boolean } | null;
  /** The data attributes that say which place a wedge is. */
  chipData: (place: number, line: RingLine) => Record<string, string | number>;
  /** What the keyboard and assistive technology do on a wedge: live only, a preview has none. */
  onFocus?: (place: number) => void;
  onBlur?: (place: number) => void;
  onClick?: (place: number) => void;
  /** The preview in Settings, inside a pane that is glass already: the disc blurs nothing. */
  preview?: boolean;
}

/**
 * The dial's wedges, from the center (inside a level, in a group of its own that grows from the center). An empty place
 * of a paged level keeps its wedge, a faint outline, so the ring stays whole. The live ring draws it, and Settings >
 * Menus draws the same one, static, as the preview of a ring: what it holds, and the live one's spring as it opens (dp-dial-in), are the only differences.
 */
export function RingDrawing({ lines, pointed, pressed = null, level = null, chipData, onFocus, onBlur, onClick, preview = false }: RingDrawingProps) {
  const count = lines.length;
  const wedges = lines.map((line, at) =>
    line ? (
      <Wedge
        key={at}
        line={line}
        place={at}
        count={count}
        pointed={pointed === at}
        pressed={pressed === at}
        data={chipData(at, line)}
        expanded={line.opens && line.enabled ? false : undefined}
        onFocus={onFocus && (() => onFocus(at))}
        onBlur={onBlur && (() => onBlur(at))}
        onClick={onClick && (() => onClick(at))}
      />
    ) : (
      <svg
        key={at}
        aria-hidden
        data-radial-empty={at}
        className="pointer-events-none absolute"
        style={{ left: -DIAL_RADIUS, top: -DIAL_RADIUS, width: 2 * DIAL_RADIUS, height: 2 * DIAL_RADIUS }}
        viewBox={`0 0 ${2 * DIAL_RADIUS} ${2 * DIAL_RADIUS}`}
      >
        <path d={wedgePath(at, count, EDGE_INSET)} className="dp-dial-edge [stroke-dasharray:3_4]" />
      </svg>
    ),
  );
  const glazed = lines.flatMap((line, at) => (line ? [at] : []));
  // The dial: a box of no size at the ring's center, every wedge drawn from it, their glass, then their tint under them.
  return (
    <div data-radial-dial className={cn("dp-dial absolute top-0 left-0", !preview && "dp-dial-in")}>
      <DialDisc glass={!preview} places={glazed} count={count} />
      <DialTint places={glazed} count={count} />
      {level ? (
        // A level takes the ring's place: its entries grow and fade in from the ring's center (a fade alone when
        // motion is reduced), at once from the keyboard. The disc stands beside the group and stays: no fade reaches its glass.
        <div
          key={level.key}
          role="group"
          aria-label={level.label}
          data-radial-arc
          // Read from how it opened, not from the keyboard of the moment: dropping `data-instant` later would replay the entrance.
          data-instant={level.instant ? "" : undefined}
          className="absolute top-0 left-0 animate-in fade-in-0 zoom-in-95 duration-(--dp-dur-fast) ease-(--dp-ease-out) motion-reduce:[--tw-enter-scale:1] data-[instant]:animate-none"
        >
          {wedges}
        </div>
      ) : (
        wedges
      )}
    </div>
  );
}

/** The ring of the right click: a ring of wedges round a hub. A wedge with a level (More, Arrange, Other agent) swaps the ring's wedges for its entries, and the hub goes back. */
export function RadialMenu() {
  const ring = useRadial((s) => s.ring);
  const t = useMessages(radialMessages);
  // The place the mouse holds down.
  const [pressed, setPressed] = useState<number | null>(null);
  useEffect(closeOnLeave, []);
  useEffect(() => cancelArcIntent, []);
  // A press the window lost (alt-tab mid-click) never sees its pointerup: the wedge does not stay sunk.
  useEffect(() => {
    const release = () => setPressed(null);
    window.addEventListener("blur", release);
    return () => window.removeEventListener("blur", release);
  }, []);
  if (!ring) return null;
  const arc = ring.arc ?? null;
  const view = viewOf(ring);
  const lines = view.places.map((_, place) => lineAt(view, place));
  const place = arc ? (ring.item ?? null) : ring.hovered;
  const pointed = place !== null ? lines[place] : null;
  const under = (event: { clientX: number; clientY: number }) => aimAt(ring.center, { x: event.clientX, y: event.clientY }, view.count);
  /** A click runs the place it points at, a gap and the slack around included; a wedge with a level opens it; an empty place does nothing; past the dial, it closes. */
  const choose = (event: MouseEvent) => {
    setPressed(null);
    const aim = under(event);
    if (aim.zone === "place") {
      if (lines[aim.place]?.enabled) chooseSlot(aim.place, { at: { x: event.clientX, y: event.clientY } });
    } else if (aim.zone === "out") closeRadial();
  };
  const press = (event: PointerEvent) => {
    keepKeyboard(event);
    const aim = under(event);
    if (event.button === 0) setPressed(aim.zone === "place" ? aim.place : null);
  };
  const release = () => setPressed(null);
  return (
    // It stands at once where the right click was, and points at once: what is under the pointer is read from the ring's
    // geometry, never from what is drawn, so the petals and the hub may spring open (dp-dial-in) under a sliding pointer.
    <div
      data-radial
      data-keyboard={ring.keyboard || undefined}
      className="dp-radial pointer-events-none fixed z-[45]"
      style={{ left: ring.center.x, top: ring.center.y }}
      onPointerMove={follow}
      onPointerLeave={() => {
        setPressed(null);
        unpoint();
      }}
    >
      <RingDrawing
        lines={lines}
        pointed={place}
        pressed={pressed}
        level={arc ? { key: arcKey(arc), label: arc.label, instant: ring.arcInstant === true } : null}
        chipData={(at, line): Record<string, string | number> => (arc ? { "data-radial-item": at } : { "data-radial-slot": at, ...(line.more ? { "data-radial-more": "" } : {}) })}
        onFocus={(at) => (arc ? pointItemByKeyboard(at) : updateRadial({ hovered: at, keyboard: true }))}
        onBlur={(at) => {
          const now = radialStore.getState().ring;
          if (now?.arc ? now.item === at : now?.hovered === at) updateRadial(now?.arc ? { item: null } : { hovered: null });
        }}
        // A click here is the keyboard's or assistive technology's (the pointer's is the hit circle's): a level it opens is the keyboard's.
        onClick={(at) => chooseSlot(at, { keyboard: true })}
      />
      {/* The pointer's side of the wheel: one circle, so that the corners of its box fall through to the canvas and close it. */}
      <div
        data-radial-hit
        aria-hidden
        className={cn("pointer-events-auto absolute", pointed?.enabled && "cursor-pointer")}
        style={{ left: -HIT_RADIUS, top: -HIT_RADIUS, width: 2 * HIT_RADIUS, height: 2 * HIT_RADIUS, clipPath: "circle(50%)" }}
        onPointerDown={press}
        onPointerUp={release}
        onPointerCancel={release}
        onClick={choose}
      />
      <button
        type="button"
        data-radial-hub
        aria-label={arc ? (arc.parent ? t.backTo(arc.parent.arc.label) : t.backToMenu) : t.closeMenu}
        onPointerDown={keepKeyboard}
        // A double click on the hub goes back and goes no farther: a second click never closes the ring from a level's step back.
        onClick={(event) => {
          if (event.detail > 1 && !radialStore.getState().ring?.arc) return;
          backOrClose();
        }}
        className="dp-dial-hub dp-dial-in pointer-events-auto absolute grid -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full text-dp-text-2 transition-[color,background-color,scale] duration-(--dp-dur-fast) ease-(--dp-ease-out) hover:bg-dp-hover hover:text-dp-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:ring-inset active:scale-[0.97] motion-reduce:transition-[color,background-color] motion-reduce:active:scale-100"
        style={{ left: 0, top: 0, width: 2 * HUB_RADIUS, height: 2 * HUB_RADIUS }}
      >
        <HubText pointed={pointed} level={arc?.label ?? null} />
      </button>
    </div>
  );
}

/**
 * What the hub says. At rest on the ring, a ×. At rest in a level, "‹ " and the level's name. With a wedge pointed at: its
 * full name, then why it cannot run, else its note (the saved layout), else, in a level, the level's name. The button
 * keeps its own name: it closes the menu, or goes back.
 */
function HubText({ pointed, level }: { pointed: RingLine | null; level: string | null }) {
  const t = useMessages(radialMessages);
  const ink = "line-clamp-2 text-(length:--text-ui) leading-4 font-medium text-balance text-dp-text";
  if (!pointed) {
    return level === null ? (
      <X className="size-4" />
    ) : (
      <span aria-hidden className={cn(ink, "px-1 text-center")}>
        {t.levelName(level)}
      </span>
    );
  }
  const second = pointed.reason ?? pointed.note;
  return (
    // The full name of the wedge pointed at, and why it cannot run (or its note: the saved layout).
    <span aria-hidden className="flex flex-col items-center gap-1 px-1 text-center">
      <span className={ink}>{pointed.label}</span>
      {/* The ink too, only smaller: the hub is glass, and over a dark terminal in calm a quieter step fades. */}
      {second ? (
        <span className="line-clamp-2 text-xs text-balance text-dp-text">{sentence(second)}</span>
      ) : level !== null ? (
        <span className="line-clamp-2 text-xs text-balance text-dp-text">{level}</span>
      ) : null}
    </span>
  );
}

/** A reason on a line of its own starts with a capital ("nothing selected" → "Nothing selected"). */
function sentence(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
