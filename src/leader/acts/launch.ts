/** An agent started from a browser, on a canvas of any project: the window builds its launch, as its own ＋ menu does. */
import { AGENTS } from "@/agents/catalog";
import { isAvailable, loadedAgents } from "@/agents/agentsStore";
import { takeOff } from "@/agents/closeAnywhere";
import { takesDefault } from "@/agents/defaultAgent";
import { defaultLaunchOptions, launchAgentOn } from "@/agents/launchAgent";
import { loadScene } from "@/canvas/sceneCache";
import { centerOf, readEveryProject } from "@/engine/cardsAnywhere";
import type { ActArgs } from "@/follower/actWire";
import { nodeNameOf, nodesStore } from "@/store/nodes";
import { projectIdOf, workspaceOf } from "@/store/places";
import { projectsStore } from "@/store/projects";
import { isCanvas } from "@/store/workspaces";
import { actMessages as t } from "./messages";
import { Refused, type Asking } from "./run";
import { tellDone } from "./tell";

/** The launches under way, in turn: two at once would take the same name. */
let turn: Promise<unknown> = Promise.resolve();
function inTurn<T>(start: () => Promise<T>): Promise<T> {
  const mine = turn.then(start);
  turn = mine.catch(() => undefined);
  return mine;
}

/**
 * It starts in its canvas's folder with the project's Default preset, the person's account, model and mode: a browser has
 * no word for any of them. What others wrote in the project's setup is asked about first, on the PC. It joins no group,
 * and the PC's view stays where it is.
 */
export async function launch({ canvasId, agent }: ActArgs["launch"], asking: Asking): Promise<string> {
  await readEveryProject();
  const projectId = projectIdOf(canvasId);
  if (!projectId || !isCanvas(workspaceOf(canvasId))) throw new Refused(t.canvasGone);
  if (projectsStore.getState().projects.find(({ id }) => id === projectId)?.missing !== false) throw new Refused(t.folderGone);
  // A shell, a command or a model of Ollama's is started on the PC.
  if (!takesDefault(agent) || !isAvailable(await loadedAgents(), agent)) throw new Refused(t.notInstalled(AGENTS[agent].label));
  asking.about(projectId);
  await loadScene(canvasId);
  const nodeId = await inTurn(() => launchAgentOn(canvasId, agent, defaultLaunchOptions(canvasId), centerOf(canvasId), { alone: true, arrival: { reveal: false, source: null }, from: asking.from }));
  // Given up at that question, or its canvas closed meanwhile.
  if (!nodeId) throw new Refused(workspaceOf(canvasId) ? t.givenUp : t.canvasGone);
  tellDone(asking.browser, {
    workspaceId: canvasId,
    nodeId,
    what: nodeNameOf(nodesStore.getState().nodes[nodeId]),
    did: t.told.started,
    undo: () => (takeOff(canvasId, [nodeId]) ? { done: true } : { done: false, why: t.gone }),
  });
  return nodeId;
}
