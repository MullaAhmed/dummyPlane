import { personMayStart } from "@/agents/personStart";
import type { FromBrowser } from "@/agents/startQuestion";
import type { AgentId } from "@/ipc/pty";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore, sessionOf } from "@/store/nodes";
import { isRestarting, isRunning } from "@/store/terminalStatus";

/**
 * A restart the user asks for (its terminal's menu, its resume card, the command palette, "Resume all"): ignored while
 * one is under way. A second click is the same wish, not a new one, and its start would kill the session the first
 * one just opened. It asks first, as a new start does, about what others wrote in the project's setup (`personMayStart`),
 * unless `asked` says that was done. `start` runs only when it goes ahead, so that nothing it writes first (a new
 * conversation's id) is left behind by one ignored or given up. It gets the terminal as it is then: the question may
 * have stood for minutes, and its folder or its conversation changed. Whether it went ahead.
 *
 * The user's presses alone come here: a wake, an Undo, a mission's restart and an agent's own ask nobody.
 */
export async function restartByHand(nodeId: string, start: (session: TerminalPayload) => unknown, { asked = false, from }: { asked?: boolean; from?: FromBrowser } = {}): Promise<boolean> {
  if (isRestarting(nodeId)) return false;
  const ran = isRunning(nodeId);
  if (!asked && !(await mayRestart([nodeId], from)).has(nodeId)) return false;
  // Meanwhile another press, its mission or its wake may have started it, or its node been closed.
  const session = sessionOf(nodesStore.getState().nodes[nodeId]);
  if (!session || isRestarting(nodeId) || (!ran && isRunning(nodeId))) return false;
  start(session);
  return true;
}

/**
 * Those of `nodeIds` that may start, once the user was asked: one question for all the agents of a folder and a program.
 * Where they gave up, the agents of that folder stay stopped, each with its own Resume.
 */
export async function mayRestart(nodeIds: readonly string[], from?: FromBrowser): Promise<Set<string>> {
  const places = new Map<string, { workspaceId: string; cwd: string | undefined; ids: string[]; agents: AgentId[] }>();
  for (const id of nodeIds) {
    const record = nodesStore.getState().nodes[id];
    const session = sessionOf(record);
    if (!record || !session) continue;
    const place = { workspaceId: record.workspaceId, cwd: session.cwd || undefined };
    const key = JSON.stringify(place);
    const here = places.get(key) ?? { ...place, ids: [], agents: [] };
    here.ids.push(id);
    here.agents.push(session.agent);
    places.set(key, here);
  }
  const may = new Set<string>();
  for (const { workspaceId, cwd, ids, agents } of places.values()) {
    if (await personMayStart(workspaceId, agents, cwd, { from })) for (const id of ids) may.add(id);
  }
  return may;
}
