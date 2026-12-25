import { chatOf } from "@/engine/chatStore";
import { engineLink } from "@/engine/link";
import { chatPhase } from "@/engine/reducer";
import { loopsStore } from "@/loops/live";
import { missionOf } from "@/mission/store";
import { unsentChangedWithin } from "@/nodes/terminal/draft";
import { agentActivityStore } from "@/store/agentActivity";
import { nodeNameOf, nodesStore, sessionOf } from "@/store/nodes";
import { subagentsStore } from "@/store/subagents";
import { isAlive, terminalStatusStore } from "@/store/terminalStatus";
import { agentStateIn, missionWorks } from "./agentState";
import { nothingBehind } from "./closeFinished";

/** What closing a canvas would stop, by name: what its question says. All empty, nothing is under way there. */
export interface Stopping {
  /** Agents at work. */
  working: string[];
  /** Agents that asked the person something: the question is withdrawn. */
  waiting: string[];
  /** Agents at rest with something of theirs still running, or that may be. */
  behind: string[];
  /** Terminals whose prompt holds words not sent: only a chat's are kept. */
  typed: string[];
  /** Plain shells: nobody can tell what runs in them. */
  consoles: string[];
  missions: string[];
  loops: string[];
}

export const nothingStops = (stopping: Stopping): boolean => Object.values(stopping).every((names: string[]) => names.length === 0);

/** The nodes of a canvas that are on it: one deleted keeps its record for an Undo. */
export function nodesOn(workspaceId: string): string[] {
  const { nodes, isClosed } = nodesStore.getState();
  return Object.keys(nodes).filter((id) => nodes[id].workspaceId === workspaceId && !isClosed(id));
}

/** The running loops that type into an agent of `nodeIds`. */
export function loopsInto(nodeIds: readonly string[]) {
  const { loops, runtime } = loopsStore.getState();
  return loops.filter((loop) => runtime[loop.id]?.running === true && loop.targets.some((id) => nodeIds.includes(id)));
}

/**
 * Reads what closing canvas `workspaceId` would stop. What an agent at rest left running is asked of the engine, a few
 * seconds at most (`nothingBehind`); what it does not say counts as "may still run".
 */
export async function stopsWith(workspaceId: string): Promise<Stopping> {
  const { nodes } = nodesStore.getState();
  const { statuses } = terminalStatusStore.getState();
  const { activities } = agentActivityStore.getState();
  const ids = nodesOn(workspaceId);
  const stopping: Stopping = { working: [], waiting: [], behind: [], typed: [], consoles: [], missions: [], loops: loopsInto(ids).map((loop) => loop.name) };
  const resting: { id: string; name: string }[] = [];
  for (const id of ids) {
    const record = nodes[id];
    const session = sessionOf(record);
    const name = nodeNameOf(record);
    if (missionWorks(record)) stopping.missions.push(missionOf(record)?.name || name);
    if (!session) continue;
    if (session.agent === "shell" || session.oneShot) {
      if (isAlive(id)) stopping.consoles.push(name);
      continue;
    }
    const state = agentStateIn(id, nodes, statuses, activities);
    // A question a finished chat ends on in words stays in its chat: nothing of it stops.
    if (state === "waiting" && !(session.engine && chatPhase(chatOf(id)) === "idle")) stopping.waiting.push(name);
    else if (state === "working" || state === "starting") stopping.working.push(name);
    else if ((subagentsStore.getState().running[id] ?? 0) > 0) stopping.behind.push(name);
    // A chat with no engine there has nothing running; one never launched, neither.
    else if (session.engine ? session.engine.launched && engineLink.connection : isAlive(id)) resting.push({ id, name });
    if (!session.engine && isAlive(id) && unsentChangedWithin(id, Infinity)) stopping.typed.push(name);
  }
  const quiet = await Promise.all(resting.map(({ id }) => nothingBehind(id)));
  stopping.behind.push(...resting.filter((_, i) => !quiet[i]).map(({ name }) => name));
  return stopping;
}
