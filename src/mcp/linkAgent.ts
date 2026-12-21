import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { agentChanged } from "@/agents/agentChanges";
import { linkableAgent } from "@/agents/agentLinks";
import { linkBetween } from "@/agents/elsewhere/links";
import { AGENTS } from "@/agents/catalog";
import { sceneAccess } from "@/agents/sceneAccess";
import { sceneUndo } from "@/agents/sceneUndo";
import { joinWithTalkWire } from "@/agents/talkWires";
import { tellSelfLinked } from "@/agents/linkNotices";
import { joiningWire } from "@/agents/wires";
import { framesFromScene, groupMemberIds, isGroup, type SceneGroup } from "@/canvas/groups";
import { nodeKindOf } from "@/canvas/nodeElement";
import { messages } from "@/i18n";
import { sameName } from "@/mission/mission";
import type { TerminalPayload } from "@/nodes/types";
import { nodeNameOf, nodesStore, terminalOf, type NodeRecord } from "@/store/nodes";
import { workspaceProjectsStore } from "@/store/workspaceProjects";
import { refused, said, type ToolResult } from "./agentTools";
import { fitted } from "./compact";
import { editMessages } from "./editMessages";
import { linkAgentElsewhere } from "./elsewhereLinks";
import { agentMessages } from "./messages";
import { parseNodeLink } from "./nodeTools";

/**
 * link_agent: an agent wires itself to another agent it talks with, at once, so that message_agent and read_agent
 * (`./linkTools.ts`) reach it, and it reaches the caller. The wire is the dashed talk wire a message draws between two
 * agents no wire joins (`@/agents/talkWires`): the user's terminals are neither regrouped nor moved, and the wire is
 * no undo step of theirs; deleting it unlinks. Not "+ Link" (`linkAgents`), which groups the two. The agent it links
 * to is told so in a line (`@/agents/linkNotices`), and nothing else: no approval is asked. Named by a group, it links
 * the caller to each agent of that group (a group of groups: of its groups).
 *
 * An agent of another tab of the caller's project is linked too, with no wire (`./elsewhereLinks.ts`), named by its id or
 * its dummyplane:// link only: a name is this canvas's. One of another project never is: only the user links two
 * projects' agents, with "+ Link". Neither refusal gives an id of another canvas: read_node would read its terminal by it.
 */

const t = () => messages(agentMessages).linkAgent;

/** The longest list of agents a refusal gives: the rest is counted, and the agent names one by its id. */
const LIST_CHARS = 1500;

/** A terminal's name as its header shows it, and as linked_agents lists it. */
const displayName = (payload: TerminalPayload) => payload.name || AGENTS[payload.agent].label;

/**
 * The name Claude's other sessions see for a terminal: its title, as `-n` gets it (`clean_title` in
 * src-tauri/src/pty/shell.rs: no control character, no quote, no trailing backslash).
 */
const sessionName = (title: string) => title.replace(/[\p{Cc}"]/gu, "").trim().replace(/\\+$/, "").trimEnd();

/** Whether `wanted` is the name, the title or the session name of an agent. */
const answersTo = (payload: TerminalPayload, wanted: string) =>
  sameName(displayName(payload), wanted) || (payload.title !== "" && (sameName(payload.title, wanted) || sameName(sessionName(payload.title), wanted)));

/** What a node is called in a refusal. */
function kindWord(record: NodeRecord): string {
  switch (record.kind) {
    case "fleet":
      return "a Fleet";
    case "kanban":
      return "a Kanban board";
    default:
      return `a ${record.kind} node`;
  }
}

/**
 * `found`, the nodes a name or a session id fits, narrowed to what the caller can link to: those of its own canvas, and
 * among them the ones it still shows (a closed terminal's record is kept for an undo, and must not make a live one's
 * name ambiguous). Only when none is shown are the rest kept, to be refused; and only when none is here, those of the
 * other canvases, which a name does not reach (`linkAgentTool`).
 */
function narrowed(found: readonly (readonly [string, NodeRecord])[], workspaceId: string, live: ReadonlySet<string>): string[] {
  const here = found.filter(([, r]) => r.workspaceId === workspaceId);
  const shown = here.filter(([id]) => live.has(id));
  return (shown.length > 0 ? shown : here.length > 0 ? here : found).map(([id]) => id);
}

/**
 * The nodes `raw` names: by a dummyplane:// link or a node id, by a session id, then by name or title. Only a terminal
 * answers to a name or a session id, a Fleet to a name alone, and an agent first.
 */
function nodesNamed(raw: string, workspaceId: string, live: ReadonlySet<string>): string[] {
  const nodes = nodesStore.getState().nodes;
  const link = parseNodeLink(raw);
  const id = link?.id ?? raw;
  // Own keys only: a name such as "constructor" is no node.
  if (Object.prototype.hasOwnProperty.call(nodes, id)) return [id];
  // A link says which node: when it is gone, no name will do.
  if (link?.kind) return [];
  const wanted = raw.toLowerCase();
  const entries = Object.entries(nodes);
  const bySession = entries.filter(([, r]) => r.kind === "terminal" && r.payload.sessionId?.toLowerCase() === wanted);
  if (bySession.length > 0) return narrowed(bySession, workspaceId, live);
  const agents = entries.filter(([, r]) => r.kind === "terminal" && answersTo(r.payload, raw));
  return narrowed(agents.length > 0 ? agents : entries.filter(([, r]) => r.kind === "fleet" && sameName(r.payload.name, raw)), workspaceId, live);
}

/** Whether `raw` names a node by its id or its dummyplane:// link, not by a name. */
function byIdOrLink(raw: string): boolean {
  const id = parseNodeLink(raw)?.id ?? raw;
  return Object.prototype.hasOwnProperty.call(nodesStore.getState().nodes, id);
}

/** Whether two workspaces are of one project, as the app knows it; one not known is taken for another's. */
function oneProject(a: string, b: string): boolean {
  const { projectOf } = workspaceProjectsStore.getState();
  return projectOf[a] !== undefined && projectOf[a] === projectOf[b];
}

/** What the caller's canvas shows now: the terminals and Fleets it has not closed. */
const shownOn = (elements: readonly ExcalidrawElement[]): Set<string> =>
  new Set(elements.filter((e) => !e.isDeleted && (nodeKindOf(e) === "terminal" || nodeKindOf(e) === "fleet")).map((e) => e.id));

/** The agents of the caller's canvas it can link to, as `name (id)`, those it is linked to already marked, cut short. */
function linkable(callerId: string, workspaceId: string, elements: readonly ExcalidrawElement[], live: ReadonlySet<string>): string {
  const nodes = nodesStore.getState().nodes;
  const l = t();
  const entries = Object.entries(nodes)
    .flatMap(([id, r]) => {
      const payload = terminalOf(r);
      return payload && id !== callerId && r.workspaceId === workspaceId && live.has(id) && linkableAgent(id) ? [{ id, name: displayName(payload), linked: joiningWire(elements, callerId, id) !== null }] : [];
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  if (entries.length === 0) return l.nobody;
  const line = ({ id, name, linked }: (typeof entries)[number]) => (linked ? `${name} (${id}, ${l.linkedAlready})` : `${name} (${id})`);
  return fitted(entries.length, (shown) => `${entries.slice(0, shown).map(line).join(", ")}${shown < entries.length ? l.more(entries.length - shown) : ""}`, LIST_CHARS);
}

/** One call of link_agent: the caller links itself to the agent `args.agent` names. */
export function linkAgentTool(callerId: string, args: Record<string, unknown>): ToolResult {
  const l = t();
  const nodes = nodesStore.getState().nodes;
  const caller = terminalOf(nodes[callerId]);
  const workspaceId = nodes[callerId]?.workspaceId;
  const scene = workspaceId ? sceneAccess(workspaceId) : null;
  if (!caller || !workspaceId || !scene) return refused(l.noCanvas);
  const elements = scene.elements();
  const live = shownOn(elements);
  const raw = typeof args.agent === "string" ? args.agent.trim() : "";
  if (!raw) return refused(l.whom(linkable(callerId, workspaceId, elements, live)));
  const found = nodesNamed(raw, workspaceId, live);
  if (found.length === 0) {
    // No agent by that name: a group, by its name or id.
    const groups = groupsNamed(raw, elements);
    if (groups.length > 1) return refused(l.ambiguousGroup(raw, groups.map((g) => g.id).join(", ")));
    if (groups.length === 1) return linkToGroup(callerId, workspaceId, elements, live, groups[0]);
    return refused(l.unknown(raw, linkable(callerId, workspaceId, elements, live)));
  }
  // None of them on this canvas: a name reaches no other one, and nothing of those it fits is said, their ids least of all.
  if (found.every((id) => nodes[id].workspaceId !== workspaceId)) {
    if (!byIdOrLink(raw)) return refused(l.unknown(raw, linkable(callerId, workspaceId, elements, live)));
    const [farId] = found;
    // One the user linked it to with "+ Link", in whatever project: it says so.
    if (linkBetween(callerId, farId)) return linkAgentElsewhere(callerId, farId);
    if (!oneProject(workspaceId, nodes[farId].workspaceId)) return refused(messages(agentMessages).elsewhere.otherProject(called(farId)));
    if (terminalOf(nodes[farId]) && linkableAgent(farId)) return linkAgentElsewhere(callerId, farId);
  }
  if (found.length > 1) return refused(l.ambiguous(raw, found.map((id) => `${called(id)}: ${id}`).join(", ")));
  const [peerId] = found;
  const record = nodes[peerId];
  const peer = terminalOf(record);
  if (!peer) return refused(l.notAnAgent(called(peerId), kindWord(record)));
  const name = displayName(peer);
  if (peerId === callerId) return refused(l.self);
  if (!linkableAgent(peerId)) return refused(l.notInstructable(name));
  // Closed since (its record waits for an undo), or never on this canvas: no wire reaches it, whatever a stale one says.
  if (!live.has(peerId)) return refused(l.notDrawn(name));
  // Any wire joins them (a "+ Link", a spawn wire, a message's talk wire), either way round: nothing is written.
  if (joiningWire(elements, callerId, peerId)) return said(l.already(name));
  if (!joinWithTalkWire(callerId, peerId)) return refused(l.notDrawn(name));
  // The user is told, once, with an Undo that takes the wire away while it stands as the agent drew it (deleting it unlinks).
  agentChanged({
    agentId: callerId,
    workspaceId,
    nodeId: callerId,
    text: messages(editMessages).change.agentLinked(nodeNameOf(nodes[callerId]) || messages(editMessages).someone, name),
    undo: sceneUndo(workspaceId, elements, scene.elements()),
  });
  return said(l.linked(name, tellSelfLinked(callerId, peerId)));
}

/** The groups of the caller's canvas `raw` names: by id, else by name. */
function groupsNamed(raw: string, elements: readonly ExcalidrawElement[]): SceneGroup[] {
  const groups = framesFromScene(elements).filter(isGroup);
  const byId = groups.filter((g) => g.id === raw);
  return byId.length > 0 ? byId : groups.filter((g) => g.name !== "" && sameName(g.name, raw));
}

/**
 * link_agent naming a group: the caller linked to each agent of it that takes instructions, on its canvas, but itself;
 * a talk wire drawn to each it is not linked to yet, and each of those told. One change of the user's to undo.
 */
function linkToGroup(callerId: string, workspaceId: string, elements: readonly ExcalidrawElement[], live: ReadonlySet<string>, group: SceneGroup): ToolResult {
  const l = t();
  const nodes = nodesStore.getState().nodes;
  const name = group.name || group.id;
  const peers = groupMemberIds(group, framesFromScene(elements)).filter((id) => id !== callerId && live.has(id) && nodes[id]?.workspaceId === workspaceId && linkableAgent(id));
  if (peers.length === 0) return refused(l.groupEmpty(name));
  const already = peers.filter((id) => joiningWire(elements, callerId, id) !== null);
  const fresh = peers.filter((id) => !already.includes(id));
  const drawn = fresh.filter((id) => joinWithTalkWire(callerId, id) !== null);
  if (fresh.length > 0 && drawn.length === 0) return refused(l.groupNotDrawn(name));
  if (drawn.length > 0) {
    const scene = sceneAccess(workspaceId);
    agentChanged({
      agentId: callerId,
      workspaceId,
      nodeId: callerId,
      text: messages(editMessages).change.agentLinked(nodeNameOf(nodes[callerId]) || messages(editMessages).someone, drawn.map(called).join(", ")),
      undo: scene ? sceneUndo(workspaceId, elements, scene.elements()) : undefined,
    });
    for (const id of drawn) tellSelfLinked(callerId, id);
  }
  return said(l.groupLinked(name, drawn.map(called).join(", "), already.map(called).join(", ")));
}

/** A node's name in a refusal: a terminal's or a Fleet's, else its id. */
function called(id: string): string {
  const record = nodesStore.getState().nodes[id];
  const payload = terminalOf(record);
  if (payload) return displayName(payload);
  return (record?.kind === "fleet" && record.payload.name) || id;
}
