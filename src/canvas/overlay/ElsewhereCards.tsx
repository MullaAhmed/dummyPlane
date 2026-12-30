import { useEffect, useMemo, useRef, type PointerEvent as ReactPointerEvent } from "react";
import { ArrowUpRight, Folder, PanelsTopLeft, X } from "lucide-react";
import { toast } from "sonner";
import { createStore, useStore } from "zustand";
import { AGENTS } from "@/agents/catalog";
import { useRowPill } from "@/agents/AgentRow";
import { endName } from "@/agents/elsewhere/link";
import { elsewhereLinksStore, moveElsewhereCard, removeElsewhereLink, restoreElsewhereLink, useElsewhereLinks, type ElsewhereLink, type SeenLink } from "@/agents/elsewhere/links";
import { placeOf, projectIdOf, standingOf, type Standing } from "@/agents/elsewhere/standing";
import { wireColor } from "@/agents/wires";
import { usePalette } from "@/app/theme";
import { Button } from "@/components/ui/button";
import { messages, useMessages } from "@/i18n";
import { useNativeKeyDown } from "@/lib/useNativeKeyDown";
import { cn } from "@/lib/utils";
import { farStore } from "@/nodes/far/farZoom";
import { wordInk } from "@/nodes/terminal/pill";
import { DOT_OF_TONE, StatusDot } from "@/nodes/terminal/StatusDot";
import { goToPlane } from "@/notifications/go";
import { HintedButton } from "@/shell/buttons";
import { useProjects } from "@/store/projects";
import { workspaceProjectsStore } from "@/store/workspaceProjects";
import { useWorkspaces } from "@/store/workspaces";
import { panToShow } from "../arrive";
import { canvasStore, useCanvas } from "../canvasStore";
import { useCanvasWheel } from "../canvasWheel";
import { isNodeHidden, type Rect, type SceneFrame } from "../groups";
import { canvasMessages } from "../messages";
import { CARD, curveBetween, curvePath, openLengths, placeCards, type CardToPlace, type Curve, type Point } from "./elsewherePlace";
import { SceneLayer } from "./layers";

/**
 * The agents of other canvases linked to one on this canvas (`@/agents/elsewhere`): each a dashed card beside it, at the
 * end of a dashed wire. They are drawn over the scene from the links themselves, never written to it: no node kind, no
 * element, so nothing counts them as agents, arranges them, or takes half of a link back with an undo. The same link is
 * drawn on the other agent's canvas, the other way round.
 */

/** The card the user is at (it has the keyboard), and the one they drag, where it is now. */
interface Hand {
  picked: string | null;
  dragged: { id: string; at: Point } | null;
}
const handStore = createStore<Hand>()(() => ({ picked: null, dragged: null }));

interface Shown extends SeenLink {
  host: Rect;
  box: Rect;
}

/** The outermost frame that holds the node, its group's group when that stands in one; its own box in none. */
function aroundOf(nodeId: string, host: Rect, frames: readonly SceneFrame[]): Rect {
  const frame = frames.find((f) => f.group && (f.memberIds.includes(nodeId) || f.deciderIds?.includes(nodeId)));
  return (frame?.nestOf ? frames.find((f) => f.id === frame.nestOf) : undefined) ?? frame ?? host;
}

const NONE: readonly Shown[] = [];

/** The cards of the canvas on screen, each where it stands. An agent folded away in its group shows none. */
function useShownCards(): readonly Shown[] {
  const links = useElsewhereLinks();
  const rects = useCanvas((s) => s.nodeRects);
  const frames = useCanvas((s) => s.frames);
  const dragged = useStore(handStore, (s) => s.dragged);
  const shown = useMemo(() => {
    const ends = links.flatMap((link) =>
      ([0, 1] as const).flatMap((i) => {
        const own = link.ends[i];
        const host = rects[own.nodeId];
        return host && !isNodeHidden(frames, own.nodeId) ? [{ link, own, peer: link.ends[1 - i], host }] : [];
      }),
    );
    if (ends.length === 0) return NONE;
    const cards = ends.map(({ link, own, host }): CardToPlace => ({ id: link.id, host, around: aroundOf(own.nodeId, host, frames), offset: link.offsets[own.nodeId] }));
    const at = placeCards(cards, Object.values(rects), frames);
    return ends.map((end): Shown => ({ ...end, box: { ...at[end.link.id], ...CARD } }));
  }, [links, rects, frames]);
  return useMemo(() => (dragged ? shown.map((one) => (one.link.id === dragged.id ? { ...one, box: { ...dragged.at, ...CARD } } : one)) : shown), [shown, dragged]);
}

/** Takes the link away from both canvases, and offers it back: it is no step of either canvas's undo. */
function unlink({ link, peer }: SeenLink) {
  const whole = elsewhereLinksStore.getState().links.find((one: ElsewhereLink) => one.id === link.id);
  if (!whole || !removeElsewhereLink(link.id)) return;
  const t = messages(canvasMessages).elsewhere;
  toast.success(t.unlinked(endName(peer)), { action: { label: t.undo, onClick: () => restoreElsewhereLink(whole) } });
}

const isDelete = (event: { key: string; ctrlKey: boolean; metaKey: boolean; altKey: boolean }) => (event.key === "Delete" || event.key === "Backspace") && !event.ctrlKey && !event.metaKey && !event.altKey;

/**
 * The cards, over the nodes and under Excalidraw's text editor and panels, as the group labels are (./GroupLabels.tsx).
 * With a drawing tool or the hand, they let the pointer through, as an inactive node's controls do.
 */
export function ElsewhereCards() {
  const cards = useShownCards();
  const selecting = useCanvas((s) => s.view.tool === "selection" && s.view.mode !== "reading");
  const nodes = useCanvas((s) => s.nodeRects);
  // The user just linked here: on a full canvas the nearest free place may be out of view, and nothing would seem to happen.
  const fresh = useStore(elsewhereLinksStore, (s) => s.fresh);
  const made = cards.find(({ link }) => link.id === fresh)?.box;
  useEffect(() => {
    if (!made) return;
    elsewhereLinksStore.setState({ fresh: null });
    panToShow(made);
  }, [made]);
  if (cards.length === 0) return null;
  const boxes = Object.values(nodes);
  return (
    <div data-elsewhere-cards className="pointer-events-none absolute inset-0 z-[3] overflow-hidden">
      <SceneLayer>
        {/* Where a press takes the wire: its card has the keyboard then, and Delete takes the link away. */}
        <svg aria-hidden className="absolute top-0 left-0 size-px overflow-visible">
          {selecting &&
            cards.map(({ link, host, box }) => (
              <path
                key={link.id}
                data-elsewhere-grab={link.id}
                d={openLengths(curveBetween(host, box), boxes)}
                className="cursor-pointer fill-none stroke-transparent"
                // The layer lets the pointer through; its line alone takes it, not the ground its curve holds.
                style={{ pointerEvents: "stroke" }}
                strokeWidth={16}
                onPointerDown={(e) => {
                  e.preventDefault();
                  document.getElementById(cardId(link.id))?.focus({ preventScroll: true });
                }}
              />
            ))}
        </svg>
        {cards.map((card) => (
          <ElsewhereCard key={card.link.id} card={card} selecting={selecting} />
        ))}
      </SceneLayer>
    </div>
  );
}

/** Their wires, over Excalidraw's scene canvas and under the nodes, as the messages' lights are (./WireActivity.tsx). */
export function ElsewhereWires() {
  const cards = useShownCards();
  const palette = usePalette();
  const picked = useStore(handStore, (s) => s.picked);
  const at = useCanvas((s) => s.activeNode ?? (s.view.selectedIds.length === 1 ? s.view.selectedIds[0] : null));
  if (cards.length === 0) return null;
  return (
    <div aria-hidden data-elsewhere-wires className="pointer-events-none absolute inset-0 overflow-hidden" style={{ zIndex: 1 }}>
      <SceneLayer>
        <svg className="absolute top-0 left-0 size-px overflow-visible">
          {cards.map(({ link, own, host, box }) => (
            <Wire key={link.id} id={link.id} curve={curveBetween(host, box)} lit={picked === link.id || at === own.nodeId} color={wireColor(palette)} />
          ))}
        </svg>
      </SceneLayer>
    </div>
  );
}

/** Faint at rest, as every wire; in the accent while the user is at its agent or its card. */
function Wire({ id, curve, lit, color }: { id: string; curve: Curve; lit: boolean; color: string }) {
  const ink = lit ? "var(--dp-accent)" : color;
  return (
    <g data-elsewhere-wire={id} data-lit={lit || undefined}>
      <path d={curvePath(curve)} fill="none" stroke={ink} strokeWidth={lit ? 3 : 2} strokeDasharray="10 9" strokeLinecap="round" />
      {[curve.from, curve.to].map((end, i) => (
        <circle key={i} cx={end.x} cy={end.y} r={4} fill={ink} />
      ))}
    </g>
  );
}

const cardId = (linkId: string) => `dp-elsewhere-${linkId}`;

/** How far a press moves before it drags the card, in screen pixels. */
const DRAG_FROM = 4;

function ElsewhereCard({ card, selecting }: { card: Shown; selecting: boolean }) {
  const t = useMessages(canvasMessages).elsewhere;
  const { link, own, peer, host, box } = card;
  // What its standing and its place are read from: each change of them draws the card again.
  useStore(elsewhereLinksStore, (s) => s.gone);
  useProjects((s) => s.projects);
  useWorkspaces((s) => s.workspaces);
  useStore(workspaceProjectsStore, (s) => s.projectOf);
  const pill = useRowPill(peer.nodeId);
  const far = useStore(farStore, (s) => s.far);
  const step = useStore(farStore, (s) => s.step);
  const picked = useStore(handStore, (s) => s.picked === link.id);
  const root = useRef<HTMLDivElement>(null);
  const press = useRef<{ x: number; y: number; from: Point; moved: boolean } | null>(null);
  useCanvasWheel(root);
  // Its keys are its own: Delete on the canvas would take what is selected there.
  useNativeKeyDown(root, (event) => {
    if (event.target !== root.current) return;
    if (event.key === "Escape") root.current?.blur();
    else if (isDelete(event)) unlink(card);
  });

  const standing = standingOf(peer, own);
  const place = placeOf(peer, own);
  const name = endName(peer);
  const placeName = place.name || (place.kind === "tab" ? t.tab : t.project);
  const word = standing in t.words ? t.words[standing as keyof typeof t.words] : (pill?.label ?? "");
  const tone = standing in t.words || !pill ? null : pill.tone;
  const hint: string | undefined = t.hints[standing as Exclude<Standing, "live" | "asleep" | "starting">];
  const PlaceIcon = place.kind === "tab" ? PanelsTopLeft : Folder;
  const { Icon } = AGENTS[peer.agent];

  const down = (e: ReactPointerEvent) => {
    if (e.button !== 0 || (e.target as Element).closest("button")) return;
    root.current?.setPointerCapture?.(e.pointerId);
    press.current = { x: e.clientX, y: e.clientY, from: { x: box.x, y: box.y }, moved: false };
  };
  const move = (e: ReactPointerEvent) => {
    const held = press.current;
    if (!held) return;
    const [dx, dy] = [e.clientX - held.x, e.clientY - held.y];
    if (!held.moved && Math.hypot(dx, dy) < DRAG_FROM) return;
    held.moved = true;
    const { zoom } = canvasStore.getState().view;
    handStore.setState({ dragged: { id: link.id, at: { x: held.from.x + dx / zoom, y: held.from.y + dy / zoom } } });
  };
  const up = (keep: boolean) => {
    const { dragged } = handStore.getState();
    const held = press.current;
    press.current = null;
    if (!held?.moved) return;
    if (keep && dragged?.id === link.id) moveElsewhereCard(link.id, own.nodeId, { dx: dragged.at.x - host.x, dy: dragged.at.y - host.y });
    handStore.setState({ dragged: null });
  };

  return (
    <div
      ref={root}
      id={cardId(link.id)}
      data-elsewhere-card={link.id}
      data-standing={standing}
      role="group"
      tabIndex={0}
      aria-label={t.card(name, place.name)}
      onFocus={() => handStore.setState({ picked: link.id })}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) handStore.setState((s) => (s.picked === link.id ? { picked: null } : s));
      }}
      onPointerDown={down}
      onPointerMove={move}
      onPointerUp={() => up(true)}
      onPointerCancel={() => up(false)}
      className={cn("dp-glass-strong absolute flex flex-col overflow-hidden rounded-xl border-dashed p-2 text-(length:--text-ui) outline-none", picked ? "border-dp-accent" : "border-dp-text-3", selecting && "pointer-events-auto")}
      style={{ left: box.x, top: box.y, width: box.width, height: box.height }}
    >
      {far ? (
        // Too small to read: its name and its place, written at the screen's size, as a node's card is from afar.
        <div className="origin-top-left" style={{ width: `${step * 100}%`, height: `${step * 100}%`, transform: `scale(${1 / step})` }}>
          <div className="flex h-full flex-col justify-center gap-0.5">
            <p className="flex min-w-0 items-center gap-1.5 text-sm font-semibold text-dp-text">
              <StatusDot state={tone ? DOT_OF_TONE[tone] : "stopped"} label={word} />
              <span className="truncate">{name}</span>
            </p>
            <p className="truncate text-xs text-dp-text-2">{placeName}</p>
          </div>
        </div>
      ) : (
        <>
          <div className="flex h-7 shrink-0 items-center gap-2 pl-1 text-xs text-dp-text-2">
            <PlaceIcon aria-hidden className="size-3.5 shrink-0" />
            <span className="min-w-0 truncate" title={placeName}>
              {placeName}
            </span>
            <span className="ml-auto shrink-0">{t.badge}</span>
            <HintedButton variant="ghost" size="icon-xs" aria-label={t.unlinkNamed(name)} hint={t.unlinkNamed(name)} hintSide="top" onClick={() => unlink(card)} className="text-dp-text-2 hover:text-dp-text">
              <X />
            </HintedButton>
          </div>
          <div className="flex h-7 shrink-0 items-center gap-2 px-1">
            <StatusDot state={tone ? DOT_OF_TONE[tone] : "stopped"} />
            <span className="min-w-0 truncate font-medium text-dp-text">{name}</span>
            <Icon aria-hidden className="size-3.5 shrink-0" />
            <span data-elsewhere-word className={cn("ml-auto shrink-0 text-xs text-dp-text-2", tone && wordInk(tone))}>
              {word}
            </span>
          </div>
          <Exchange link={link} own={endName(own)} peer={name} ownId={own.nodeId} hint={hint} />
          <div className="mt-1.5 flex shrink-0 gap-1">
            {standing !== "projectGone" && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="gap-1.5 px-2 font-normal"
                onClick={() =>
                  void goToPlane({ projectId: projectIdOf(peer), workspaceId: peer.workspaceId, nodeId: peer.nodeId }, name).catch((error: unknown) => console.warn("linked agent not reached", error))
                }
              >
                <ArrowUpRight aria-hidden />
                {place.kind === "tab" ? t.openTab : t.openProject}
              </Button>
            )}
            <Button type="button" variant="ghost" size="sm" className="ml-auto px-2 font-normal text-dp-text-2 hover:text-dp-text" onClick={() => unlink(card)}>
              {t.unlink}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

/** The last messages the two exchanged, the newest last; above them, why none reaches the other now. */
function Exchange({ link, own, peer, ownId, hint }: { link: ElsewhereLink; own: string; peer: string; ownId: string; hint?: string }) {
  const t = useMessages(canvasMessages).elsewhere;
  // Two lines each: the hint takes the place of one.
  const last = link.messages.slice(hint ? -1 : -2);
  return (
    <div data-elsewhere-messages className="mt-1 flex min-h-0 flex-1 flex-col overflow-hidden rounded-md bg-dp-field px-2 py-1.5 text-xs leading-4 text-dp-text-2">
      {hint && (
        <p data-elsewhere-hint className="mb-1 text-dp-text">
          {hint}
        </p>
      )}
      {last.map((message, i) => (
        <div key={`${message.at}:${message.from}`} className="shrink-0">
          <p className="truncate text-dp-text">{message.from === ownId ? t.exchange(own, peer) : t.exchange(peer, own)}</p>
          {/* The newest has the line left over. */}
          <p className={i === last.length - 1 ? "line-clamp-2 break-words" : "truncate"} title={message.text}>
            {message.text}
          </p>
        </div>
      ))}
      {last.length === 0 && !hint && <p>{t.noMessages}</p>}
    </div>
  );
}
