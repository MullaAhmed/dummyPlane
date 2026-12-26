import { arrive } from "@/canvas/arrive";
import { messages } from "@/i18n";
import { joinInSight } from "@/mission/missionToasts";
import { screenTabId, screenWorkspaces } from "@/store/screen";
import { agentsMessages } from "./messages";
import { toastNews } from "./newsToast";

/** What brings a terminal nobody asked for onto the canvas: it words the notice. */
export type ArrivalSource = "mission" | "spawn" | "decider";

/**
 * How a new terminal reaches the canvas. One the user asked for (a launch, a
 * placed terminal, a launched group) comes into view, as it always did. One
 * nobody asked for (a mission's agent, a sub-agent) neither moves the view nor
 * takes the keyboard: it starts where it is, and a notice says so. `alongside` (a mission's Manager, with its board):
 * nodes that came with the terminal and stand beside it: the view shows them together, so none runs under an occupied lane.
 * With no `source`, whoever placed it tells of it.
 */
export type Arrival = { reveal: true; alongside?: readonly string[] } | { reveal: false; source: ArrivalSource | null };

/** The default: the terminal comes into view. */
export const IN_VIEW: Arrival = { reveal: true };

/** The terminal starts without moving the view nor taking the keyboard; `announceArrival` says so. */
export const quietly = (source: ArrivalSource): Arrival => ({ reveal: false, source });

/**
 * A launch the user asked for (the ring, the palette, the Agents panel and its menu, a group's
 * Add an agent): its terminal takes the keyboard, so its first question (Claude's trust prompt) is answered by typing.
 * The view stays as the launch showed it; nothing when the launch placed nothing.
 */
export function arriveLaunched(nodeId: string | null | undefined) {
  if (nodeId) arrive(nodeId, { moveView: false });
}

/** Agents arriving within this of the first are one notice: a team forms in a burst. */
const BURST_MS = 400;

interface Batch {
  workspaceId: string;
  source: ArrivalSource;
  agents: { nodeId: string; name: string }[];
}

const batches = new Map<string, Batch>();

/** The notice for a burst, and "Show" takes the user to its first agent, in its workspace if it is not the one on screen. */
function flush(key: string) {
  const batch = batches.get(key);
  batches.delete(key);
  if (!batch) return;
  const { workspaceId, source } = batch;
  // A mission's panel in view already lists who joined it: a notice would stand on the words the person is reading.
  const agents = source === "mission" ? batch.agents.filter((a) => !joinInSight(a.nodeId)) : batch.agents;
  if (agents.length === 0) return;
  const activeId = screenTabId();
  const workspaces = screenWorkspaces();
  const where = workspaceId === activeId ? undefined : workspaces.find((w) => w.id === workspaceId)?.name;
  const t = messages(agentsMessages).arrival;
  const first = agents[0];
  toastNews(first.nodeId, t[source](agents.map((a) => a.name)), {
    description: where === undefined ? undefined : t.where(where),
    action: {
      label: t.show,
      // Imported late: the commands reach into the agents.
      // It pans to the agent at the zoom the person has: the launch kept their zoom, and so does the way to what it made.
      onClick: () => void import("@/commands/goToRun").then(({ goToNode }) => goToNode(workspaceId, first.nodeId, first.name, false, true)),
    },
  });
}

/** Tells, without taking the focus, that terminals arrived on their own; several at once are one notice. */
export function announceArrival(workspaceId: string, source: ArrivalSource | null, agents: readonly { nodeId: string; name: string }[]) {
  if (agents.length === 0 || !source) return;
  const key = `${workspaceId}:${source}`;
  const pending = batches.get(key);
  if (pending) {
    pending.agents.push(...agents);
    return;
  }
  batches.set(key, { workspaceId, source, agents: [...agents] });
  setTimeout(() => flush(key), BURST_MS);
}
