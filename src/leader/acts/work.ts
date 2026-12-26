/** The work an agent is at, stopped, paused or gone on with from a browser. */
import { pauseAgents, resumeAgent } from "@/agents/broadcast";
import { stopChat } from "@/engine/chatSession";
import { chatOf } from "@/engine/chatStore";
import { activeRun } from "@/engine/reducer";
import type { ActArgs } from "@/follower/actWire";
import { stopTerminal } from "@/nodes/terminal/registry";
import { isRunning } from "@/store/terminalStatus";
import { agentAt } from "./agent";
import { actMessages as t } from "./messages";
import { Refused, type Asking } from "./run";
import { tellDone } from "./tell";

/** A chat's work stops, what waits its turn held; a terminal's process ends, as its menu's Stop does. */
export async function stop({ nodeId }: ActArgs["stop"], asking: Asking): Promise<void> {
  const { engine, name, record } = await agentAt(nodeId, asking);
  if (engine) {
    const run = activeRun(chatOf(nodeId));
    if (!run) throw new Refused(t.notWorking);
    await stopChat(nodeId, "person");
    const after = chatOf(nodeId);
    if (!after.stopping.includes(run.id) && activeRun(after)?.id === run.id) throw new Refused(t.notStopped);
  } else {
    if (!isRunning(nodeId)) throw new Refused(t.notRunning);
    stopTerminal(nodeId);
  }
  tellDone(asking.browser, { workspaceId: record.workspaceId, nodeId, what: name, did: t.told.stopped });
}

/** Stopped to go on later: of a chat alone, as a terminal's is keys, which may answer the delete guard. */
export async function pause({ nodeId }: ActArgs["pause"], asking: Asking): Promise<void> {
  const { engine, name, record } = await agentAt(nodeId, asking);
  if (!engine) throw new Refused(t.terminalLater);
  if (!activeRun(chatOf(nodeId))) throw new Refused(t.notWorking);
  if ((await pauseAgents([nodeId], "person")) === 0) throw new Refused(t.notStopped);
  tellDone(asking.browser, { workspaceId: record.workspaceId, nodeId, what: name, did: t.told.paused });
}

export async function resume({ nodeId }: ActArgs["resume"], asking: Asking): Promise<void> {
  const { engine, name, record } = await agentAt(nodeId, asking);
  if (!engine) throw new Refused(t.terminalLater);
  if (!(await resumeAgent(nodeId))) throw new Refused(t.notPaused);
  tellDone(asking.browser, { workspaceId: record.workspaceId, nodeId, what: name, did: t.told.resumed });
}
