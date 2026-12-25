import { Fragment, useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from "react";
import { Folder, PanelsTopLeft, Search } from "lucide-react";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { toast } from "sonner";
import { toastError } from "@/lib/errorToast";
import { canvasStore, useCanvas } from "@/canvas/canvasStore";
import type { SceneFrame } from "@/canvas/groups";
import { Input } from "@/components/ui/input";
import { findTerminalAt } from "@/canvas/hitTest";
import { nodeKindOf } from "@/canvas/nodeElement";
import { messages, useMessages } from "@/i18n";
import { cn } from "@/lib/utils";
import { placeBeside, recentPress, type Box } from "@/lib/nearPress";
import { wordInk } from "@/nodes/terminal/pill";
import { DOT_OF_TONE, StatusDot } from "@/nodes/terminal/StatusDot";
import { FLOAT_INSET, TOP_ROW_HEIGHT } from "@/shell/layout";
import { isManagerNode, nodesStore, terminalOf, useNodes } from "@/store/nodes";
import { uiStore, useUi } from "@/store/ui";
import { linkAgents, linkableAgent } from "./agentLinks";
import { useRowPill } from "./AgentRow";
import { boardLinkable, linkAgentToBoard } from "./boardLinks";
import { useFarPlaces, type FarPlace } from "./elsewhere/farPlaces";
import { linkElsewhere } from "./elsewhere/link";
import { linkAgentToItem } from "./itemLinks";
import { drawingAt, LINKABLE_NODES, linkableNodeAt } from "./linkTargets";
import { noteLinkOf } from "@/nodes/note/link";
import { AGENTS } from "./catalog";
import { agentsMessages } from "./messages";
import type { LinkOutcome } from "./linkGroup";
import { finishButtonAt, forwardWheel } from "./linkOverlay";
import { handOffWithheld } from "./missionTeam";
import { linkFleet } from "@/fleet/fleets";
import { clientRectOf, sceneOf } from "./placement";
import type { Point } from "./terminals";
import { workLine } from "./workLine";
import { agentLinksOf, boardAt, boardLinksOf, fleetsOf, joiningWire, linkTargetAt, fleetAt, NO_LINKS, type Links } from "./wires";

/** What the link mode can wire, as the list under its hint names it. */
interface Candidate {
  id: string;
  name: string;
  kind: "agent" | "group" | "fleet" | "board" | "output" | "file" | "git" | "note";
  /** Already wired: picking it again would add nothing. */
  linked: boolean;
  /** Where it is on the scene, to order the list as the canvas reads and to outline the one picked. */
  rect: { x: number; y: number; width: number; height: number };
}

/** A row of the list: a target of this canvas, or an agent of another (`./elsewhere`), linked by a card in place of a wire. */
type Option = Pick<Candidate, "id" | "name" | "kind" | "linked"> & { far?: FarPlace };

const folded = (text: string) => text.toLocaleLowerCase();

/** The rows a search keeps: by the target's name, its CLI's, or its tab's or project's. */
function optionsFor(here: readonly Candidate[], places: readonly FarPlace[], query: string): Option[] {
  const wanted = folded(query.trim());
  const has = (text: string | undefined) => wanted === "" || (text !== undefined && folded(text).includes(wanted));
  const cliOf = (id: string) => {
    const payload = terminalOf(nodesStore.getState().nodes[id]);
    return payload && AGENTS[payload.agent].label;
  };
  return [
    ...here.filter((c) => has(c.name) || has(cliOf(c.id))),
    ...places.flatMap((far) => far.agents.filter((a) => has(a.name) || has(far.name) || has(AGENTS[a.agent].label)).map((a): Option => ({ id: a.id, name: a.name, kind: "agent", linked: a.linked, far }))),
  ];
}

const live = (e: ExcalidrawElement) => !e.isDeleted;

function agentName(id: string): string {
  const payload = terminalOf(nodesStore.getState().nodes[id]);
  return payload ? payload.name || AGENTS[payload.agent].label : id;
}

/**
 * An agent's click on a Fleet: the wire the Fleet's own "+ Link" draws. It never fails silently: a click that adds
 * nothing says why, and so does one that gives the agent less than the user expects (hand_off, a mission's team).
 */
function linkAgentToFleet(agentId: string, fleetId: string, already: boolean) {
  const l = messages(agentsMessages).link;
  const fleet = fleetName(fleetId);
  if (already) return void toast.info(l.fleetAlready(fleet));
  // `=== false`: nothing written (its canvas was never read, no wire to add).
  if (linkFleet(fleetId, agentId) === false) return void toastError(l.fleetNotLinked(fleet), { next: l.fleetNotLinkedNext });
  const withheld = handOffWithheld(agentId, fleetId);
  if (withheld === "team") toast.info(l.fleetTeam(agentName(agentId), fleet), { description: l.fleetTeamNext });
  else if (withheld) toast.info(l.fleetSubagent(agentName(agentId), fleet), { description: l.fleetSubagentNext });
}

/** Most characters of a note's first line that names it in the list. */
const NOTE_NAME = 40;

/** What names an output, a file, a git node or a quick note in the list and the notices. */
function itemName(id: string): string {
  const record = nodesStore.getState().nodes[id];
  const l = messages(agentsMessages).link;
  if (record?.kind === "output") return record.payload.title || l.kinds.output;
  if (record?.kind === "file") return record.payload.path.split(/[\\/]/).pop() || record.payload.path;
  if (record?.kind === "note") {
    const line = record.payload.text.split("\n")[0].trim();
    return line ? (line.length > NOTE_NAME ? `${line.slice(0, NOTE_NAME - 1)}…` : line) : l.kinds.note;
  }
  return l.kinds.git;
}

/** What the notices call a node or a drawing: an agent's name, a board's, an item's; "the drawing" for a drawing. */
function nodeName(id: string): string {
  const record = nodesStore.getState().nodes[id];
  if (record?.kind === "kanban") return boardName(id);
  if (record?.kind === "terminal" || record?.kind === "fleet") return agentName(id);
  if (record) return itemName(id);
  const element = canvasStore.getState().api?.getSceneElements().find((e) => e.id === id);
  return element && nodeKindOf(element) === "git" ? itemName(id) : messages(agentsMessages).link.drawing;
}

/**
 * Two agents, or an agent and what it takes along, linked but not grouped (./linkGroup.ts): the notice says why, so the
 * link never looks half done. A drawing kept apart is not linked at all (no wire joins one): it stays where it is.
 */
function tellNotGrouped(toId: string, outcome: LinkOutcome | null) {
  if (outcome?.kind !== "notGrouped") return;
  const l = messages(agentsMessages).link;
  const why = l.whyNotGrouped;
  const text =
    outcome.reason === "otherGroups"
      ? why.otherGroups(...outcome.groups)
      : outcome.reason === "inTheWay"
        ? why.inTheWay
        : outcome.reason === "missionBoard"
          ? why.missionBoard(nodeName(outcome.board))
          : outcome.reason === "missionGroup"
            ? why.missionGroup(outcome.group)
            : why[outcome.reason](nodeName(outcome.agent));
  const drawing = nodesStore.getState().nodes[toId] === undefined && nodeName(toId) === l.drawing;
  toast.info(drawing ? l.notTaken : l.notGrouped, { description: text.startsWith(l.drawing) ? `${text.charAt(0).toUpperCase()}${text.slice(1)}` : text });
}

/** Where the link mode started: an agent's foot, a Fleet's "+ Link", or a Kanban board's menu. */
type Origin = "agent" | "fleet" | "board";

/** A board's title; one without says its cards and, synced, its repository, which tell two apart. */
function boardName(id: string): string {
  const record = nodesStore.getState().nodes[id];
  if (record?.kind !== "kanban") return id;
  return record.payload.title?.trim() || messages(agentsMessages).link.boardName(Object.keys(record.payload.cards).length, record.payload.github?.repo);
}

function fleetName(id: string): string {
  const record = nodesStore.getState().nodes[id];
  return record?.kind === "fleet" ? record.payload.name : id;
}

/**
 * The targets a click could designate, the same rules as `targetAt`. From a fleet: every group,
 * and every terminal outside one (a grouped terminal designates its group), and the Kanban boards.
 * From an agent: the fleets, the other agents that take instructions (not itself, not a plain shell)
 * and the boards. From a board: the agents that take instructions, and the fleets (`boardLinkable`).
 */
function candidatesFor(linking: string, origin: Origin, elements: readonly ExcalidrawElement[], frames: readonly SceneFrame[], links: Readonly<Record<string, Links>>): Candidate[] {
  const list: Candidate[] = [];
  const boards = origin === "board" ? [] : boardLinksOf(elements, linking);
  if (origin === "board") {
    for (const e of elements) {
      if (!live(e) || !boardLinkable(e.id)) continue;
      const kind = nodeKindOf(e) === "fleet" ? "fleet" : "agent";
      list.push({ id: e.id, name: kind === "fleet" ? fleetName(e.id) : agentName(e.id), kind, linked: boardLinksOf(elements, e.id).includes(linking), rect: e });
    }
  } else if (origin === "fleet") {
    const wired = links[linking] ?? NO_LINKS;
    // A group of groups links no Fleet (src/agents/nests.ts): its groups are offered, each.
    for (const frame of frames) {
      if (frame.group && !frame.nest) list.push({ id: frame.id, name: frame.name, kind: "group", linked: wired.groupIds.includes(frame.id), rect: frame });
    }
    for (const e of elements) {
      if (!live(e) || nodeKindOf(e) !== "terminal" || frames.some((f) => f.group && f.memberIds.includes(e.id))) continue;
      list.push({ id: e.id, name: agentName(e.id), kind: "agent", linked: wired.nodeIds.includes(e.id), rect: e });
    }
    for (const e of elements) if (live(e) && nodeKindOf(e) === "kanban") list.push({ id: e.id, name: boardName(e.id), kind: "board", linked: boards.includes(e.id), rect: e });
  } else {
    const commanding = fleetsOf(linking, links, frames);
    const peers = agentLinksOf(elements, linking).map((l) => l.peerId);
    for (const e of elements) {
      if (!live(e)) continue;
      const kind = nodeKindOf(e);
      if (kind === "fleet") list.push({ id: e.id, name: fleetName(e.id), kind: "fleet", linked: commanding.includes(e.id), rect: e });
      else if (kind === "terminal" && e.id !== linking && linkableAgent(e.id)) list.push({ id: e.id, name: agentName(e.id), kind: "agent", linked: peers.includes(e.id), rect: e });
      else if (kind === "kanban" && boardLinkable(linking)) list.push({ id: e.id, name: boardName(e.id), kind: "board", linked: boards.includes(e.id), rect: e });
      // What goes with the agent once linked (./itemLinks.ts): an output, a file, a git node it is wired to, a quick note beside it.
      else if (kind && LINKABLE_NODES.includes(kind) && !e.locked && linkableAgent(linking)) {
        const linked = kind === "note" ? noteLinkOf(e)?.of === linking : joiningWire(elements, linking, e.id) !== null;
        list.push({ id: e.id, name: itemName(e.id), kind: kind as Candidate["kind"], linked, rect: e });
      }
    }
  }
  // As the canvas reads: top to bottom, then left to right.
  return list.sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x);
}

/**
 * The Link button of the node that is linking: where the keyboard goes back when the mode ends from the list. A board
 * starts it from its menu, which has no "Link" of its own to go back to: the menu's button.
 */
function linkToggleOf(id: string): HTMLElement | null {
  const toggle = [...document.querySelectorAll<HTMLElement>("[data-link-toggle]")].find((b) => b.dataset.linkToggle === id);
  return toggle ?? [...document.querySelectorAll<HTMLElement>("[data-board-menu]")].find((b) => b.dataset.boardMenu === id) ?? null;
}

/**
 * "Link": each click wires a group or a terminal; Escape or a click in the void ends it.
 * Started from an agent's foot, it runs the other way: a click on a fleet wires the agent to it,
 * the same wire as from the fleet's end; a click on another agent links the two (agents/agentLinks.ts).
 * Either way the mode ends.
 *
 * The keyboard does the same through the list under the hint (WCAG 2.1.1): it takes the focus,
 * the arrows (and Tab) move through the targets, outlined on the canvas, Enter links, Escape ends.
 *
 * From an agent's foot the list goes past this canvas: Here, then Elsewhere, the agents of the project's other tabs and
 * of the other projects that take a message now (./elsewhere). One search, which has the keyboard, narrows both.
 */
export function LinkMode() {
  const t = useMessages(agentsMessages);
  const linking = useUi((s) => s.linking);
  const origin = useNodes((s): Origin => {
    const kind = linking ? s.nodes[linking]?.kind : undefined;
    return kind === "terminal" ? "agent" : kind === "kanban" ? "board" : "fleet";
  });
  const view = useCanvas((s) => s.view);
  const frames = useCanvas((s) => s.frames);
  const links = useCanvas((s) => s.links);
  const [pointer, setPointer] = useState<Point | null>(null);
  // The target the keyboard is on (-1: none yet, the list itself has the focus).
  const [active, setActive] = useState(-1);
  const list = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const picker = useRef<HTMLDivElement>(null);
  // What had the keyboard before the list took it.
  const before = useRef<HTMLElement | null>(null);
  // Beside the button that started the mode (lib/nearPress.ts), following it as the view pans and zooms.
  const panel = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  // Where it started from when it has no button of its own on screen: a menu's item ("Link a Fleet").
  const from = useRef<Box | null>(null);
  const ids = useId();

  const elements = linking ? (canvasStore.getState().api?.getSceneElements() ?? []) : [];
  const here = linking ? candidatesFor(linking, origin, elements, frames, links) : [];
  // An agent alone reaches past its canvas: not a plain shell, a Decider nor a mission's Manager.
  const reachesOut = linking !== null && origin === "agent" && linkableAgent(linking) && !isManagerNode(linking);
  const places = useFarPlaces(reachesOut ? linking : null);
  const [query, setQuery] = useState("");
  const candidates: Option[] = reachesOut ? optionsFor(here, places, query) : here;
  const hasCandidates = here.length > 0 || reachesOut;

  /** The keyboard goes back to the linker's own Link button, else to what had it, when the list had it. */
  const giveBackFocus = () => {
    if (!linking || !picker.current?.contains(document.activeElement)) return;
    const back = linkToggleOf(linking) ?? (before.current?.isConnected ? before.current : null);
    back?.focus();
  };

  useLayoutEffect(() => {
    from.current = linking ? (recentPress()?.box ?? null) : null;
  }, [linking]);

  useLayoutEffect(() => {
    if (!linking) return setPlace(null);
    const update = () => {
      const box = panel.current;
      const anchor = linkToggleOf(linking)?.getBoundingClientRect() ?? from.current;
      if (!box || !anchor) return setPlace(null);
      const next = placeBeside(anchor, { width: box.offsetWidth, height: box.offsetHeight }, { width: window.innerWidth, height: window.innerHeight });
      setPlace((now) => (now?.left === next.left && now.top === next.top ? now : next));
    };
    update();
    // The node moves with the view a frame later.
    const frame = requestAnimationFrame(update);
    window.addEventListener("resize", update);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("resize", update);
    };
  }, [linking, view, candidates.length]);

  useEffect(() => {
    setActive(-1);
    setQuery("");
    if (!linking || !hasCandidates) return;
    before.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    (search.current ?? list.current)?.focus();
    // Only when the mode starts: a wire added from the list keeps the focus where it is.
  }, [linking]);

  useEffect(() => {
    if (!linking) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (!e.shiftKey) giveBackFocus();
      uiStore.getState().setLinking(null);
    };
    // Captured: the Link button keeps the focus after its click, and the foot it sits in stops every key
    // on its way up (useNativeKeyDown), so Escape would never bubble here.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [linking]);

  if (!linking) return null;
  const targetAt = (client: Point) => {
    const point = sceneOf(client, view);
    // From a fleet: a board, else a group or a terminal.
    if (origin === "fleet") return boardAt(elements, point) ?? linkTargetAt(elements, frames, point);
    // From an agent or a board: a fleet, else (an agent) a board, else another agent (itself and a plain shell designate nothing).
    const fleet = fleetAt(elements, point);
    if (fleet) return fleet;
    if (origin === "agent" && boardLinkable(linking)) {
      const board = boardAt(elements, point);
      if (board) return board;
    }
    // From an agent, an output, a file, a git node or a quick note goes with it (./itemLinks.ts).
    const items = origin === "agent" && linkableAgent(linking);
    const item = items ? linkableNodeAt(elements, point) : null;
    if (item) return item;
    const terminal = findTerminalAt(elements, point.x, point.y);
    // Else a drawing, whole: a text, a shape, an image.
    if (!terminal) return items ? drawingAt(elements, point) : null;
    if (terminal.id === linking) return null;
    return (origin === "board" ? boardLinkable(terminal.id) : linkableAgent(terminal.id)) ? terminal.id : null;
  };
  const hovered = pointer ? targetAt(pointer) : null;
  const picked = candidates[active];
  // The pointer's target, else the one the keyboard is on.
  const outlined = hovered ?? picked?.id ?? null;
  const rect = outlined ? (frames.find((f) => f.id === outlined) ?? elements.find((e) => e.id === outlined)) : undefined;

  const link = (target: string) => {
    const element = elements.find((e) => e.id === target);
    const kind = element ? nodeKindOf(element) : null;
    // From a board, a click wires the agent or the Fleet clicked to it; an agent and a board make a group, as two agents do.
    if (origin === "board") tellNotGrouped(linking, linkAgentToBoard(target, linking));
    else if (kind === "kanban") tellNotGrouped(target, linkAgentToBoard(linking, target));
    else if (origin === "fleet") return linkFleet(linking, target);
    else if (kind === "terminal") tellNotGrouped(target, linkAgents(linking, target));
    // A fleet that already commands the agent, through its group too, gets no second wire: and the click says so.
    else if (kind === "fleet") linkAgentToFleet(linking, target, fleetsOf(linking, links, frames).includes(target));
    // Anything else goes with the agent: an output, a file, a git node, a quick note, a drawing.
    else tellNotGrouped(target, linkAgentToItem(linking, target));
    // A fleet keeps linking, one click each; from an agent or a board the mode ends.
    if (origin !== "fleet") uiStore.getState().setLinking(null);
  };

  /** A target picked in the list: wired; from an agent the mode ends, and the keyboard goes back to its Link. */
  const pick = (candidate: Option | undefined) => {
    if (!candidate || candidate.linked) return;
    if (origin !== "fleet") giveBackFocus();
    if (!candidate.far) return link(candidate.id);
    // On another canvas: no wire reaches it, a card stands for it beside this one.
    if (!linkElsewhere(linking, candidate.id)) toastError(t.link.elsewhereFailed(candidate.name), { next: t.link.elsewhereFailedNext });
    uiStore.getState().setLinking(null);
  };

  const move = (to: number) => {
    const count = candidates.length;
    if (count === 0) return;
    const next = ((to % count) + count) % count;
    setActive(next);
    document.getElementById(`${ids}-${next}`)?.scrollIntoView?.({ block: "nearest" });
  };

  const onListKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const last = candidates.length - 1;
    const keys: Record<string, () => void> = {
      ArrowDown: () => move(active + 1),
      ArrowUp: () => move(active < 0 ? last : active - 1),
      Home: () => move(0),
      End: () => move(last),
      // The mode covers the canvas: Tab walks the targets rather than leaving them.
      Tab: () => move(e.shiftKey ? (active < 0 ? last : active - 1) : active + 1),
      Enter: () => pick(picked),
      " ": () => pick(picked),
    };
    const run = keys[e.key];
    // In the search, the space and the ends of the line are the text's.
    if (e.target === search.current && (e.key === " " || e.key === "Home" || e.key === "End")) return;
    if (!run || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    run();
  };

  const hintId = `${ids}-hint`;
  return (
    <>
      <div
        // Starts under the bars: the title bar's buttons and drag area keep working while placing or linking.
        className="fixed inset-x-0 bottom-0 z-40 cursor-crosshair"
        style={{ top: TOP_ROW_HEIGHT }}
        onPointerMove={(e) => setPointer({ x: e.clientX, y: e.clientY })}
        onWheel={forwardWheel}
        onContextMenu={(e) => {
          e.preventDefault();
          uiStore.getState().setLinking(null);
        }}
        onClick={(e) => {
          // The layer covers the linker's own "Done": the click goes on to it. Another node's Link is
          // only a place on that node: from an agent's end, the fleet's "+ Link" designates it.
          const finish = finishButtonAt(e.clientX, e.clientY);
          if (finish && finish.getAttribute("data-link-toggle") === linking) return finish.click();
          const target = targetAt({ x: e.clientX, y: e.clientY });
          if (target) link(target);
          else uiStore.getState().setLinking(null);
        }}
      >
        {rect && (
          <div
            className="pointer-events-none fixed rounded-lg border-2 border-dashed border-dp-accent/80 bg-dp-accent/5"
            style={clientRectOf(rect, view)}
          />
        )}
      </div>
      {/* Beside the layer, not in it: a click in the list is no click on the canvas. The hint lets the pointer through, as before. */}
      <div
        ref={panel}
        data-link-targets
        className={cn("dp-glass-strong dp-float pointer-events-none fixed z-40 rounded-lg p-1 text-xs text-dp-text-2", reachesOut ? "w-80" : "w-72")}
        // With nothing to stand beside, under the tabs, in the middle.
        style={place ?? { top: TOP_ROW_HEIGHT + FLOAT_INSET, left: "50%", translate: "-50%" }}
      >
        <p id={hintId} className="px-2 py-1">
          {origin === "agent" ? t.link.agentHint : origin === "board" ? t.link.boardHint : t.link.hint}
        </p>
        {hasCandidates && (
          <div ref={picker} onKeyDown={onListKey} onPointerEnter={() => setPointer(null)} className="pointer-events-auto">
            {reachesOut && (
              <div className="relative mt-1">
                <Search aria-hidden className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-dp-text-3" />
                <Input
                  ref={search}
                  // Text, not "search": its own clear button, and an Escape that empties it, are not this list's.
                  type="text"
                  role="combobox"
                  aria-expanded
                  aria-controls={`${ids}-list`}
                  aria-activedescendant={picked ? `${ids}-${active}` : undefined}
                  value={query}
                  aria-label={t.link.search}
                  placeholder={t.link.search}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    // What the search found first is what Enter links.
                    setActive(e.target.value.trim() === "" ? -1 : 0);
                  }}
                  className="h-8 pl-7 text-(length:--text-ui) md:text-(length:--text-ui)"
                />
              </div>
            )}
            <div
              ref={list}
              id={`${ids}-list`}
              role="listbox"
              tabIndex={reachesOut ? -1 : 0}
              aria-labelledby={hintId}
              aria-activedescendant={picked ? `${ids}-${active}` : undefined}
              className={cn("overflow-y-auto rounded-md outline-none", reachesOut ? "mt-1 max-h-96" : "max-h-64", active < 0 && "focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-dp-accent/70")}
            >
              {candidates.map((candidate, index) => (
                <Fragment key={candidate.id}>
                  {reachesOut && headOf(candidate, candidates[index - 1])}
                  <TargetRow
                    id={`${ids}-${index}`}
                    option={candidate}
                    rich={reachesOut}
                    active={index === active}
                    onPoint={() => index !== active && setActive(index)}
                    onPick={() => pick(candidate)}
                  />
                </Fragment>
              ))}
              {reachesOut && query.trim() !== "" && candidates.length === 0 && <p className="px-2 py-3">{t.link.noMatch}</p>}
            </div>
            {/* Nobody elsewhere: it says when there is. */}
            {reachesOut && query.trim() === "" && places.length === 0 && (
              <>
                <ListHead rule={candidates.length > 0}>{t.link.elsewhere}</ListHead>
                <p className="px-2 pb-1.5">{t.link.noneElsewhere}</p>
              </>
            )}
          </div>
        )}
      </div>
    </>
  );
}

/** The heads above a row that starts a part of the list: Here or Elsewhere, and elsewhere its tab or project. */
function headOf(option: Option, before: Option | undefined): ReactNode {
  const t = messages(agentsMessages).link;
  const { far } = option;
  if (!far) return before ? null : <ListHead>{t.here}</ListHead>;
  const PlaceIcon = far.kind === "tab" ? PanelsTopLeft : Folder;
  return (
    <>
      {!before?.far && <ListHead rule={before !== undefined}>{t.elsewhere}</ListHead>}
      {before?.far?.id !== far.id && (
        <p data-link-place={far.id} className="flex h-7 items-center gap-2 px-2 font-medium text-dp-text">
          <PlaceIcon aria-hidden className="size-3.5 shrink-0 text-dp-text-2" />
          <span className="truncate">{far.name}</span>
        </p>
      )}
    </>
  );
}

function ListHead({ rule = false, children }: { rule?: boolean; children: ReactNode }) {
  return <p className={cn("px-2 pt-2 pb-1 font-medium text-dp-text-2", rule && "mt-1 border-t border-dp-line")}>{children}</p>;
}

/** A target: its name and what it is. From an agent's foot (`rich`), another agent reads as in the Agents panel: its dot, its mark, its state's word. */
function TargetRow({ id, option, rich, active, onPoint, onPick }: { id: string; option: Option; rich: boolean; active: boolean; onPoint: () => void; onPick: () => void }) {
  const t = useMessages(agentsMessages).link;
  const pill = useRowPill(option.id);
  const payload = terminalOf(nodesStore.getState().nodes[option.id]);
  const agent = rich && option.kind === "agent" && pill && payload ? { pill, Icon: AGENTS[payload.agent].Icon } : null;
  const work = agent && payload ? workLine(payload) : "";
  return (
    // The fill and the ring snap: the arrows move them.
    <div
      id={id}
      role="option"
      aria-selected={active}
      aria-disabled={option.linked || undefined}
      data-active={active || undefined}
      onPointerMove={onPoint}
      onClick={onPick}
      className={cn(
        "flex min-h-8 cursor-default items-center gap-2 rounded-md px-2 text-(length:--text-ui) text-dp-text-2 data-active:bg-dp-hover data-active:text-dp-text data-active:ring-1 data-active:ring-dp-accent/70 data-active:ring-inset",
        option.far && "pl-7",
      )}
    >
      {agent && <StatusDot state={DOT_OF_TONE[agent.pill.tone]} />}
      <span className={cn("truncate", agent ? "text-dp-text" : "min-w-0 flex-1", agent && (work ? "max-w-[60%] shrink-0" : "min-w-0"))}>{option.name}</span>
      {agent && <agent.Icon aria-hidden className="size-3.5 shrink-0" />}
      {work && <span className="min-w-0 truncate text-dp-text-3">{work}</span>}
      <span className={cn("ml-auto shrink-0 text-xs", agent && !option.linked ? cn("text-dp-text-2", wordInk(agent.pill.tone)) : "text-dp-text-3")}>
        {option.linked ? t.linked : (agent?.pill.label ?? t.kinds[option.kind])}
      </span>
    </div>
  );
}
