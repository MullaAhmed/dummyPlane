import { useEffect, useState, type MouseEvent, type PointerEvent } from "react";
import { Check, X } from "lucide-react";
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
import { aimAt, HIT_RADIUS, HUB_RADIUS, OUTER_RADIUS, placeAt, POP, popOffset, slotPosition, wedgePath } from "./gesture";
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

/** Half the side of a wedge's box: the wheel, the pointed wedge's move and its hairline. */
const BOX = OUTER_RADIUS + POP + 2;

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
  /** The wedge's outline, centered on the ring's center. */
  path: string;
  /** Where its icon and name sit, and where it moves when pointed at. */
  label: Point;
  pop: Point;
  /** Half the side of its box. */
  box: number;
  pointed: boolean;
  pressed: boolean;
  /** Data attributes that say which wedge it is. */
  data: Record<string, string | number>;
  /** A wedge with a level: whether it is open. */
  expanded?: boolean;
  onFocus: () => void;
  onBlur: () => void;
  onClick: () => void;
}

/**
 * One command of the wheel or of a level. A real button, for the keyboard and assistive
 * technology, but not for the mouse: the hit areas above it take the pointer, so the wedge
 * pointed at may move out without its edge flickering. The one marked among its level's (the saved
 * layout, the default agent) carries a tick by its icon, as its list ticks it, and says so in the hub.
 */
function Wedge({ line, path, label, pop, box, pointed, pressed, data, expanded, onFocus, onBlur, onClick }: WedgeProps) {
  const lit = pointed && line.enabled;
  return (
    // A raw button, not shadcn's: the wedge is drawn by its path, and Button's box, border and hover would fight it.
    <button
      type="button"
      // Only the arrows reach a wedge: Tab closes the ring (install.ts), and assistive technology can still focus one.
      tabIndex={-1}
      {...data}
      aria-label={line.label}
      aria-disabled={!line.enabled}
      aria-description={line.reason ?? line.note ?? undefined}
      aria-expanded={expanded}
      className={cn(
        "group pointer-events-none absolute outline-none transition-[translate,scale] duration-(--dp-dur-fast) ease-(--dp-ease-out) motion-reduce:transition-none [[data-keyboard]_&]:transition-none",
        // Pressed, it sinks back toward the hub: with the mouse (the hit circle tells), or held from the keyboard.
        pressed && lit && "scale-[0.97] motion-reduce:scale-100",
        line.enabled && "active:scale-[0.97] motion-reduce:active:scale-100",
      )}
      style={{ left: -box, top: -box, width: 2 * box, height: 2 * box, translate: lit ? `${pop.x}px ${pop.y}px` : undefined }}
      onPointerDown={keepKeyboard}
      // Only the keyboard focuses a wedge (the pointer's press keeps the focus where it was).
      onFocus={onFocus}
      onBlur={onBlur}
      onClick={() => line.enabled && onClick()}
    >
      <svg aria-hidden viewBox={`${-box} ${-box} ${2 * box} ${2 * box}`} className="absolute inset-0 size-full">
        <path
          d={path}
          className={cn(
            "stroke-1 transition-[fill,stroke] duration-(--dp-dur-fast) ease-(--dp-ease-out) group-focus-visible:stroke-2 group-focus-visible:stroke-dp-accent [[data-keyboard]_&]:transition-none",
            !pointed && "fill-dp-surface stroke-dp-line",
            // Its hairline in the ink written on it: the ground's color, unseen on the canvas, but the edge that keeps
            // its shape over a terminal, whose color the accent nearly is in the light palette.
            lit && (line.danger ? "fill-dp-danger stroke-dp-on-accent" : "fill-dp-accent stroke-dp-on-accent"),
            // Pointed but unable to run: a surface step, never the fill that means "this runs".
            pointed && !line.enabled && "fill-dp-card stroke-dp-line",
          )}
        />
      </svg>
      <span
        className={cn(
          "absolute flex -translate-x-1/2 -translate-y-1/2 flex-col items-center gap-1 transition-colors duration-(--dp-dur-fast) ease-(--dp-ease-out) [[data-keyboard]_&]:transition-none",
          lit ? "text-dp-on-accent" : "text-dp-text",
          !line.enabled && "opacity-50",
        )}
        style={{ left: box + label.x, top: box + label.y }}
      >
        <span className="relative">
          <line.Icon className={cn("size-4", !lit && (line.danger ? "text-dp-danger" : "text-dp-text-2"))} />
          {line.marked && <Check aria-hidden data-radial-marked className="absolute top-0 -right-3.5 size-3" />}
        </span>
        {/* A name longer than any of today's wraps rather than crossing the wedge's edge. */}
        <span className="block w-max max-w-18 text-center text-xs leading-4 font-medium text-balance">{line.short}</span>
      </span>
    </button>
  );
}

/** The ring of the right click: a wheel of wedges around a hub. A wedge with a level (More, Arrange, Other agent) swaps the wheel's wedges for its entries, and the hub goes back. */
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
  const chips = lines.map((line, at) =>
    line ? (
      <Wedge
        key={at}
        line={line}
        path={wedgePath(at, lines.length)}
        label={slotPosition(at, lines.length)}
        pop={popOffset(at, lines.length)}
        box={BOX}
        pointed={place === at}
        pressed={pressed === at}
        data={arc ? { "data-radial-item": at } : { "data-radial-slot": at, ...(line.more ? { "data-radial-more": "" } : {}) }}
        expanded={line.opens ? false : undefined}
        onFocus={() => (arc ? pointItemByKeyboard(at) : updateRadial({ hovered: at, keyboard: true }))}
        onBlur={() => {
          const now = radialStore.getState().ring;
          if (now?.arc ? now.item === at : now?.hovered === at) updateRadial(now?.arc ? { item: null } : { hovered: null });
        }}
        // A click here is the keyboard's or assistive technology's (the pointer's is the hit circle's): a level it opens is the keyboard's.
        onClick={() => chooseSlot(at, { keyboard: true })}
      />
    ) : null,
  );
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
      {arc ? (
        // A level takes the ring's place: its entries grow from the ring's center, a fade alone when motion is reduced, at once from the keyboard.
        <div
          key={arcKey(arc)}
          role="group"
          aria-label={arc.label}
          data-radial-arc
          // Read from how it opened, not from the keyboard of the moment: dropping `data-instant` later would replay the entrance.
          data-instant={ring.arcInstant ? "" : undefined}
          className="absolute top-0 left-0 animate-in fade-in-0 zoom-in-95 duration-(--dp-dur-fast) ease-(--dp-ease-out) motion-reduce:[--tw-enter-scale:1]"
        >
          {chips}
        </div>
      ) : (
        chips
      )}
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
        className="pointer-events-auto absolute grid -translate-x-1/2 -translate-y-1/2 place-items-center rounded-full border border-dp-line bg-dp-surface text-dp-text-2 transition-[color,background-color,scale] duration-(--dp-dur-fast) ease-(--dp-ease-out) hover:bg-dp-card hover:text-dp-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-dp-accent/70 focus-visible:ring-inset active:scale-[0.97] motion-reduce:transition-[color,background-color] motion-reduce:active:scale-100"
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
