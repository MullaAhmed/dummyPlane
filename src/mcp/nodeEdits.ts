import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { sceneAccess } from "@/agents/sceneAccess";
import { agentDrawings } from "@/canvas/drawings";
import { framesFromScene, groupMemberIds, isGroup } from "@/canvas/groups";
import { nodeKindOf, nodeLink, type NodeKind } from "@/canvas/nodeElement";
import { messages } from "@/i18n";
import { noteHostsOf } from "@/nodes/note/link";
import { nodeNameOf, nodesStore } from "@/store/nodes";
import { refused, said, type ToolResult } from "./agentTools";
import { fitted, lined, shortened, shortenedKeepingLines } from "./compact";
import { readDrawings } from "./drawRead";
import { editMessages } from "./editMessages";
import { isRefusal, reachOf, workspaceOf } from "./reach";
import { stateWord } from "./teamState";

/**
 * The tools of an agent, or a Fleet, on the nodes of its own canvas (reach: `./reach.ts`, the caller's workspace and
 * no other). Today list_nodes: what stands on the canvas, one line each, with the ids the other node tools take; and
 * what read_node says of a quick note and of a group, which no link reaches. Each tool that changes a node tells
 * the user once with an Undo (`@/agents/agentChanges`), from its own module.
 */

const t = () => messages(editMessages).nodes;

/** The tools' names: the agent's and the Fleet's lists carry them, the Manager's does not. */
export const NODE_TOOLS: ReadonlySet<string> = new Set(["list_nodes"]);

/** What list_nodes lists, in the order it lists them. A board is a Kanban node; a drawing is an agent's, a sketch the user's. */
export const LIST_KINDS = ["terminal", "fleet", "output", "board", "file", "note", "group", "drawing", "sketch"] as const;
export type ListKind = (typeof LIST_KINDS)[number];

const LISTED_AS: Partial<Record<NodeKind, ListKind>> = { terminal: "terminal", fleet: "fleet", output: "output", kanban: "board", file: "file", note: "note" };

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
  return [{ name: "list_nodes", description: d.description, inputSchema: { type: "object", properties: { kind: { type: "string", enum: [...LIST_KINDS], description: d.kind } } } }];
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
