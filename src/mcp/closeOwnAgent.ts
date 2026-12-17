import { agentChanged, type UndoOutcome } from "@/agents/agentChanges";
import { isClosedNode } from "@/agents/closedNode";
import { removeNodes, type NodeRemoval } from "@/agents/nodeRemoval";
import { sceneAccess } from "@/agents/sceneAccess";
import { reflowSpawnTreesOf } from "@/agents/spawnTree";
import { removeFromStoredScene } from "@/agents/terminals";
import { messages } from "@/i18n";
import { cardsLeft } from "@/kanban/carriedCards";
import { finishedTerminal, keptOpen, type OpenReason } from "@/mission/keptOpen";
import { missionMessages } from "@/mission/messages";
import { sameName } from "@/mission/mission";
import { closedByParent } from "@/mission/stalls";
import { missionOf, spawnedUnder } from "@/mission/store";
import { stopTerminal } from "@/nodes/terminal/registry";
import { isManagerNode, nodeNameOf, nodesStore, terminalOf } from "@/store/nodes";
import { isRunning, waitForExit } from "@/store/terminalStatus";
import { refused, said, type ToolResult } from "./agentTools";
import { editMessages } from "./editMessages";
import { isRefusal, reachable, reachOf, workspaceOf } from "./reach";

/**
 * close_agent of a parent (docs: plan "board and node tools"), in its own sub-agents: an agent, or a Fleet, closes the
 * terminals of the agents it opened with spawn_agent, and theirs, once they have reported or stopped
 * (`finishedTerminal`: nothing keeps one open that is at work, waiting, held by a dialog, moved on by a hand-over or
 * one the user is at). Never the user's agents (no spawn chain leads to them), a Fleet, a Manager or a mission's team
 * agent: their Manager's own close_agent (`./fleetTools.ts`) closes those. Its finished sub-agents go with it; one that
 * is not done stays open, named. The process is stopped and waited for first, as the mission's cleanups do
 * (`closeFinished`, `@/mission/leftovers`); the terminals leave the canvas in one step, on screen or stored; the user is
 * told once with an Undo that brings them back stopped, as a process cannot come back.
 */

const t = () => messages(editMessages).close;
const nodes = () => nodesStore.getState().nodes;
const nameOf = (id: string) => nodeNameOf(nodes()[id]) || id;

/** A terminal of the mission machinery, not a parent's to close: a Manager, or an agent of a mission's team (a linked one too). */
function teamRole(id: string): "manager" | "team" | null {
  if (isManagerNode(id)) return "manager";
  for (const record of Object.values(nodes())) {
    const mission = missionOf(record);
    if (!mission) continue;
    if (mission.manager === id) return "manager";
    if (mission.members.some((member) => member.nodeId === id)) return "team";
  }
  return null;
}

interface Sub {
  id: string;
  name: string;
}

/** The terminals of the caller's workspace that its spawn_agent chain leads to: its sub-agents and theirs, closed ones included. */
function ownSubAgents(callerId: string, workspaceId: string): Sub[] {
  return spawnedUnder(callerId)
    .filter((id) => nodes()[id]?.workspaceId === workspaceId && terminalOf(nodes()[id]) !== undefined)
    .map((id) => ({ id, name: nameOf(id) }));
}

/** The sub-agent `raw` names, by id or by name; else why none. A name held by a closed one and an open one is the open one's. */
function named(mine: readonly Sub[], raw: unknown): Sub | string {
  const m = t();
  const wanted = typeof raw === "string" ? raw.trim() : "";
  const names = mine.filter((sub) => !isClosedNode(sub.id)).map((sub) => sub.name).join(", ");
  if (!wanted) return m.whom(names);
  const byId = mine.find((sub) => sub.id === wanted);
  if (byId) return byId;
  const found = mine.filter((sub) => sameName(sub.name, wanted));
  const open = found.filter((sub) => !isClosedNode(sub.id));
  const pick = open.length > 0 ? open : found;
  if (pick.length > 1) return m.ambiguous(wanted, pick.map((sub) => sub.id).join(", "));
  return pick[0] ?? m.notYours(wanted, names);
}

/**
 * Why close_agent leaves a terminal open for a caller: it is the caller itself; no spawn_agent chain of the caller's
 * leads to it (the user's agent, or another agent's); a mission's Manager or team agent; closed already; not done
 * (`notDone`), or kept open by what `keptOpen` says (`open`).
 */
export type CloseBlock = { why: "self" | "notYours" | "manager" | "team" | "gone" | "notDone" } | { why: "open"; open: OpenReason };

/**
 * close_agent's rule for the terminal `id` of the caller's workspace: null when the caller may close it (its own
 * sub-agent, or theirs, that reported or stopped and that nothing keeps open), else why not. delete_group
 * (`./nodeEdits.ts`) checks every terminal of a group against it before anything is stopped.
 */
export function closeBlock(callerId: string, workspaceId: string, id: string): CloseBlock | null {
  if (id === callerId) return { why: "self" };
  if (!ownSubAgents(callerId, workspaceId).some((sub) => sub.id === id)) return { why: "notYours" };
  return openFor(id);
}

/** The rule's part past the spawn chain, in close_agent's order: a mission's agent, closed already, not finished. */
function openFor(id: string): CloseBlock | null {
  const role = teamRole(id);
  if (role) return { why: role };
  if (isClosedNode(id)) return { why: "gone" };
  if (finishedTerminal(id)) return null;
  const open = keptOpen(id);
  return open ? { why: "open", open } : { why: "notDone" };
}

/** The Undo of a close: the terminals are back on the canvas, stopped, with their rows. */
function undoClose(workspaceId: string, removal: NodeRemoval): UndoOutcome {
  const restored = removal.restore();
  if (restored === "no-canvas") return { done: false, why: messages(editMessages).undo.canvasGone };
  // Off screen no canvas lays the sub-agents' tree out again as they come back (on screen its own onNodesAdded does).
  if (restored === "back" && sceneAccess(workspaceId)?.shown === false) reflowSpawnTreesOf(workspaceId, removal.ids);
  return { done: true };
}

/** The tool's spec: close_agent for an agent or a Fleet. The Manager has its own (`./fleetTools.ts`). */
export function closeOwnAgentSpec() {
  const m = t();
  return { name: "close_agent", description: m.description, inputSchema: { type: "object", properties: { agent: { type: "string", description: m.arg } }, required: ["agent"] } };
}

/** close_agent: the sub-agent `agent` of the caller closes, with its own finished sub-agents; everything else is refused, nothing closed. */
export async function closeOwnAgent(callerId: string, args: Record<string, unknown>): Promise<ToolResult> {
  const m = t();
  // Who it names and whether that one is done come first: no canvas is needed to say a sub-agent is not the caller's, or still at work.
  const workspaceId = workspaceOf(callerId);
  if (workspaceId === null) return refused(messages(editMessages).nodes.reach.gone);
  const target = named(ownSubAgents(callerId, workspaceId), args.agent);
  if (typeof target === "string") return refused(target);
  const { id, name } = target;
  // `named` found it among the caller's own sub-agents: the rest of the rule.
  const block = openFor(id);
  if (block) {
    switch (block.why) {
      case "manager":
        return refused(m.manager(name));
      case "team":
        return refused(m.team(name));
      case "open":
        return refused(m.open(name, messages(missionMessages).openWhy[block.open]));
      case "gone":
        return refused(m.gone(name));
      default:
        return refused(m.notDone(name));
    }
  }
  // Its own sub-agents and theirs that are done go with it (they share its folder); one that is not done stays open.
  const below = ownSubAgents(id, workspaceId).filter((sub) => !isClosedNode(sub.id));
  const going = below.filter((sub) => finishedTerminal(sub.id) && teamRole(sub.id) === null);
  const ids = [id, ...going.map((sub) => sub.id)];
  // Nothing is stopped that cannot leave the canvas: the caller's canvas is loaded, and the sub-agent stands on it.
  const reach = reachOf(callerId);
  if (isRefusal(reach)) return reach;
  if (!reachable(callerId, id)) return refused(m.gone(name));
  // Stopped, and waited for: a process tree holds its folder. Their stop is no crash to tell of.
  for (const closing of ids) {
    if (isRunning(closing)) nodesStore.getState().update(closing, { stoppedFinished: true });
    stopTerminal(closing);
  }
  await Promise.all(ids.map((closing) => waitForExit(closing)));
  // One that did not stop in time stays; its parent staying means nothing is closed.
  if (isRunning(id)) return refused(m.notStopped(name));
  const removing = ids.filter((closing) => !isRunning(closing) && !isClosedNode(closing));
  // Read before they go: a stopped one that never reported leaves its card in progress.
  const left = removing.map(cardsLeft).join("");
  // Its parent asked for this close: it needs no line that a sub-agent "was closed with no report".
  closedByParent(removing);
  const removal = removeNodes(workspaceId, removing);
  if (!removal) return refused(m.gone(name));
  // Off screen no canvas frees their terminals, nor takes their notes along, as the mission's own cleanups do (it does nothing on screen).
  removeFromStoredScene(workspaceId, new Set(removal.ids));
  const subAgents = removal.ids.filter((closed) => closed !== id).length;
  const actor = nodeNameOf(nodes()[callerId]) || messages(editMessages).someone;
  agentChanged({ agentId: callerId, workspaceId, nodeId: callerId, text: messages(editMessages).change.agentClosed(actor, name, subAgents), undo: () => undoClose(workspaceId, removal) });
  const stays = below.filter((sub) => !removal.ids.includes(sub.id)).map((sub) => sub.name);
  return said(m.closed(name, subAgents) + (stays.length > 0 ? m.stays(stays.join(", ")) : "") + left);
}
