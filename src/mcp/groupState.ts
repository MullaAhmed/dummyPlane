import { sceneAccess } from "@/agents/sceneAccess";
import { oneLine } from "@/lib/oneLine";
import { boardLinksOf } from "@/agents/wires";
import { groupInfoOf } from "@/canvas/groups";
import { nodeKindOf } from "@/canvas/nodeElement";
import { messages } from "@/i18n";
import { nodesStore } from "@/store/nodes";
import { fitted } from "./compact";
import { agentMessages } from "./messages";
import { listedNodes } from "./nodeEdits";

/**
 * linked_agents' second part (`./linkTools.ts`): the group the caller stands in and the Kanban boards wired to it, so
 * an agent a wire just reached (`@/agents/linkNotices`) knows where it stands. Its group: name, id, speciality, and each
 * member as list_nodes gives it (kind, name or title, id, an agent's state), the caller marked `you`; the drawings
 * and texts in its frame counted. Members past what an answer holds are counted, list_nodes lists them all.
 */

/** Fewer characters than an answer holds: the first part, the linked agents, comes before it. */
const GROUP_CHARS = 8000;

/** The caller's group and wired boards, as text; null when it stands in no group and no board is wired to it, or its canvas was never read. */
export function groupStateOf(nodeId: string): string | null {
  const record = nodesStore.getState().nodes[nodeId];
  if (record?.kind !== "terminal") return null;
  const scene = sceneAccess(record.workspaceId);
  if (!scene) return null;
  const elements = scene.elements();
  const nodes = nodesStore.getState().nodes;
  const self = elements.find((e) => e.id === nodeId && !e.isDeleted);
  const frame = self?.frameId ? elements.find((e) => e.id === self.frameId && !e.isDeleted && groupInfoOf(e) !== null) : undefined;
  const boards = boardLinksOf(elements, nodeId).map((id) => {
    const board = nodes[id];
    return { id, title: board?.kind === "kanban" ? board.payload.title || undefined : undefined };
  });
  if (!frame && boards.length === 0) return null;
  const l = messages(agentMessages).linked;
  const head = l.groupState;
  if (!frame) return `${head}\n${JSON.stringify({ group: null, wired_boards: boards }, null, 2)}`;
  const inFrame = elements.filter((e) => !e.isDeleted && e.frameId === frame.id);
  const ids = new Set(inFrame.map((e) => e.id));
  // As list_nodes gives them, by frame id (two groups may share a name), without what says the group again.
  const members = listedNodes(nodeId, record.workspaceId, elements)
    .filter((line) => ids.has(line.id))
    .map(({ group: _group, link: _link, ...line }) => (line.id === nodeId ? { ...line, you: true } : line));
  const drawings = inFrame.filter((e) => nodeKindOf(e) === null && e.type !== "frame").length;
  const info = groupInfoOf(frame);
  const group = (shown: number) => ({
    name: (frame.type === "frame" && oneLine(frame.name ?? "")) || frame.id,
    id: frame.id,
    ...(info?.speciality ? { speciality: info.speciality } : {}),
    ...(info?.folded ? { folded: true } : {}),
    members: members.slice(0, shown),
    ...(shown < members.length ? { more: l.more(members.length - shown) } : {}),
    ...(drawings > 0 ? { drawings } : {}),
  });
  return fitted(members.length, (shown) => `${head}\n${JSON.stringify({ group: group(shown), wired_boards: boards }, null, 2)}`, GROUP_CHARS);
}
