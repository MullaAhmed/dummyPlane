/** An agent started again, or closed, from a browser. */
import { agentStateOf } from "@/agents/agentState";
import { takeOff } from "@/agents/closeAnywhere";
import { spawnedDescendants } from "@/agents/spawnFamily";
import { restartable, restartChat } from "@/engine/chatSession";
import type { ActArgs } from "@/follower/actWire";
import { relaunchMode } from "@/nodes/terminal/launch";
import { relaunchTerminal } from "@/nodes/terminal/registry";
import { restartByHand } from "@/nodes/terminal/restartByHand";
import { agentActivityStore } from "@/store/agentActivity";
import { isRestarting, statusOf } from "@/store/terminalStatus";
import { agentAt } from "./agent";
import { actMessages as t } from "./messages";
import { Refused, type Asking } from "./run";
import { tellDone } from "./tell";

/**
 * A chat's agent ends, and starts anew at its next message; a terminal's CLI starts again on its own conversation. What
 * others wrote in the project's setup is asked about first, on the PC, as for a restart there.
 */
export async function restart({ nodeId }: ActArgs["restart"], asking: Asking): Promise<void> {
  const { engine, name, record } = await agentAt(nodeId, asking);
  if (engine) {
    if (!restartable(nodeId)) throw new Refused(t.stopFirst);
    if (!(await restartChat(nodeId))) throw new Refused(t.notRestarted);
  } else {
    if (isRestarting(nodeId)) throw new Refused(t.restarting);
    let started: Promise<void> | undefined;
    if (!(await restartByHand(nodeId, (payload) => (started = relaunchTerminal(nodeId, payload, relaunchMode(payload))), { from: asking.from }))) throw new Refused(t.givenUp);
    await started;
    const status = statusOf(nodeId);
    if (status.state === "error") throw new Refused(status.message);
  }
  tellDone(asking.browser, { workspaceId: record.workspaceId, nodeId, what: name, did: t.told.restarted });
}

const atWork = (nodeId: string) => agentStateOf(statusOf(nodeId), agentActivityStore.getState().activities[nodeId]) === "working";

/**
 * Takes an agent off its canvas and ends it, with those of its sub-agents that were named: the question the window asks
 * was asked in the browser. One that started to work since is asked about again, as the person said yes to another thing.
 */
export async function close({ nodeId, also, working }: ActArgs["close"], asking: Asking): Promise<void> {
  const { name, record } = await agentAt(nodeId, asking, { away: true });
  const family = spawnedDescendants(nodeId);
  const going = also.filter((id) => family.includes(id));
  if (!working && [nodeId, ...going].some(atWork)) throw new Refused(t.worksNow);
  const removal = takeOff(record.workspaceId, [nodeId, ...going]);
  if (!removal) throw new Refused(t.gone);
  tellDone(asking.browser, {
    workspaceId: record.workspaceId,
    nodeId,
    what: name,
    did: t.told.closed(removal.ids.length - 1),
    undo: () => (removal.restore() === "no-canvas" ? { done: false, why: t.canvasGone } : { done: true }),
  });
}
