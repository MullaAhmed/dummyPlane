import { agentStateOf } from "@/agents/agentState";
import { linkableAgent } from "@/agents/agentLinks";
import { wakeable, wakingUp } from "@/agents/finishedStop";
import { hasReported, isCapped, isLaunching } from "@/agents/spawnFamily";
import { agentActivityStore } from "@/store/agentActivity";
import { isManagerNode, nodesStore, terminalOf } from "@/store/nodes";
import { everyClosedCanvas, workspaceOf } from "@/store/places";
import { screenView } from "@/store/screen";
import { projectsStore } from "@/store/projects";
import { isRestarting, statusOf } from "@/store/terminalStatus";
import { workspaceProjectsStore } from "@/store/workspaceProjects";
import { elsewhereLinksStore, type LinkEnd } from "./links";

/**
 * Where an agent at the far end of a link between two canvases stands, as its card says it (a word, and what to do) and
 * as message_agent answers it:
 * - `live`: it takes a message now; `asleep`: dummyPlane stopped it to free its memory, and a message wakes it;
 * - `starting`: its session is not up yet, a moment;
 * - `reported`: a sub-agent that handed in its report. A message would be new work for it, with the seat that takes:
 *   its own parent gives it that, never a link (`reported`, and `resting` for one that sleeps and takes a seat to wake);
 * - `stopped`: no process, or its agent quit to its shell, which would run a message as a command;
 * - `projectClosed`, `tabClosed`: its project, or its tab, was not opened since dummyPlane started: no process of it runs;
 * - `canvasClosed`: its canvas is closed, the agent on it kept: the person opens it again;
 * - `closed`: the agent is gone; `projectGone`: its whole project is;
 * - `manager`: it runs a mission now, and answers its team alone, whatever it was when the two were linked.
 */
export type Standing = "live" | "asleep" | "starting" | "reported" | "resting" | "stopped" | "manager" | "tabClosed" | "canvasClosed" | "projectClosed" | "closed" | "projectGone";

/** Whether a message reaches it as it stands. */
export const hearsMessages = (standing: Standing): boolean => standing === "live" || standing === "asleep";

/** The project of an end: its canvas's as the app knows it now, else as the link keeps it. */
export const projectIdOf = (end: LinkEnd): string | null => workspaceProjectsStore.getState().projectOf[end.workspaceId] ?? end.projectId;

/** The closed canvas an end stands on, of a project read this run. */
const closedCanvasOf = (end: LinkEnd) => everyClosedCanvas().find((canvas) => canvas.id === end.workspaceId);

/** `peer`, seen from `own`. */
export function standingOf(peer: LinkEnd, own: LinkEnd): Standing {
  const record = nodesStore.getState().nodes[peer.nodeId];
  if (!record) {
    const view = screenView();
    const projects = projectsStore.getState().projects;
    const projectId = projectIdOf(peer);
    // Before the list of projects is read, nothing is said to be gone.
    if (projectId && view !== "loading" && view !== "error" && !projects.some((p) => p.id === projectId)) return "projectGone";
    if (elsewhereLinksStore.getState().gone.has(peer.nodeId)) return "closed";
    if (closedCanvasOf(peer)) return "canvasClosed";
    return projectId !== null && projectId === projectIdOf(own) ? "tabClosed" : "projectClosed";
  }
  if (nodesStore.getState().isClosed(peer.nodeId)) return "closed";
  const payload = terminalOf(record);
  if (!payload || !linkableAgent(peer.nodeId)) return "stopped";
  if (isManagerNode(peer.nodeId)) return "manager";
  if (payload.lastReport || hasReported(peer.nodeId)) return "reported";
  if (wakingUp(peer.nodeId)) return "asleep";
  if (isLaunching(peer.nodeId) || isRestarting(peer.nodeId)) return "starting";
  const state = agentStateOf(statusOf(peer.nodeId), agentActivityStore.getState().activities[peer.nodeId]);
  if (state === "starting") return "starting";
  if (state === "left") return "stopped";
  if (state !== "stopped") return "live";
  if (!wakeable(peer.nodeId)) return "stopped";
  return isCapped(peer.nodeId) ? "resting" : "asleep";
}

/**
 * Whether a link may reach the agent `nodeId` from another canvas now: one that takes instructions, running and not
 * resting on its report. Never a Decider (`linkableAgent`), nor a mission's Manager, which answers its own team alone.
 */
export function linkableElsewhere(nodeId: string): boolean {
  const { nodes, isClosed } = nodesStore.getState();
  const payload = terminalOf(nodes[nodeId]);
  if (!payload || isClosed(nodeId) || !linkableAgent(nodeId) || isManagerNode(nodeId)) return false;
  if (payload.lastReport || hasReported(nodeId) || isLaunching(nodeId)) return false;
  const state = agentStateOf(statusOf(nodeId), agentActivityStore.getState().activities[nodeId]);
  return state !== "starting" && state !== "left" && state !== "stopped";
}

/** Where `peer` is, from where `own` is: another tab of the same project, by the tab's name, or another project, by its own. */
export interface Place {
  kind: "tab" | "project";
  /** Empty when it is not known: a project that is gone, or a tab of one not on screen. */
  name: string;
}

export function placeOf(peer: LinkEnd, own: LinkEnd): Place {
  const projectId = projectIdOf(peer);
  if (projectId !== null && projectId === projectIdOf(own)) {
    return { kind: "tab", name: workspaceOf(peer.workspaceId)?.name ?? closedCanvasOf(peer)?.name ?? "" };
  }
  return { kind: "project", name: projectsStore.getState().projects.find((p) => p.id === projectId)?.name ?? "" };
}
