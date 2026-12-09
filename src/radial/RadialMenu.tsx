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
import { aimAt, CHIP_H, CHIP_W, DIAL_RADIUS, HIT_RADIUS, HUB_RADIUS, placeAt, popOffset, slotPosition } from "./gesture";
import { closeRadial, radialStore, updateRadial, useRadial } from "./radialState";
import type { RingLine } from "./rings";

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

interface ChipProps {
  line: RingLine;
  /** Where its center is, from the dial's center, and where it moves when pointed at. */
  center: Point;
  pop: Point;
  pointed: boolean;
  pressed: boolean;
  /** Data attributes that say which place it is. */
  data: Record<string, string | number>;
  /** A chip with a level: whether it is open (never, while its chip is on screen). */
  expanded?: boolean;
  onFocus?: () => void;
  onBlur?: () => void;
  onClick?: () => void;
}

/**
 * One command of the dial or of a level: a separate rounded chip, the glyph over its short name. A real button, for the
 * keyboard and assistive technology, but not for the mouse: the hit circle takes the pointer, so the chip pointed at may
 * move out without its edge flickering. States are tokens, in every palette: at rest the card surface and a hairline;
 * pointed and able to run, the accent (the danger fill for a danger one) with the ink written on it; greyed, the third
 * text step, never opacity; greyed and pointed, a surface step, never the fill that means "this runs"; marked (the saved
 * layout, the default agent), an accent ring and a tick. A chip that opens a level carries a chevron by its glyph (a greyed one opens none, and carries none).
 */
function Chip({ line, center, pop, pointed, pressed, data, expanded, onFocus, onBlur, onClick }: ChipProps) {
  const lit = pointed && line.enabled;
  const held = pointed && !line.enabled;
  return (
    // A raw button, not shadcn's: the chip is placed by the dial's geometry, and Button's box, border and hover would fight it.
    <button
      type="button"
      // Only the arrows reach a chip: Tab closes the ring (install.ts), and assistive technology can still focus one.
      tabIndex={-1}
      {...data}
      aria-label={line.label}
      aria-disabled={!line.enabled}
      aria-description={line.reason ?? line.note ?? undefined}
      aria-expanded={expanded}
      className={cn(
        "group pointer-events-none absolute flex flex-col items-center justify-center gap-1 rounded-lg border px-1 outline-none transition-[translate,scale,background-color,border-color,color] duration-(--dp-dur-fast) ease-(--dp-ease-out) motion-reduce:transition-[background-color,border-color,color] [[data-keyboard]_&]:transition-none",
        "focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:ring-offset-1 focus-visible:ring-offset-dp-surface",
        // Resting, and greyed: the card step and its hairline; the ink is the third text step for a chip that cannot run.
        !pointed && "border-dp-line bg-dp-card",
        !lit && line.enabled && "text-dp-text",
        !line.enabled && "text-dp-text-3",
        // Pointed and able to run: its hairline in the ink written on it, the ground's color, unseen on the canvas but the edge that keeps its shape over a terminal.
        lit && (line.danger ? "border-dp-on-accent bg-dp-danger text-dp-on-accent" : "border-dp-on-accent bg-dp-accent text-dp-on-accent"),
        // Pointed but unable to run: a surface step over the card, a firmer edge, the ink lifted a step.
        held && "border-dp-line-strong bg-dp-card bg-[linear-gradient(var(--dp-accent-soft),var(--dp-accent-soft))] text-dp-text-2",
        // The one marked among its level's: an accent ring just inside its edge.
        line.marked && !lit && "shadow-[inset_0_0_0_1px_var(--dp-accent)]",
        // Pressed, it sinks back toward the hub: with the mouse (the hit circle tells), or held from the keyboard.
        pressed && lit && "scale-[0.97] motion-reduce:scale-100",
        line.enabled && "active:scale-[0.97] motion-reduce:active:scale-100",
      )}
      style={{ left: center.x - CHIP_W / 2, top: center.y - CHIP_H / 2, width: CHIP_W, height: CHIP_H, translate: lit ? `${pop.x}px ${pop.y}px` : undefined }}
      onPointerDown={keepKeyboard}
      // Only the keyboard focuses a chip (the pointer's press keeps the focus where it was).
      onFocus={onFocus}
      onBlur={onBlur}
      onClick={() => line.enabled && onClick?.()}
    >
      <span className="relative">
        {/* An agent's mark is the vendor's own, in its colour where that reads: never on the accent fill, where it is drawn in the ink. */}
        <line.Icon className={cn("size-4", !lit && line.enabled && (line.danger ? "text-dp-danger" : "text-dp-text-2"))} {...(lit && line.Icon.displayName?.startsWith("AgentMark") ? { tone: "ink" } : {})} />
        {line.opens && line.enabled && !line.more && (
          <ICONS.opensLevel aria-hidden data-radial-opens className={cn("absolute top-0.5 -right-4 size-3", lit ? "text-dp-on-accent" : "text-dp-text-3")} />
        )}
      </span>
      {line.marked && <Check aria-hidden data-radial-marked className="absolute top-1 right-1 size-3" />}
      {/* One line, never wrapped: a name that outgrows the chip ends in an ellipsis, and the hub tells it whole. */}
      <span className="block max-w-full truncate text-center text-xs leading-4 font-medium">{line.short}</span>
    </button>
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
  /** The data attributes that say which place a chip is. */
  chipData: (place: number, line: RingLine) => Record<string, string | number>;
  /** What the keyboard and assistive technology do on a chip: live only, a preview has none. */
  onFocus?: (place: number) => void;
  onBlur?: (place: number) => void;
  onClick?: (place: number) => void;
}

/**
 * The dial and its chips, from the center: the round translucent disc, and a chip in each place (inside a level, in a
 * group of its own that grows from the center). The live ring draws it, and Settings > Menus draws the same one, static,
 * as the preview of a ring: what it holds is the only difference.
 */
export function RingDrawing({ lines, pointed, pressed = null, level = null, chipData, onFocus, onBlur, onClick }: RingDrawingProps) {
  const chips = lines.map((line, at) =>
    line ? (
      <Chip
        key={at}
        line={line}
        center={slotPosition(at, lines.length)}
        pop={popOffset(at, lines.length)}
        pointed={pointed === at}
        pressed={pressed === at}
        data={chipData(at, line)}
        expanded={line.opens && line.enabled ? false : undefined}
        onFocus={onFocus && (() => onFocus(at))}
        onBlur={onBlur && (() => onBlur(at))}
        onClick={onClick && (() => onClick(at))}
      />
    ) : null,
  );
  return (
    <>
      <div aria-hidden data-radial-dial className="dp-dial pointer-events-none absolute rounded-full border border-dp-line" style={{ left: -DIAL_RADIUS, top: -DIAL_RADIUS, width: 2 * DIAL_RADIUS, height: 2 * DIAL_RADIUS }} />
      {level ? (
        // A level takes the ring's place: its entries grow from the ring's center, a fade alone when motion is reduced, at once from the keyboard.
        <div
          key={level.key}
          role="group"
          aria-label={level.label}
          data-radial-arc
          // Read from how it opened, not from the keyboard of the moment: dropping `data-instant` later would replay the entrance.
          data-instant={level.instant ? "" : undefined}
          className="absolute top-0 left-0 animate-in fade-in-0 zoom-in-95 duration-(--dp-dur-fast) ease-(--dp-ease-out) motion-reduce:[--tw-enter-scale:1]"
        >
          {chips}
        </div>
      ) : (
        chips
      )}
    </>
  );
}

/** The ring of the right click: a round dial of chips around a hub. A chip with a level (More, Arrange, Other agent) swaps the dial's chips for its entries, and the hub goes back. */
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
  /** A click runs the place it points at, a gap and the slack around included; a chip with a level opens it; an empty place does nothing; past the dial, it closes. */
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
    // It opens at once, where the right click was: opened tens of times a day, and the wedge under a
    // sliding pointer must not move while the wheel grows.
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
        className="dp-dial-hub pointer-events-auto absolute grid -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-dp-line bg-dp-surface text-dp-text-2 transition-[color,background-color,scale] duration-(--dp-dur-fast) ease-(--dp-ease-out) hover:bg-dp-card hover:text-dp-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:ring-inset active:scale-[0.97] motion-reduce:transition-[color,background-color] motion-reduce:active:scale-100"
        style={{ left: 0, top: 0, width: 2 * HUB_RADIUS, height: 2 * HUB_RADIUS }}
      >
        <HubText pointed={pointed} level={arc?.label ?? null} />
      </button>
    </div>
  );
}

/**
 * What the hub says. At rest on the ring, a ×. At rest in a level, "‹ " and the level's name. With a chip pointed at: its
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
    // The full name of the chip pointed at, and why it cannot run (or its note: the saved layout).
    <span aria-hidden className="flex flex-col items-center gap-1 px-1 text-center">
      <span className={ink}>{pointed.label}</span>
      {second ? (
        <span className="line-clamp-2 text-xs text-balance text-dp-text-3">{sentence(second)}</span>
      ) : level !== null ? (
        <span className="line-clamp-2 text-xs text-balance text-dp-text-3">{level}</span>
      ) : null}
    </span>
  );
}

/** A reason on a line of its own starts with a capital ("nothing selected" → "Nothing selected"). */
function sentence(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
