import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { agentChanged } from "@/agents/agentChanges";
import { linkableAgent } from "@/agents/agentLinks";
import { AGENTS } from "@/agents/catalog";
import { sceneAccess } from "@/agents/sceneAccess";
import { sceneUndo } from "@/agents/sceneUndo";
import { joinWithTalkWire } from "@/agents/talkWires";
import { joiningWire } from "@/agents/wires";
import { nodeKindOf } from "@/canvas/nodeElement";
import { messages } from "@/i18n";
import { sameName } from "@/mission/mission";
import type { TerminalPayload } from "@/nodes/types";
import { nodeNameOf, nodesStore, terminalOf, type NodeRecord } from "@/store/nodes";
import { workspacesStore } from "@/store/workspaces";
import { refused, said, type ToolResult } from "./agentTools";
import { fitted } from "./compact";
import { editMessages } from "./editMessages";
import { agentMessages } from "./messages";
import { parseNodeLink } from "./nodeTools";

/**
 * link_agent: an agent wires itself to another agent it talks with, at once, so that message_agent and read_agent
 * (`./linkTools.ts`) reach it, and it reaches the caller. The wire is the dashed talk wire a message draws between two
 * agents no wire joins (`@/agents/talkWires`): the user's terminals are neither regrouped nor moved, and the wire is
 * no undo step of theirs; deleting it unlinks. Not "+ Link" (`linkAgents`), which groups the two.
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
 * name ambiguous). Only when none is shown are the rest kept, to be refused.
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
  if (found.length === 0) return refused(l.unknown(raw, linkable(callerId, workspaceId, elements, live)));
  if (found.length > 1) return refused(l.ambiguous(raw, found.map((id) => `${called(id)}: ${id}`).join(", ")));
  const [peerId] = found;
  const record = nodes[peerId];
  const peer = terminalOf(record);
  if (!peer) return refused(l.notAnAgent(called(peerId), kindWord(record)));
  const name = displayName(peer);
  if (peerId === callerId) return refused(l.self);
  if (record.workspaceId !== workspaceId) return refused(l.otherCanvas(name, workspacesStore.getState().workspaces.find((w) => w.id === record.workspaceId)?.name ?? ""));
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
  return said(l.linked(name));
}

/** A node's name in a refusal: a terminal's or a Fleet's, else its id. */
function called(id: string): string {
  const record = nodesStore.getState().nodes[id];
  const payload = terminalOf(record);
  if (payload) return displayName(payload);
  return (record?.kind === "fleet" && record.payload.name) || id;
}
