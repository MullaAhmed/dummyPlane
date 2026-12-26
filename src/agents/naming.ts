import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { canvasStore } from "@/canvas/canvasStore";
import { framesOf } from "@/canvas/framesOf";
import { framesFromScene, groupInfoOf, groupPantheons } from "@/canvas/groups";
import { nodeKindOf } from "@/canvas/nodeElement";
import { cachedElements } from "@/canvas/sceneCache";
import { nodesStore } from "@/store/nodes";
import { projectIdOf, workspaceOf, workspacesBeside } from "@/store/places";
import { isOnScreen, screenProjectId } from "@/store/screen";
import { workspacesStore } from "@/store/workspaces";
import { knownNodes } from "./canvasAgents";
import { nextName, nextPantheon, pantheonById, pantheonOfNames } from "./names";

/**
 * Names a new agent of `workspaceId` must not take: those of the terminals of every workspace of its project, and of
 * the members of the project's missions under way. Two agents of one project are told apart by their names alone (a
 * report, a `message_agent`, an `@`), whichever canvas each is on. A closed terminal's node stays in memory for
 * Ctrl+Z, its element marked deleted: its name is free again. One not on the scene yet is being created: its name is
 * taken. A mission member keeps its name while the mission runs, closed or not: its branch is named after it.
 */
export function namesInWorkspace(workspaceId: string): string[] {
  const inProject = new Set(workspacesBeside(workspaceId).map((w) => w.id));
  inProject.add(workspaceId);
  // What is on screen is the canvas's own; the other workspaces' scenes are the cache's (nothing of one never read).
  const { api } = canvasStore.getState();
  const closed = new Set((api?.getSceneElementsIncludingDeleted() ?? []).filter((e) => e.isDeleted).map((e) => e.id));
  for (const id of inProject) {
    if (api && isOnScreen(id)) continue;
    for (const element of cachedElements(id) ?? []) if (element.isDeleted) closed.add(element.id);
  }
  // Of a project not on screen, the canvases not read yet have agents too: their rows name them.
  const nodes = projectIdOf(workspaceId) === screenProjectId() ? nodesStore.getState().nodes : knownNodes();
  return Object.entries(nodes).flatMap(([id, node]) => {
    if (!inProject.has(node.workspaceId)) return [];
    if (node.kind === "terminal") return node.payload.name && !closed.has(id) ? [node.payload.name] : [];
    const mission = node.kind === "fleet" ? node.payload.mission : undefined;
    return mission && (mission.state === "lancement" || mission.state === "en_cours") ? mission.members.map((m) => m.name) : [];
  });
}

/** The pantheon of the agents outside groups; it avoids those of the canvas's groups. */
function outsidePantheon(workspaceId: string): Promise<string> {
  return workspacesStore.getState().ensurePantheon(workspaceId, groupPantheons(framesOf(workspaceId)));
}

/**
 * The name of an agent about to be created: from its
 * group's pantheon, or from the workspace's pantheon outside groups.
 */
export async function nameForNewAgent(workspaceId: string, groupPantheon?: string): Promise<string> {
  const pantheon = groupPantheon ?? (await outsidePantheon(workspaceId));
  return nextName(pantheon, namesInWorkspace(workspaceId));
}

/**
 * The pantheon of a new group. Made round agents that already have names (`memberIds`: a selection, a link, an agent's
 * create_group, a spawner's family), the set most of their names come from, the first one's on a tie: the group is
 * titled after it and the agents who join it later are named from it, so a group of Thor and Hulk is "Marvel", never
 * another set's name. Otherwise (new agents, or none of them named from a set), the first set neither the groups nor
 * the agents outside them use. The groups are the canvas's, or those of `elements` when given: the scene of a
 * workspace that may not be the one on screen (an agent's create_group, `@/mcp/nodeEdits`).
 */
export function pantheonForNewGroup(workspaceId: string, elements?: readonly ExcalidrawElement[], memberIds: readonly string[] = []): string {
  const nodes = nodesStore.getState().nodes;
  const names = memberIds.flatMap((id) => {
    const node = nodes[id];
    return node?.kind === "terminal" && node.payload.name ? [node.payload.name] : [];
  });
  const theirs = pantheonOfNames(names);
  if (theirs) return theirs;
  return nextPantheon([workspaceOf(workspaceId)?.pantheon, ...groupPantheons(elements ? framesFromScene(elements) : framesOf(workspaceId))]);
}

/** Names the terminals saved before names existed, in scene order. */
export async function assignMissingNames(workspaceId: string, orderedIds: readonly string[]): Promise<void> {
  const unnamed = () => {
    const nodes = nodesStore.getState().nodes;
    return orderedIds.filter((id) => nodes[id]?.kind === "terminal" && !nodes[id].payload.name);
  };
  if (unnamed().length === 0) return;
  const pantheon = await outsidePantheon(workspaceId);
  // Read again after the wait: a concurrent pass (StrictMode runs effects twice)
  // may have named some of them already.
  const taken = namesInWorkspace(workspaceId);
  for (const id of unnamed()) {
    const name = nextName(pantheon, taken);
    taken.push(name);
    nodesStore.getState().update(id, { name });
  }
}

/**
 * Groups copied whole (Ctrl+D, copy-paste) arrive with the pantheon of the
 * original: two groups would share their names. The copy, a group frame all of
 * whose agents are copies while another frame has the same pantheon, gets a
 * pantheon of its own; frame id → pantheon.
 */
export function pantheonsForCopiedGroups(
  elements: readonly ExcalidrawElement[],
  copyIds: ReadonlySet<string>,
  workspacePantheon: string | null | undefined,
): Map<string, string> {
  const live = elements.filter((e) => !e.isDeleted);
  const groups = live.filter((e) => groupInfoOf(e) !== null);
  const used = [workspacePantheon, ...groups.map((g) => groupInfoOf(g)?.pantheon)];
  const remapped = new Map<string, string>();
  // An old mythology and the set it reads as are one: they would hand out the same names.
  const setOf = (frame: ExcalidrawElement) => pantheonById(groupInfoOf(frame)?.pantheon).id;
  for (const group of groups) {
    const pantheon = setOf(group);
    const members = live.filter((e) => e.frameId === group.id && nodeKindOf(e) === "terminal");
    const allCopies = members.length > 0 && members.every((m) => copyIds.has(m.id));
    const sharedWithOther = groups.some((other) => other.id !== group.id && setOf(other) === pantheon);
    if (!allCopies || !sharedWithOther) continue;
    const next = nextPantheon(used);
    used.push(next);
    remapped.set(group.id, next);
  }
  return remapped;
}

/** The agents a new group is named after, the rest counted ("Cyborg, Robin & 2 more"). */
const NAMED_IN_TITLE = 3;

/**
 * A new group's name from the agents it is born with ("Cyborg & Robin"), set once: the app never renames a group after
 * it. Null when none of `memberIds` is a named agent.
 */
export function nameAfterAgents(memberIds: readonly string[]): string | null {
  const nodes = nodesStore.getState().nodes;
  const names = memberIds.flatMap((id) => {
    const node = nodes[id];
    return node?.kind === "terminal" && node.payload.name ? [node.payload.name] : [];
  });
  if (names.length < 2) return names[0] ?? null;
  if (names.length > NAMED_IN_TITLE) return `${names.slice(0, 2).join(", ")} & ${names.length - 2} more`;
  return `${names.slice(0, -1).join(", ")} & ${names[names.length - 1]}`;
}
