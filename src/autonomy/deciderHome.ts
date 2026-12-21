import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { groupInfoOf } from "@/canvas/groups";
import { heldOf } from "@/canvas/nests";
import { nodeKindOf } from "@/canvas/nodeElement";
import type { NodeRecord } from "@/store/nodes";
import { isAutonomousRecord } from "./roles";

/**
 * Where a workspace's Decider stands: in the group of the autonomous agents it answers for, so it reads as theirs
 * (2026-12-17, the user: "the Decider needs to be part of the group"). A frame's child as any terminal is, it moves,
 * folds and is arranged with the group; it is never one of the group's workers (`@/canvas/groups` `memberIds` leaves it
 * out), and closing the group sets it free where it stands rather than closing it.
 *
 * The rule: the group holding the most of its autonomous agents. A tie keeps it where it stands, else goes to the
 * group of the agent that needed it first, else to the first such group on the canvas. None of them in a group: it
 * stays where it is, beside them. Never a folded group (joining one would unfold the user's fold), a group of groups
 * (it takes no agent of its own) nor a mission's group (it closes with its mission). It is placed when it opens, and
 * moved when what it answers for changes (an agent switched to Autonomous or off, the Decider opened, an agent closed)
 * or those agents' groups do (`./decider` createDeciderHomeWatch). The user's hand wins: one they dragged into a group
 * or out of one, or took out by "Remove from group", stays there (`withPutByHand`).
 */

/**
 * `customData` of a Decider whose group the user chose by hand: the frame it stood in then, null for none. It holds
 * only while the Decider still stands in that frame: an undo of the drag, or a later change of its group, ends it.
 */
const PUT = "deciderPut";
export const withPutByHand = (element: ExcalidrawElement): Record<string, unknown> => ({ ...element.customData, [PUT]: { in: element.frameId ?? null } });
export const isPutByHand = (element: ExcalidrawElement): boolean => {
  const put = element.customData?.[PUT] as { in?: string | null } | undefined;
  return put !== undefined && put.in === (element.frameId ?? null);
};

/** The groups the autonomous agents stand in, and which are folded, as one line: what the Decider's place follows. */
export function agentGroupsOf(elements: readonly ExcalidrawElement[], nodes: Readonly<Record<string, NodeRecord>>): string {
  const folded = new Set(elements.filter((e) => !e.isDeleted && groupInfoOf(e)?.folded).map((e) => e.id));
  return elements
    .filter((e) => !e.isDeleted && nodeKindOf(e) === "terminal" && isAutonomousRecord(nodes[e.id]))
    .map((e) => `${e.id}:${e.frameId ?? ""}${e.frameId && folded.has(e.frameId) ? "-" : ""}`)
    .sort()
    .join(" ");
}

export interface HomeOptions {
  /** The agent that needed the Decider first: the tie-breaker when no group holds it yet. */
  besideId?: string;
  /** The groups a mission keeps for its team (`@/agents/agentLinks` `missionGroups`). */
  missionGroups: ReadonlySet<string>;
}

/**
 * The group frame the Decider `deciderId` belongs in, by the rule above, or null when none holds an autonomous agent.
 * `deciderId` may be absent from `elements`: where a Decider about to open belongs.
 */
export function deciderHomeOf(elements: readonly ExcalidrawElement[], nodes: Readonly<Record<string, NodeRecord>>, deciderId: string | null, options: HomeOptions): string | null {
  const live = elements.filter((e) => !e.isDeleted);
  const groups = live.filter((e) => {
    const info = groupInfoOf(e);
    return info !== null && !info.folded && heldOf(e).length === 0 && !options.missionGroups.has(e.id);
  });
  if (groups.length === 0) return null;
  const counts = new Map<string, number>();
  for (const e of live) {
    if (!e.frameId || nodeKindOf(e) !== "terminal" || !isAutonomousRecord(nodes[e.id])) continue;
    counts.set(e.frameId, (counts.get(e.frameId) ?? 0) + 1);
  }
  const most = Math.max(0, ...groups.map((g) => counts.get(g.id) ?? 0));
  if (most === 0) return null;
  const best = groups.filter((g) => counts.get(g.id) === most).map((g) => g.id);
  const at = (id: string | null | undefined) => (id ? live.find((e) => e.id === id)?.frameId : undefined);
  const standing = at(deciderId);
  if (standing && best.includes(standing)) return standing;
  const beside = at(options.besideId);
  if (beside && best.includes(beside)) return beside;
  return best[0];
}

/**
 * Moves the Decider into its group (`deciderHomeOf`), leaving the one it stood in, through the paths a link and "Leave
 * the group" take (`withMemberJoined`, `withMemberLeft`): the frame grown to hold it, what it then covers moved out of
 * its way. The same array when nothing changes: no group to go to (it stays where it stands, in a group or not), it
 * stands in it already, or the group cannot take it as it stands.
 */
export function withDeciderHomed(
  elements: readonly ExcalidrawElement[],
  nodes: Readonly<Record<string, NodeRecord>>,
  deciderId: string,
  options: HomeOptions,
  moves: { joined: (elements: readonly ExcalidrawElement[], groupId: string, nodeId: string) => readonly ExcalidrawElement[] | null; left: (elements: readonly ExcalidrawElement[], nodeId: string) => readonly ExcalidrawElement[] | null },
): readonly ExcalidrawElement[] {
  const decider = elements.find((e) => e.id === deciderId && !e.isDeleted);
  if (!decider || isPutByHand(decider)) return elements;
  const home = deciderHomeOf(elements, nodes, deciderId, options);
  if (!home || decider.frameId === home) return elements;
  const standsInFrame = decider.frameId ? elements.some((e) => e.id === decider.frameId && !e.isDeleted) : false;
  const freed = standsInFrame ? moves.left(elements, deciderId) : elements;
  if (!freed) return elements;
  return moves.joined(freed, home, deciderId) ?? elements;
}
