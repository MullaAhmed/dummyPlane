import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ChangeLine } from "@/agents/changeLine";
import { agentChanged, type UndoOutcome } from "@/agents/agentChanges";
import { arrangeLayoutStore } from "@/app/arrangeLayoutSetting";
import { missionGroups } from "@/agents/agentLinks";
import { arrangeWorkspace } from "@/agents/arrangeCanvas";
import { ARRANGE_LAYOUTS, type ArrangeLayout } from "@/agents/arrangeLayout";
import { groupLayoutIn } from "@/agents/groupLayoutNow";
import { closedGroup, renamedGroup, ungrouped, withMemberJoined, withMemberLeft } from "@/agents/groups";
import { splitFamily } from "@/agents/linkGroup";
import { pantheonForNewGroup } from "@/agents/naming";
import { withNewNest } from "@/agents/nests";
import { removeNodes, withWiresListed, type NodeRemoval } from "@/agents/nodeRemoval";
import { sceneAccess } from "@/agents/sceneAccess";
import { sceneUndo } from "@/agents/sceneUndo";
import { groupingOf, withNewGroup } from "@/agents/selectionGroup";
import { reflowSpawnTreesOf, spawnedBy } from "@/agents/spawnTree";
import { clip } from "@/agents/taskSummary";
import { removeFromStoredScene } from "@/agents/terminals";
import { canvasMessages } from "@/canvas/messages";
import { allowRemoval } from "@/canvas/removalGuard";
import { agentDrawings } from "@/canvas/drawings";
import { framesFromScene, groupInfoOf, groupMemberIds, isGroup, type SceneGroup } from "@/canvas/groups";
import { nodeKindOf, nodeLink, type NodeKind } from "@/canvas/nodeElement";
import { messages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { missionMessages } from "@/mission/messages";
import { closedByParent } from "@/mission/stalls";
import { stopTerminal } from "@/nodes/terminal/registry";
import { oneLine } from "@/mission/mission";
import { agentsMayBrowse } from "@/nodes/browser/allowed";
import { isNote, noteHostsOf, noteLinkOf } from "@/nodes/note/link";
import { isManagerNode, nodeNameOf, nodesStore } from "@/store/nodes";
import { isRunning, waitForExit } from "@/store/terminalStatus";
import { refused, said, type ToolResult } from "./agentTools";
import { closeBlock, closeOwnAgent, closeOwnAgentSpec, type CloseBlock } from "./closeOwnAgent";
import { fitted, lined, shortened, shortenedKeepingLines } from "./compact";
import { readDrawings } from "./drawRead";
import { editMessages } from "./editMessages";
import { isRefusal, liveElement, outOfReach, reachable, reachOf, workspaceOf } from "./reach";
import { stateWord } from "./teamState";

/**
 * The tools of an agent, or a Fleet, on the nodes of its own canvas (reach: `./reach.ts`, the caller's workspace and
 * no other): list_nodes, what stands on the canvas, one line each, with the ids the other node tools take; what
 * read_node says of a quick note and of a group, which no link reaches; delete_node; the group tools (create_group,
 * update_group, arrange_group, ungroup, delete_group: the pure forms of `@/agents/groups`, on screen or off it alike);
 * close_agent of a parent's own sub-agents. Each tool that changes a node tells the user once with an Undo (`@/agents/agentChanges`),
 * from its own module.
 */

const t = () => messages(editMessages).nodes;

/**
 * The tools' names: the agent's and the Fleet's lists carry them, the Manager's does not (its close_agent is its own,
 * `./fleetTools.ts`; the router sends it there first).
 */
export const NODE_TOOLS: ReadonlySet<string> = new Set(["list_nodes", "delete_node", "create_group", "update_group", "arrange_group", "ungroup", "delete_group", "close_agent"]);

/** What list_nodes lists, in the order it lists them. A board is a Kanban node; a drawing is an agent's, a sketch the user's. */
export const LIST_KINDS = ["terminal", "fleet", "output", "board", "file", "note", "browser", "group", "drawing", "sketch"] as const;
export type ListKind = (typeof LIST_KINDS)[number];

const LISTED_AS: Partial<Record<NodeKind, ListKind>> = { terminal: "terminal", fleet: "fleet", output: "output", kanban: "board", file: "file", note: "note", browser: "browser" };

/** A deleted quick note's first words, in the line that tells the user. */
const NOTE_START = 30;
/** A note's start in a list, and a drawing's first text: enough to tell them apart. */
const LISTED_TEXT = 60;
/** A note read whole stays under the answer's size (`MAX_ANSWER_CHARS`). */
const READ_NOTE_CHARS = 15_000;

/** One line of list_nodes: `id` and `kind` first, then what the kind says of itself. */
export interface NodeLine {
  id: string;
  kind: ListKind;
  [field: string]: unknown;
}

/**
 * What stands on the canvas of `workspaceId` (`elements`: its scene, deleted ones included): its nodes in scene order,
 * then its groups, drawings and sketches. Drawings and sketches have the ids `read_drawings` gives. Nodes that
 * belong to another workspace's record are none of this one's.
 */
export function listedNodes(callerId: string, workspaceId: string, elements: readonly ExcalidrawElement[]): NodeLine[] {
  const nodes = nodesStore.getState().nodes;
  const frames = framesFromScene(elements);
  const groups = new Map(frames.filter(isGroup).map((frame) => [frame.id, frame]));
  const groupOf = (frameId: string | null) => {
    const group = frameId ? groups.get(frameId) : undefined;
    return group ? group.name || group.id : undefined;
  };
  const hosts = noteHostsOf(elements);
  const nameOf = (id: string) => nodeNameOf(nodes[id]);
  const lines: NodeLine[] = [];

  for (const element of elements) {
    if (element.isDeleted) continue;
    const stored = nodeKindOf(element);
    const kind = stored ? LISTED_AS[stored] : undefined;
    const record = nodes[element.id];
    if (!stored || !kind || !record || record.workspaceId !== workspaceId) continue;
    const { id } = element;
    const group = groupOf(element.frameId);
    const link = nodeLink(stored, id);
    switch (record.kind) {
      case "terminal":
      case "fleet":
        lines.push({ id, kind, name: record.payload.name, group, state: stateWord(id), link });
        break;
      case "output":
        lines.push({ id, kind, title: record.payload.title, group, by: nameOf(record.payload.source) || record.payload.source || undefined, link });
        break;
      case "kanban":
        lines.push({ id, kind, title: record.payload.title || undefined, cards: Object.keys(record.payload.cards).length, group, link });
        break;
      case "file":
        lines.push({ id, kind, path: record.payload.path, group, link });
        break;
      case "browser":
        // Never its title: that is what the person is looking at, which an agent learns by the browser's tools alone.
        lines.push({ id, kind, of: nameOf(record.payload.chatId) || undefined, group, link });
        break;
      case "note": {
        const host = hosts[id];
        lines.push({ id, kind, text: shortened(record.payload.text, LISTED_TEXT, ""), host: host ? nameOf(host) || host : undefined, group, link });
        break;
      }
    }
  }

  for (const frame of groups.values()) {
    const members = frame.nest ? frames.filter((f) => f.nestOf === frame.id).length : groupMemberIds(frame, frames).length;
    const parent = frame.nestOf ? groups.get(frame.nestOf) : undefined;
    lines.push({ id: frame.id, kind: "group", name: frame.name || undefined, ...(frame.nest ? { groups: members } : { members }), group: parent ? parent.name || parent.id : undefined });
  }

  const agentIds = new Set(agentDrawings(elements).keys());
  for (const drawing of readDrawings(elements, { callerId, nameOf })) {
    const text = drawing.elements.map((e) => (typeof e.label === "string" ? e.label : typeof e.text === "string" ? e.text : "")).find(Boolean);
    if (agentIds.has(drawing.drawing)) lines.push({ id: drawing.drawing, kind: "drawing", title: drawing.title, by: drawing.by, elements: drawing.elements.length });
    else lines.push({ id: drawing.drawing, kind: "sketch", text: text ? shortened(text, LISTED_TEXT, "") : undefined, elements: drawing.elements.length });
  }

  // By kind, each in the order it was found (the sort is stable).
  return lines.sort((a, b) => LIST_KINDS.indexOf(a.kind) - LIST_KINDS.indexOf(b.kind));
}

/** Their specs, after the drawing tools' (`./drawTools.ts`). */
export function nodeEditTools() {
  const d = t().list;
  const del = t().delete;
  return [
    { name: "list_nodes", description: d.description, inputSchema: { type: "object", properties: { kind: { type: "string", enum: [...LIST_KINDS], description: d.kind } } } },
    { name: "delete_node", description: del.description, inputSchema: { type: "object", properties: { node: { type: "string", description: del.node } }, required: ["node"] } },
    ...groupToolSpecs(),
    closeOwnAgentSpec(),
  ];
}

const actorOf = (nodeId: string) => nodeNameOf(nodesStore.getState().nodes[nodeId]) || messages(editMessages).someone;

/** The id a `node` argument names: a bare id, or the dummyPlane link of a node. */
const idOfNode = (raw: string) => /^dummyplane:\/\/[\w-]+\/([\w-]+)$/.exec(raw)?.[1] ?? raw;

/** The Undo of a removal: the node, its wires and its row are back (`removeNodes`); back already is as good. */
function undoRemoval(removal: NodeRemoval): UndoOutcome {
  return removal.restore() === "no-canvas" ? { done: false, why: messages(editMessages).undo.canvasGone } : { done: true };
}

/**
 * delete_node: an output, a quick note or a file node of the caller's own canvas leaves it with the wires that join it
 * (`removeNodes`), whoever made it; no confirm, the user's Undo puts it back. An output in a group leaves its frame and
 * the other members alone: only its element and its wires are marked deleted, and the Undo brings it back into the frame
 * it stood in. The other kinds have a tool of their own, named in the refusal.
 */
function deleteNode(callerId: string, args: Record<string, unknown>): ToolResult | Promise<ToolResult> {
  const d = t().delete;
  if (args.node !== undefined && args.node !== null && typeof args.node !== "string") return refused(d.notText);
  const raw = typeof args.node === "string" ? args.node.trim() : "";
  if (!raw) return refused(d.missing);
  const reach = reachOf(callerId);
  if (isRefusal(reach)) return reach;
  const id = idOfNode(raw);
  if (!reachable(callerId, id)) return outOfReach(id);
  const record = nodesStore.getState().nodes[id];
  if (!record) {
    // No row: a node of a kind that keeps none (a git or sub-agent node), a group, an agent's drawing or a sketch's element.
    const elements = reach.scene.elements();
    const element = liveElement(elements, id);
    const stored = element ? nodeKindOf(element) : null;
    if (stored) return refused(d.other(id, stored));
    return refused(framesFromScene(elements).filter(isGroup).some((frame) => frame.id === id) ? d.group(id) : d.drawing(id));
  }
  let text: ChangeLine;
  let answer: string;
  switch (record.kind) {
    case "output":
      text = messages(editMessages).change.outputDeleted(actorOf(callerId), record.payload.title);
      answer = d.output(record.payload.title);
      break;
    case "note": {
      const start = clip(oneLine(record.payload.text), NOTE_START);
      text = messages(editMessages).change.noteDeleted(actorOf(callerId), start);
      answer = d.note(start);
      break;
    }
    case "file": {
      const name = record.payload.path.split(/[\\/]/).filter(Boolean).pop() ?? record.payload.path;
      text = messages(editMessages).change.fileDeleted(actorOf(callerId), name);
      answer = d.file(name);
      break;
    }
    case "terminal":
      return refused(d.terminal(id));
    case "fleet":
      return refused(d.fleet(id));
    case "kanban":
      return refused(d.board(id));
    case "browser":
      return deleteBrowser(callerId, id, record.payload.chatId);
  }
  const removal = removeNodes(reach.workspaceId, [id]);
  if (!removal) return outOfReach(id);
  agentChanged({ agentId: callerId, workspaceId: reach.workspaceId, nodeId: id, text, undo: () => undoRemoval(removal) });
  return said(answer);
}

/** delete_node of a chat's browser node: only where that chat's project lets agents use the browser. */
async function deleteBrowser(callerId: string, id: string, chatId: string): Promise<ToolResult> {
  const d = t().delete;
  if (!(await agentsMayBrowse(chatId))) return refused(d.browserOff(id));
  // Read again: the wait may have been long.
  const reach = reachOf(callerId);
  if (isRefusal(reach)) return reach;
  const removal = removeNodes(reach.workspaceId, [id]);
  if (!removal) return outOfReach(id);
  const chat = nodeNameOf(nodesStore.getState().nodes[chatId]);
  agentChanged({ agentId: callerId, workspaceId: reach.workspaceId, nodeId: id, text: messages(editMessages).change.browserDeleted(actorOf(callerId), chat), undo: () => undoRemoval(removal) });
  return said(d.browser);
}

/** The group tools' specs: create_group, update_group, arrange_group, ungroup, delete_group. */
function groupToolSpecs() {
  const g = t().group;
  const ids = { type: "array", items: { type: "string" } };
  return [
    {
      name: "create_group",
      description: g.createDescription,
      inputSchema: { type: "object", properties: { title: { type: "string", description: g.title }, members: { ...ids, description: g.members } }, required: ["title", "members"] },
    },
    {
      name: "update_group",
      description: g.updateDescription,
      inputSchema: {
        type: "object",
        properties: { group: { type: "string", description: g.groupArg }, title: { type: "string", description: g.newTitle }, add: { ...ids, description: g.add }, remove: { ...ids, description: g.remove } },
        required: ["group"],
      },
    },
    {
      name: "arrange_group",
      description: g.arrangeDescription,
      inputSchema: {
        type: "object",
        properties: { group: { type: "string", description: g.groupArg }, layout: { type: "string", enum: [...ARRANGE_LAYOUTS], description: g.layout(ARRANGE_LAYOUTS.join(", ")) } },
        required: ["group"],
      },
    },
    { name: "ungroup", description: g.ungroupDescription, inputSchema: { type: "object", properties: { group: { type: "string", description: g.groupArg } }, required: ["group"] } },
    { name: "delete_group", description: g.deleteDescription, inputSchema: { type: "object", properties: { group: { type: "string", description: g.groupArg } }, required: ["group"] } },
  ];
}

/** A list argument (members, add, remove): its entries trimmed, the blank ones dropped; one text is a list of one; absent, empty. */
function listArg(raw: unknown, field: string): string[] | ToolResult {
  if (raw === undefined || raw === null) return [];
  const items = typeof raw === "string" ? [raw] : raw;
  if (!Array.isArray(items) || items.some((item) => typeof item !== "string")) return refused(t().group.listNotText(field));
  return (items as string[]).map((item) => item.trim()).filter(Boolean);
}

/** Whether `value` is a refusal rather than what was asked for. */
const isAnswer = (value: unknown): value is ToolResult => typeof value === "object" && value !== null && "content" in value;

/**
 * The group of the caller's canvas that `raw` names: its id, its link, or its name when no other group bears it (any
 * case). A nest is a group too.
 */
function groupNamed(callerId: string, elements: readonly ExcalidrawElement[], raw: string): SceneGroup | ToolResult {
  const g = t().group;
  const groups = framesFromScene(elements).filter(isGroup);
  const id = idOfNode(raw);
  const byId = groups.find((group) => group.id === id);
  if (byId) return byId;
  const named = groups.filter((group) => group.name.trim().toLowerCase() === raw.toLowerCase());
  if (named.length === 1) return named[0];
  if (named.length > 1) return refused(g.ambiguousGroup(raw, named.map((group) => group.id).join(", ")));
  // Something of the caller's canvas that is no group, or nothing it reaches at all.
  return reachable(callerId, id) ? refused(g.notGroup(id)) : refused(g.noSuchGroup(raw));
}

/**
 * The element ids that `raws` name on the caller's canvas: ids, links, or the names of its agents and Fleets (one of
 * that name only). The first one out of reach, or a name several bear, is refused.
 */
function membersNamed(callerId: string, workspaceId: string, elements: readonly ExcalidrawElement[], raws: readonly string[]): string[] | ToolResult {
  const nodes = nodesStore.getState().nodes;
  const ids: string[] = [];
  for (const raw of raws) {
    const id = idOfNode(raw);
    if (reachable(callerId, id)) {
      ids.push(id);
      continue;
    }
    const wanted = raw.toLowerCase();
    const named = elements.filter((e) => {
      const record = nodes[e.id];
      return !e.isDeleted && record?.workspaceId === workspaceId && (record.kind === "terminal" || record.kind === "fleet") && nodeNameOf(record).toLowerCase() === wanted;
    });
    if (named.length > 1) return refused(t().group.ambiguousMember(raw, named.map((e) => e.id).join(", ")));
    if (named.length === 0) return outOfReach(id);
    ids.push(named[0].id);
  }
  return [...new Set(ids)];
}

/** A member as the group tools tell it (`groupMember`): an agent or a Fleet by its name, an item by its kind and title. */
function memberName(element: ExcalidrawElement): string {
  const m = messages(editMessages).groupMember;
  const record = nodesStore.getState().nodes[element.id];
  switch (record?.kind) {
    case "terminal":
    case "fleet":
      return nodeNameOf(record) || element.id;
    case "output":
      return m.output(record.payload.title);
    case "kanban":
      return m.board(record.payload.title || element.id);
    case "file":
      return m.file(record.payload.path.split(/[\\/]/).filter(Boolean).pop() ?? record.payload.path);
    case "browser":
      return m.browser(element.id);
    default: {
      const kind = nodeKindOf(element);
      return kind ? m.other(kind, element.id) : m.drawing(element.id);
    }
  }
}

/** A member as the user is told of it in the group's change: an agent or a Fleet by its name, an item by its kind. */
function memberForUser(element: ExcalidrawElement): string {
  const m = messages(editMessages).groupItem;
  const record = nodesStore.getState().nodes[element.id];
  if (record?.kind === "terminal" || record?.kind === "fleet") return nodeNameOf(record) || m.other;
  if (record?.kind === "output") return m.output;
  if (record?.kind === "kanban") return m.board;
  if (record?.kind === "file") return m.file;
  if (record?.kind === "browser") return m.browser;
  return nodeKindOf(element) ? m.other : m.drawing;
}

/** The name a group goes by in a text: its own, else its id. */
const groupTitle = (elements: readonly ExcalidrawElement[], groupId: string) => {
  const frame = elements.find((e) => e.id === groupId);
  return (frame?.type === "frame" ? frame.name : null) || groupId;
};

/**
 * The scene write of a group tool, told to the user once with an Undo of exactly that write (`sceneUndo`): what the
 * scene holds right after it is what the Undo compares with.
 */
function writeTold(callerId: string, workspaceId: string, nodeId: string, before: readonly ExcalidrawElement[], next: readonly ExcalidrawElement[], text: ChangeLine) {
  const scene = sceneAccess(workspaceId);
  if (!scene) return false;
  scene.write(next);
  agentChanged({ agentId: callerId, workspaceId, nodeId, text, undo: sceneUndo(workspaceId, before, scene.elements()) });
  return true;
}

/**
 * create_group: a new group of nodes of the caller's canvas, as the user's "Group" makes one of a selection
 * (`groupingOf`, then `withNewGroup`), or a group of groups when it names two groups or more and nothing else
 * (`withNewNest`): nothing moves but the outputs and boards of its agents that join them. One node at least, where
 * "Group" asks for two: linking two agents makes a group of one too. A member that stands in a group is refused rather
 * than read as its group (a nest is asked for by the groups' own ids); a Fleet and a quick note are left out, as "Group"
 * leaves them, and the answer says so. The group takes the next free set of names, and `title` as its name.
 */
function createGroup(callerId: string, args: Record<string, unknown>): ToolResult {
  const g = t().group;
  if (args.title !== undefined && args.title !== null && typeof args.title !== "string") return refused(g.titleNotText);
  const title = typeof args.title === "string" ? args.title.trim() : "";
  if (!title) return refused(g.titleMissing);
  const raws = listArg(args.members, "members");
  if (isAnswer(raws)) return raws;
  if (raws.length === 0) return refused(g.membersMissing);
  const reach = reachOf(callerId);
  if (isRefusal(reach)) return reach;
  const { workspaceId, scene } = reach;
  const elements = scene.elements();
  const named = membersNamed(callerId, workspaceId, elements, raws);
  if (isAnswer(named)) return named;
  // An agent's drawing is named by its own id, which is its members' Excalidraw group's: they join whole.
  const drawings = agentDrawings(elements);
  const ids = named.flatMap((id) => drawings.get(id)?.map((member) => member.id) ?? [id]);
  const byId = new Map(elements.filter((e) => !e.isDeleted).map((e) => [e.id, e]));
  const leftOut: string[] = [];
  const taken: string[] = [];
  for (const id of ids) {
    const element = byId.get(id);
    if (!element) continue;
    const kind = nodeKindOf(element);
    if (kind === "fleet") leftOut.push(g.leftOutFleet(memberName(element)));
    else if (kind === "note") leftOut.push(g.leftOutNote);
    else taken.push(id);
    // A member of a group is refused, not read as its group: a group of groups is asked for by the groups' own ids.
    const home = element.frameId ? byId.get(element.frameId) : undefined;
    if (kind !== "fleet" && kind !== "note" && home && groupInfoOf(home)) return refused(g.inGroup(memberName(element), groupTitle(elements, home.id)));
  }
  if (taken.length === 0) return refused(g.noNode);
  const grouping = groupingOf(elements, taken);
  if (grouping.blocked) return refused(g.blocked[grouping.blocked]);
  if (!grouping.nest && !grouping.members.some((e) => nodeKindOf(e) !== null)) return refused(g.noNode);
  // A group of agents is named from their names' set; a group of groups holds no agent, and takes a set no group uses.
  const pantheon = pantheonForNewGroup(
    workspaceId,
    elements,
    grouping.nest ? [] : grouping.members.map((e) => e.id),
  );
  const made = grouping.nest ? withNewNest(elements, grouping.nest, pantheon) : withNewGroup(elements, grouping.members, pantheon);
  const next = renamedGroup(made.elements, made.frame.id, title) ?? made.elements;
  // What it holds, as the user is told it: its agents, else its nodes; a nest, its groups.
  const children = next.filter((e) => !e.isDeleted && e.frameId === made.frame.id);
  const agents = children.filter((e) => nodeKindOf(e) === "terminal").length;
  const nodes = children.filter((e) => nodeKindOf(e) !== null).length;
  const groups = grouping.nest?.length ?? 0;
  const actor = actorOf(callerId);
  const change = messages(editMessages).change.groupCreated(actor, title, agents, nodes, groups);
  if (!writeTold(callerId, workspaceId, made.frame.id, elements, next, change)) return refused(t().reach.noCanvas);
  const what = groups > 0 ? grouping.nest!.map((id) => `"${groupTitle(elements, id)}"`).join(", ") : children.filter((e) => nodeKindOf(e) !== null).map(memberName).join(", ");
  return said(g.created(title, made.frame.id, what, leftOut.join(", ")));
}

/**
 * update_group: one change to a group of the caller's canvas, whoever made it, written at once (one write, one Undo):
 * its name (`renamedGroup`), nodes put in it (`withMemberJoined`: an agent in the next free cell, with what it showed),
 * then members taken out (`withMemberLeft`: they stay where they stand, the group goes with its last agent). Every
 * node is checked before anything is written, so a refusal changes nothing. An agent joins with its spawn family, as a
 * link takes one (`splitFamily`); a mission's group, kept for its team and closed with it, neither takes nor loses a
 * member; a group of groups holds groups, never a node.
 */
function updateGroup(callerId: string, args: Record<string, unknown>): ToolResult {
  const g = t().group;
  if (args.group !== undefined && args.group !== null && typeof args.group !== "string") return refused(g.groupNotText);
  const rawGroup = typeof args.group === "string" ? args.group.trim() : "";
  if (!rawGroup) return refused(g.groupMissing);
  if (args.title !== undefined && args.title !== null && typeof args.title !== "string") return refused(g.titleNotText);
  const title = typeof args.title === "string" ? args.title : null;
  const rawAdd = listArg(args.add, "add");
  if (isAnswer(rawAdd)) return rawAdd;
  const rawRemove = listArg(args.remove, "remove");
  if (isAnswer(rawRemove)) return rawRemove;
  if (title === null && rawAdd.length === 0 && rawRemove.length === 0) return refused(g.nothing);
  if (title !== null && !title.trim()) return refused(g.titleBlank);
  const reach = reachOf(callerId);
  if (isRefusal(reach)) return reach;
  const { workspaceId, scene } = reach;
  const elements = scene.elements();
  const group = groupNamed(callerId, elements, rawGroup);
  if (isAnswer(group)) return group;
  const add = membersNamed(callerId, workspaceId, elements, rawAdd);
  if (isAnswer(add)) return add;
  const remove = membersNamed(callerId, workspaceId, elements, rawRemove);
  if (isAnswer(remove)) return remove;
  const byId = new Map(elements.filter((e) => !e.isDeleted).map((e) => [e.id, e]));
  const name = group.name || group.id;
  // An id that is no element (an agent's drawing) is told as itself.
  const told = (id: string) => {
    const element = byId.get(id);
    return element ? memberName(element) : `"${id}"`;
  };
  const shown = (id: string) => {
    const element = byId.get(id);
    return element ? memberForUser(element) : messages(editMessages).groupItem.drawing;
  };
  const both = add.find((id) => remove.includes(id));
  if (both) return refused(g.both(told(both)));
  if ((add.length > 0 || remove.length > 0) && group.nest) return refused(g.nestMembers(name));
  if ((add.length > 0 || remove.length > 0) && missionGroups(nodesStore.getState().nodes).has(group.id)) return refused(g.missionGroup(name));

  const joining: string[] = [];
  for (const id of add) {
    const element = byId.get(id);
    const kind = element ? nodeKindOf(element) : null;
    if (!element || !kind) return refused(g.notNode(id));
    if (element.frameId === group.id) continue;
    if (kind === "fleet") return refused(g.fleet(memberName(element)));
    if (kind === "note") return refused(g.note);
    if (isManagerNode(id)) return refused(g.manager(memberName(element)));
    const home = element.frameId ? byId.get(element.frameId) : undefined;
    if (home) return refused(groupInfoOf(home) ? g.inGroup(memberName(element), groupTitle(elements, home.id)) : g.inFrame(memberName(element)));
    joining.push(id);
  }
  // An agent's spawn family stays together: in the group, joining it, or neither.
  const staying = new Set(elements.filter((e) => !e.isDeleted && e.frameId === group.id).map((e) => e.id));
  const split = splitFamily(
    elements,
    joining.filter((id) => nodeKindOf(byId.get(id)!) === "terminal"),
    staying,
    spawnedBy,
  );
  if (split) return refused(g.family(memberName(byId.get(split)!)));
  for (const id of remove) if (byId.get(id)?.frameId !== group.id) return refused(g.notMember(told(id), name));

  let next: readonly ExcalidrawElement[] = elements;
  const renamed = title === null ? null : renamedGroup(next, group.id, title);
  if (renamed) next = renamed;
  // Joins first: a group whose agents all leave while others join it is still there for them. Each was checked, yet a
  // step that cannot be done refuses the whole call: nothing is written, and nothing is told that did not happen.
  for (const id of joining) {
    const joined = withMemberJoined(next, group.id, id);
    if (!joined) return refused(g.cannotJoin(told(id), name));
    next = joined;
  }
  for (const id of remove) {
    const left = withMemberLeft(next, id);
    if (!left) return refused(g.notMember(told(id), name));
    next = left;
  }
  if (next === elements) return refused(g.already(name));
  const now = renamed ? title!.trim() : name;
  const gone = !next.some((e) => e.id === group.id && !e.isDeleted);
  const what = messages(editMessages).groupChanges(now, renamed ? name : null, joining.map(told), remove.map(told), gone);
  const edits = messages(editMessages).groupEdits(renamed ? name : null, joining.map(shown), remove.map(shown), gone);
  if (!writeTold(callerId, workspaceId, group.id, elements, next, messages(editMessages).change.groupUpdated(actorOf(callerId), now, edits))) return refused(t().reach.noCanvas);
  return said(g.updated(what));
}

/**
 * arrange_group: a group of the caller's canvas laid out as its menu's Arrange does (`arrangeWorkspace` with the group
 * alone), in `layout` or the user's setting; a group of groups lays out its groups. Its Undo puts back what the arrange
 * moved and was not moved again since. Nothing moved, nothing to tell. The answer names the layout the group stands in
 * once arranged, as its ring ticks it (`groupLayoutIn`): a family's own (the tree gives an agent and its sub-agents their
 * layout back), or the tree a Manager's team keeps whatever was asked; else the one it was laid out in.
 */
function arrangeGroup(callerId: string, args: Record<string, unknown>): ToolResult {
  const g = t().group;
  if (args.group !== undefined && args.group !== null && typeof args.group !== "string") return refused(g.groupNotText);
  const rawGroup = typeof args.group === "string" ? args.group.trim() : "";
  if (!rawGroup) return refused(g.groupMissing);
  if (args.layout !== undefined && args.layout !== null && typeof args.layout !== "string") return refused(g.layoutNotText);
  const asked = typeof args.layout === "string" ? args.layout.trim().toLowerCase() : "";
  const layout = asked ? ARRANGE_LAYOUTS.find((l) => l === asked) : undefined;
  if (asked && !layout) return refused(g.unknownLayout(asked, ARRANGE_LAYOUTS.join(", ")));
  const reach = reachOf(callerId);
  if (isRefusal(reach)) return reach;
  const { workspaceId, scene } = reach;
  const before = scene.elements();
  const group = groupNamed(callerId, before, rawGroup);
  if (isAnswer(group)) return group;
  const name = group.name || group.id;
  if (!arrangeWorkspace(workspaceId, { only: [group.id], layout: layout as ArrangeLayout | undefined, undoable: true })) return said(g.still(name));
  const after = sceneAccess(workspaceId)?.elements() ?? before;
  const now = groupLayoutIn(after, group.id, spawnedBy, isManagerNode);
  const stands = now?.layout ?? layout ?? arrangeLayoutStore.getState().layout;
  agentChanged({
    agentId: callerId,
    workspaceId,
    nodeId: group.id,
    text: messages(editMessages).change.groupArranged(actorOf(callerId), name, messages(editMessages).layoutWords[stands] ?? ""),
    undo: sceneUndo(workspaceId, before, after),
  });
  return said(g.arranged(name, stands));
}

/** The `group` argument, trimmed; else its refusal. */
function groupArg(args: Record<string, unknown>): string | ToolResult {
  const g = t().group;
  if (args.group !== undefined && args.group !== null && typeof args.group !== "string") return refused(g.groupNotText);
  const raw = typeof args.group === "string" ? args.group.trim() : "";
  return raw || refused(g.groupMissing);
}

/**
 * ungroup: a group of the caller's canvas taken apart, whoever made it, as its menu's Ungroup does (`ungrouped`): its
 * frame goes, what it held stays where it stands, open; a group of groups goes alone, its groups whole. A mission's
 * group stays: it closes with its mission. One write, its Undo exactly that write (`sceneUndo`).
 */
function ungroupTool(callerId: string, args: Record<string, unknown>): ToolResult {
  const g = t().group;
  const rawGroup = groupArg(args);
  if (isAnswer(rawGroup)) return rawGroup;
  const reach = reachOf(callerId);
  if (isRefusal(reach)) return reach;
  const { workspaceId, scene } = reach;
  const elements = scene.elements();
  const group = groupNamed(callerId, elements, rawGroup);
  if (isAnswer(group)) return group;
  const name = group.name || group.id;
  if (missionGroups(nodesStore.getState().nodes).has(group.id)) return refused(g.missionKept(name));
  const next = ungrouped(elements, group.id);
  if (!next) return refused(g.notGroup(group.id));
  if (!writeTold(callerId, workspaceId, group.id, elements, next, messages(editMessages).change.groupUngrouped(actorOf(callerId), name))) return refused(t().reach.noCanvas);
  return said(group.nest ? g.nestUngrouped(name) : g.ungrouped(name));
}

/** Why an agent or a Fleet of a group to delete stays open, in words: one line of the refusal. */
function blockLine(element: ExcalidrawElement, block: CloseBlock | "fleet"): string {
  const b = t().group.blocks;
  const why = block === "fleet" ? b.fleet : block.why === "open" ? b.open(messages(missionMessages).openWhy[block.open]) : b[block.why];
  return t().group.blockLine(memberName(element), element.id, why);
}

/** The terminals and Fleets a group's close would take off (`closedGroup`'s `going`), from the scene it was worked out on. */
function agentsGoing(elements: readonly ExcalidrawElement[], going: ReadonlySet<string>) {
  const gone = elements.filter((e) => going.has(e.id) && !e.isDeleted);
  return { terminals: gone.filter((e) => nodeKindOf(e) === "terminal"), fleets: gone.filter((e) => nodeKindOf(e) === "fleet") };
}

/** Whether a group's close would take a mission's group with it: the group itself, or one of a group of groups. */
const closesMissionGroup = (going: ReadonlySet<string>) => [...missionGroups(nodesStore.getState().nodes)].some((id) => going.has(id));

/**
 * The Undo of a delete_group: the scene as it was before, for what still stands as the agent left it (`sceneUndo`): the
 * frame, its agents and wires back, its freed items back in it; each wire back listed again on an end the Undo left
 * as it is (changed since: the close took the wire off its list); the agents' rows saved again (`persist`), which off
 * screen no canvas does, and their spawn trees laid out there. The agents come back stopped: a process cannot come back.
 */
function undoGroupDelete(workspaceId: string, before: readonly ExcalidrawElement[], after: readonly ExcalidrawElement[], terminals: readonly string[], wires: readonly string[]) {
  const undo = sceneUndo(workspaceId, before, after, (elements) => withWiresListed(elements, wires));
  return (): UndoOutcome => {
    const outcome = undo();
    const scene = sceneAccess(workspaceId);
    if (!scene) return outcome;
    const live = new Set(scene.elements().filter((e) => !e.isDeleted).map((e) => e.id));
    const back = terminals.filter((id) => live.has(id) && nodesStore.getState().isClosed(id));
    // Their notes that left with them (`removeFromStoredScene`, off screen) are back with the Undo above, and need their rows too.
    const notes = scene.elements().filter((e) => isNote(e) && terminals.includes(noteLinkOf(e)?.of ?? "") && nodesStore.getState().isClosed(e.id)).map((e) => e.id);
    for (const id of [...back, ...notes]) void nodesStore.getState().persist(id).catch((error: unknown) => toastError(messages(canvasMessages).saveFailed, { error }));
    if (back.length > 0 && !scene.shown) reflowSpawnTreesOf(workspaceId, back);
    return outcome;
  };
}

/**
 * delete_group: a group of the caller's canvas closed, as its menu's "Close the group" does (`closedGroup`): its frame
 * goes and its agents are closed, its outputs, boards, files and drawings freed where they stand. Only when close_agent
 * would close every agent in it (`closeBlock`): each that it would not, and any Fleet in it, is named in one refusal,
 * with ungroup suggested, before anything is stopped or written; a mission's group is refused too. The agents are
 * stopped and waited for, as close_agent does; the group is then worked out again (an agent dragged in meanwhile is
 * never closed unchecked), and goes in one write, told to the user once with an Undo that brings it back, its agents stopped.
 */
async function deleteGroup(callerId: string, args: Record<string, unknown>): Promise<ToolResult> {
  const g = t().group;
  const rawGroup = groupArg(args);
  if (isAnswer(rawGroup)) return rawGroup;
  const reach = reachOf(callerId);
  if (isRefusal(reach)) return reach;
  const { workspaceId } = reach;
  const elements = reach.scene.elements();
  const group = groupNamed(callerId, elements, rawGroup);
  if (isAnswer(group)) return group;
  const name = group.name || group.id;
  const closing = closedGroup(elements, group.id);
  if (!closing) return refused(g.notGroup(group.id));
  if (closesMissionGroup(closing.going)) return refused(g.missionKept(name));
  const { terminals, fleets } = agentsGoing(elements, closing.going);
  const blocks = [
    ...fleets.map((fleet) => blockLine(fleet, "fleet")),
    ...terminals.flatMap((terminal) => {
      const block = closeBlock(callerId, workspaceId, terminal.id);
      return block ? [blockLine(terminal, block)] : [];
    }),
  ];
  if (blocks.length > 0) return refused(g.deleteBlocked(name, blocks.join("\n")));

  // Stopped, and waited for, as close_agent does: their stop is no crash to tell of.
  const ids = terminals.map((terminal) => terminal.id);
  for (const id of ids) {
    if (isRunning(id)) nodesStore.getState().update(id, { stoppedFinished: true });
    stopTerminal(id);
  }
  await Promise.all(ids.map((id) => waitForExit(id)));
  const running = terminals.filter((terminal) => isRunning(terminal.id));
  if (running.length > 0) return refused(g.notStopped(name, running.map(memberName).join(", ")));

  // The scene as it is now: the group must still be the one checked, with no agent or Fleet more.
  const now = reachOf(callerId);
  if (isRefusal(now)) return now;
  const before = now.scene.elements();
  const closed = closedGroup(before, group.id);
  if (!closed || closesMissionGroup(closed.going)) return refused(g.changed(name));
  const fresh = agentsGoing(before, closed.going);
  if (fresh.fleets.length > 0 || fresh.terminals.some((terminal) => !ids.includes(terminal.id))) return refused(g.changed(name));
  const closingIds = fresh.terminals.map((terminal) => terminal.id);

  // Their parent asked for this close: it needs no line that a sub-agent "was closed with no report".
  closedByParent(closingIds);
  allowRemoval(closed.going);
  now.scene.write(closed.elements);
  // Their rows closed, so that no late change saves one again (on screen the canvas closes them too); off screen no
  // canvas frees their terminals nor takes their notes along (it does nothing on screen).
  for (const id of closingIds) nodesStore.getState().close(id);
  removeFromStoredScene(workspaceId, new Set(closingIds));
  const after = sceneAccess(workspaceId)?.elements() ?? closed.elements;

  const byId = new Map(before.map((e) => [e.id, e]));
  const wires = [...closed.going].filter((id) => byId.get(id)?.type === "arrow");
  // What it held that stays: the nodes it freed (its drawings and texts are freed too, not named).
  const frames = new Set([...closed.going].filter((id) => byId.get(id)?.type === "frame"));
  const freed = before.filter((e) => !e.isDeleted && e.frameId !== null && frames.has(e.frameId) && !closed.going.has(e.id) && nodeKindOf(e) !== null);
  agentChanged({
    agentId: callerId,
    workspaceId,
    nodeId: group.id,
    text: messages(editMessages).change.groupDeleted(actorOf(callerId), name, closingIds.length),
    undo: undoGroupDelete(workspaceId, before, after, closingIds, wires),
  });
  return said(g.deleted(name, closingIds.length, fresh.terminals.map(memberName).join(", "), freed.map(memberName).join(", ")));
}

/** list_nodes: the caller's canvas, all of it or one kind. */
function listNodes(callerId: string, args: Record<string, unknown>): ToolResult {
  const d = t().list;
  const raw = args.kind;
  if (raw !== undefined && raw !== null && typeof raw !== "string") return refused(d.kindNotText);
  const wanted = typeof raw === "string" ? raw.trim().toLowerCase() : "";
  if (wanted && !(LIST_KINDS as readonly string[]).includes(wanted)) return refused(d.unknownKind(wanted, LIST_KINDS.join(", ")));
  const reach = reachOf(callerId);
  if (isRefusal(reach)) return reach;
  const all = listedNodes(callerId, reach.workspaceId, reach.scene.elements());
  const lines = wanted ? all.filter((line) => line.kind === wanted) : all;
  if (lines.length === 0) return said(d.none(wanted || null));
  return said(
    fitted(lines.length, (shown) => {
      const left = lines.length - shown;
      return `${d.head(lines.length, wanted || null)}\n${lined(lines.slice(0, shown))}${left > 0 ? `\n${d.left(left)}` : ""}`;
    }),
  );
}

/** One call of the node tools, by name; null when `name` is none of them. */
export function nodeEditTool(callerId: string, name: string, args: Record<string, unknown>): ToolResult | Promise<ToolResult> | null {
  switch (name) {
    case "list_nodes":
      return listNodes(callerId, args);
    case "delete_node":
      return deleteNode(callerId, args);
    case "create_group":
      return createGroup(callerId, args);
    case "update_group":
      return updateGroup(callerId, args);
    case "arrange_group":
      return arrangeGroup(callerId, args);
    case "ungroup":
      return ungroupTool(callerId, args);
    case "delete_group":
      return deleteGroup(callerId, args);
    case "close_agent":
      return closeOwnAgent(callerId, args);
    default:
      return null;
  }
}

/** read_node of a quick note: its text, and the agent it stands beside while that stands on the note's own canvas. */
export function readNoteNode(noteId: string, text: string, workspaceId: string): ToolResult {
  const r = t().read;
  const scene = sceneAccess(workspaceId);
  const hostId = scene ? noteHostsOf(scene.elements())[noteId] : undefined;
  const host = hostId ? `${nodeNameOf(nodesStore.getState().nodes[hostId]) || "an agent"} (${hostId})` : null;
  return said(`${r.note(host)}\n${text ? shortenedKeepingLines(text, READ_NOTE_CHARS, "") : r.noteEmpty}`);
}

/**
 * read_node of a group: its name and its members (a group of groups: its groups), from the caller's own canvas:
 * a group has no link, only the id list_nodes gives. Null when the caller has no loaded canvas, or no group of that id stands on it.
 */
export function readGroupNode(callerId: string, id: string): ToolResult | null {
  const workspaceId = workspaceOf(callerId);
  const scene = workspaceId === null ? null : sceneAccess(workspaceId);
  if (!scene) return null;
  const frames = framesFromScene(scene.elements());
  const group = frames.filter(isGroup).find((frame) => frame.id === id);
  if (!group) return null;
  const r = t().read;
  const nodes = nodesStore.getState().nodes;
  const name = group.name || group.id;
  const out = [group.nest ? r.groupNest(name, frames.filter((f) => f.nestOf === group.id).length) : r.group(name, group.memberIds.length)];
  if (group.group.speciality) out.push(r.groupSpeciality(group.group.speciality));
  if (group.group.folded) out.push(r.groupFolded);
  if (group.nest) for (const inner of frames.filter((f) => f.nestOf === group.id)) out.push(r.memberGroup(inner.name || inner.id, inner.id));
  else for (const memberId of group.memberIds) out.push(r.member(nodeNameOf(nodes[memberId]) || memberId, memberId, stateWord(memberId)));
  return said(out.join("\n"));
}
