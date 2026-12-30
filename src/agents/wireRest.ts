import type { ExcalidrawArrowElement, ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { foldedAwayNodeIds } from "@/canvas/groups";
import { nodeKindOf } from "@/canvas/nodeElement";
import { foldedInOf } from "@/canvas/strips";
import { anchorsOf } from "./attachments";
import { familiesOf, hangsUnder, makerOf, type Family } from "./familyLayout";
import { liveNodes, type IsDownRoot, type ParentOf } from "./spawnLayout";
import { isDeciderWire, isSpawnWire, isTalkWire, isWire, wireFlagsOf, withWireFlags, withWiresHidden } from "./wires";

/**
 * Which wires of a family's group are not drawn (`withWiresHidden`, ./wires.ts): those that say what another line says
 * already. Nineteen wires joined nine sub-agents in the user's group of 2026-12-17, eight of them to one board that their
 * parent was wired to as well.
 *
 * The talk wires between two agents of the family are not drawn at rest either: they are drawn over the scene for the
 * agent picked. Two agents of one group reach each other with or without one. One that leaves the family is drawn.
 *
 * Nor are the wires to agents folded in a strip, but for one: they all end there (`intoStrips`). Nor any wire to a node a
 * folded group keeps off the screen, from inside the group or outside it: it comes back when the group opens.
 *
 * All of it whatever layout the group's own Arrange gave it: who is linked to whom is the same in a grid, a row or a tree
 * (the user, 2026-12-20, on every hidden line drawn again by an Arrange). Only the trunk is the family's own layout's.
 *
 * A wire is a permission too (a board's cards, who messages whom): none is deleted nor left undone here, and every tool
 * reads them as before. What is hidden is hidden only while the line that stands for it is there: a board the parent is
 * not wired to, linked to its sub-agent by hand, keeps its line.
 */

/** A live wire between two live ends. */
interface Joined {
  wire: ExcalidrawElement;
  start: string;
  end: string;
}

function joinedWires(elements: readonly ExcalidrawElement[], live: ReadonlyMap<string, ExcalidrawElement>): Joined[] {
  return elements.flatMap((e) => {
    if (e.isDeleted || e.type !== "arrow" || !isWire(e)) return [];
    const { startBinding, endBinding } = e as ExcalidrawArrowElement;
    if (!startBinding || !endBinding || !live.has(startBinding.elementId) || !live.has(endBinding.elementId)) return [];
    return [{ wire: e, start: startBinding.elementId, end: endBinding.elementId }];
  });
}

/**
 * `elements` with the wires a family's group does not show at rest not drawn, and every other one drawn; and no wire left on a
 * family's trunk whose two ends are no longer of one family (its group arranged in another layout, ungrouped), the line to
 * what an agent made straight down to it where it stands under it. Who
 * spawned whom is the nodes' (`parentOf`). The scene itself when that is so already.
 */
export function wiresAtRest<T extends ExcalidrawElement>(elements: readonly T[], parentOf: ParentOf, isDownRoot: IsDownRoot): readonly T[] {
  if (!elements.some((e) => !e.isDeleted && e.type === "arrow" && isWire(e))) return elements;
  const all = familiesOf(elements, parentOf, isDownRoot, true);
  // Laid out as one (./familyLayout.ts): the trunk and the lines straight down are that layout's.
  const families = all.filter((family) => !family.arranged);
  const live = liveNodes(elements);
  const strips = new Map([...live.values()].flatMap((e) => (foldedInOf(e) ? [[e.id, foldedInOf(e)!.of] as const] : [])));
  const wires = joinedWires(elements, live);
  const hidden = new Set(all.flatMap((family) => repeatedLinks(family, wires, live)));
  const homes = new Map(families.flatMap((family, i) => [...family.ids].map((id) => [id, i] as const)));
  // Who messaged whom inside a family is drawn at rest too, not only while one of the two is picked (the user, 2026-12-18:
  // "i want self agent links to be always visible not only on click"). Into a strip, one line stands for them (`intoStrips`).
  const away = foldedAwayNodeIds(elements);
  const asleep = (id: string) => away.has(id);
  for (const { wire, start, end } of wires) if (asleep(start) || asleep(end)) hidden.add(wire.id);
  for (const id of intoStrips(wires, strips, hidden)) hidden.add(id);
  // Down to what stands under its parent, drawn so from the start: the wire is added once the node has its place.
  const anchorOf = families.length > 0 ? anchorsOf(elements) : null;
  const parentOver = (id: string): string | null => {
    const e = live.get(id)!;
    for (const family of families) {
      const agent = family.ids.has(id) ? null : makerOf(e, family, anchorOf!);
      if (agent && (family.children[agent]?.length ?? 0) > 0 && !strips.has(agent)) return agent;
    }
    return null;
  };
  // And to what was linked to it by hand and stands there.
  const hangs = (id: string, agent: string) => !strips.has(agent) && families.some((family) => family.ids.has(agent) && hangsUnder(live.get(id)!, live.get(agent)!, family));
  const reflagged = new Map<string, { trunk: boolean; under: boolean }>();
  for (const { wire, start, end } of wires) {
    if (asleep(start) || asleep(end)) continue;
    const { trunk = false, under = false } = wireFlagsOf(wire);
    const flags = {
      trunk: trunk && homes.get(start) !== undefined && homes.get(start) === homes.get(end),
      under: families.length > 0 && (parentOver(end) === start || parentOver(start) === end || hangs(end, start) || hangs(start, end)),
    };
    if (flags.trunk !== trunk || flags.under !== under) reflagged.set(wire.id, flags);
  }
  const routed =
    reflagged.size === 0
      ? elements
      : elements.map((e) =>
          reflagged.has(e.id)
            ? ({ ...e, customData: withWireFlags(e, { ...wireFlagsOf(e), ...reflagged.get(e.id)! }), version: e.version + 1, versionNonce: Math.floor(Math.random() * 2 ** 31), updated: Date.now() } as T)
            : e,
        );
  return withWiresHidden(routed, hidden);
}

/**
 * The wires that end in a strip (@/canvas/strips) beside another that is drawn there: all of them run to the same place.
 * One stands for its sub-agents, the parent's own when it has one; one for each other thing joined to them. And those
 * that join two agents folded in it, which go nowhere.
 */
function intoStrips(wires: readonly Joined[], strips: ReadonlyMap<string, string>, hidden: ReadonlySet<string>): string[] {
  if (strips.size === 0) return [];
  const out: string[] = [];
  const drawn = new Set<string>();
  const first = (w: Joined) => Number(strips.get(w.end) !== w.start);
  for (const { wire, start, end } of [...wires].sort((a, b) => first(a) - first(b))) {
    const [from, to] = [strips.get(start), strips.get(end)];
    if ((from === undefined && to === undefined) || hidden.has(wire.id)) continue;
    const key = isSpawnWire(wire) && to !== undefined ? `opened ${to}` : `${isTalkWire(wire) ? "talk" : isDeciderWire(wire) ? "decider" : "link"} ${from ?? start} ${to ?? end}`;
    if (from === to || drawn.has(key)) out.push(wire.id);
    drawn.add(key);
  }
  return out;
}

/**
 * The links of a family's sub-agents to a board, or to the Decider, that one of their spawners in the family has too:
 * the parent's line stands for them, and the card a sub-agent carries is named in its header. Not its link to a board it
 * opened itself, which stands beside it.
 */
function repeatedLinks(family: Family, wires: readonly Joined[], live: ReadonlyMap<string, ExcalidrawElement>): string[] {
  const parentIn = new Map(Object.entries(family.children).flatMap(([id, kids]) => kids.map((kid) => [kid, id] as const)));
  /** The link's kind and its two ends, the agent's first; null for a wire that is no such link. */
  const linkOf = ({ wire, start, end }: Joined): { key: string; agent: string; wire: ExcalidrawElement } | null => {
    if (isDeciderWire(wire)) return { key: `decider ${start}`, agent: end, wire };
    if (isSpawnWire(wire) || isTalkWire(wire)) return null;
    const board = [start, end].find((id) => nodeKindOf(live.get(id)!) === "kanban");
    return board ? { key: `board ${board}`, agent: board === start ? end : start, wire } : null;
  };
  const links = wires.flatMap((w) => linkOf(w) ?? []);
  const has = new Set(links.map(({ key, agent }) => `${key} ${agent}`));
  return links
    .filter(({ key, agent }) => {
      if (!family.ids.has(agent) || agent === family.rootId) return false;
      const other = live.get(key.slice(key.indexOf(" ") + 1));
      if (other?.customData?.attachedTo === agent) return false;
      for (let up = parentIn.get(agent); up !== undefined; up = parentIn.get(up)) if (has.has(`${key} ${up}`)) return true;
      return false;
    })
    .map(({ wire }) => wire.id);
}
