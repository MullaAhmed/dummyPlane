import { agentChanged, type UndoOutcome } from "@/agents/agentChanges";
import { messages } from "@/i18n";
import { refused, said, type ToolResult } from "@/mcp/agentTools";
import { editMessages } from "@/mcp/editMessages";
import { isRefusal, reachOf } from "@/mcp/reach";
import { linkedTeamAgents } from "@/mission/store";
import { cutWhole } from "@/lib/cut";
import { nodeNameOf, nodesStore } from "@/store/nodes";
import { errorText } from "@/studio/parts";
import { notesAgentDelete, notesAgentList, notesAgentRead, notesAgentVersion, notesAgentWrite, notesRemove, notesWrite } from "./ipc";
import { notesMessages } from "./messages";

/** Protects the agent's context: a longer note is cut, and says so. */
const MAX_CHARS = 100_000;

const t = () => messages(notesMessages).tool;

/** Additive and read-only: offered to every Claude session, next to its own tools. Writing is the two tools below. */
export function notesToolSpec() {
  return {
    name: "notes",
    description: t().description,
    inputSchema: { type: "object", properties: { name: { type: "string", description: t().name } } },
  };
}

async function list(nodeId: string, fleet: boolean): Promise<ToolResult> {
  const callers = fleet ? [nodeId, ...linkedTeamAgents(nodeId).map((agent) => agent.nodeId)] : [nodeId];
  const notes = await notesAgentList(callers);
  if (notes.length === 0) return said(t().none);
  const lines = notes.map((note) => `- ${note.name}${note.attached ? ` (${t().attached})` : ""}`);
  return said([t().header(notes.length), ...lines].join("\n"));
}

async function read(nodeId: string, name: string): Promise<ToolResult> {
  const text = await notesAgentRead(nodeId, name);
  return said(text.length > MAX_CHARS ? `${cutWhole(text, MAX_CHARS)}\n${t().cut(MAX_CHARS)}` : text);
}

/** The tool `notes`: the list without argument, a note with `name`. */
export async function notesTool(nodeId: string, fleet: boolean, args: Record<string, unknown>): Promise<ToolResult> {
  const { name } = args;
  if (name !== undefined && typeof name !== "string") return refused(t().noName);
  try {
    return name ? await read(nodeId, name) : await list(nodeId, fleet);
  } catch (error) {
    return refused(errorText(error));
  }
}

/**
 * The tools that write the project's notes (docs: plan "board and node tools", A10.7): an agent or a Fleet writes a note
 * (it creates it, or replaces its whole text) and deletes one, in the project of its own node and no other. Both are
 * version-checked: nothing is written over, or deleted from, what changed on the disk meanwhile. Each tells the user once
 * with an Undo (`@/agents/agentChanges`); a deleted note has no trash, so its Undo lasts for the session. Not a Manager's.
 */
export const NOTE_WRITE_TOOLS: ReadonlySet<string> = new Set(["write_project_note", "delete_project_note"]);

const w = () => messages(editMessages).projectNotes;

/** Their specs, after the node tools'. */
export function noteWriteTools() {
  const m = w();
  const name = { type: "string", description: m.name };
  return [
    { name: "write_project_note", description: m.writeDescription, inputSchema: { type: "object", properties: { name, text: { type: "string", description: m.text } }, required: ["name", "text"] } },
    { name: "delete_project_note", description: m.deleteDescription, inputSchema: { type: "object", properties: { name }, required: ["name"] } },
  ];
}

const actorOf = (callerId: string) => nodeNameOf(nodesStore.getState().nodes[callerId]) || messages(editMessages).someone;

/** The note's name an argument gives, trimmed; else the refusal. */
function nameOf(raw: unknown): string | ToolResult {
  const m = w();
  if (raw !== undefined && raw !== null && typeof raw !== "string") return refused(m.nameNotText);
  const name = typeof raw === "string" ? raw.trim() : "";
  if (!name) return refused(m.nameMissing);
  // The file's `.md` is no part of a name: "plan.md" would make "plan.md.md".
  return /\.md$/i.test(name) ? refused(m.nameExtension(name)) : name;
}

/** The Undo of a write: a new note is deleted, an edited one gets its old text back, while the disk still holds what the agent wrote. */
async function undoWritten(projectId: string, name: string, written: string, before: string | null): Promise<UndoOutcome> {
  const u = messages(editMessages).undo;
  if (before === null) {
    const removed = await notesRemove(projectId, name, written);
    if (removed.status === "removed") return { done: true };
    return { done: false, why: removed.disk === null ? u.projectNoteGone(name) : u.projectNoteChangedSince(name) };
  }
  const saved = await notesWrite(projectId, name, before, written);
  if (saved.status === "saved") return { done: true };
  return { done: false, why: saved.disk === null ? u.projectNoteGone(name) : u.projectNoteChangedSince(name) };
}

/** The Undo of a delete: the note is written back if no note of that name exists since. */
async function undoDeleted(projectId: string, name: string, text: string): Promise<UndoOutcome> {
  const saved = await notesWrite(projectId, name, text, null);
  return saved.status === "saved" ? { done: true } : { done: false, why: messages(editMessages).undo.projectNoteBackSince(name) };
}

/** write_project_note: creates the note, or replaces its whole text; refused when the disk changed since it was looked at. */
async function writeNote(callerId: string, args: Record<string, unknown>): Promise<ToolResult> {
  const m = w();
  const name = nameOf(args.name);
  if (typeof name !== "string") return name;
  if (typeof args.text !== "string") return refused(args.text === undefined || args.text === null ? m.textMissing : m.textNotText);
  const { text } = args;
  const reach = reachOf(callerId);
  if (isRefusal(reach)) return reach;
  try {
    const { projectId, version } = await notesAgentVersion(callerId, name);
    const before = version === null ? null : await notesAgentRead(callerId, name);
    if (before === text) return said(m.unchanged(name));
    const written = await notesAgentWrite(callerId, name, text, version);
    if (written.status === "conflict") return refused(m.changedMeanwhile(name, "written"));
    const { version: kept } = written;
    agentChanged({
      agentId: callerId,
      workspaceId: reach.workspaceId,
      text: messages(editMessages).change.projectNoteWritten(actorOf(callerId), name),
      undo: () => undoWritten(projectId, name, kept, before),
    });
    return said(before === null ? m.created(name, text.length) : m.replaced(name, text.length));
  } catch (error) {
    return refused(errorText(error));
  }
}

/** delete_project_note: the note leaves the disk, its text kept for the Undo of this session. */
async function deleteNote(callerId: string, args: Record<string, unknown>): Promise<ToolResult> {
  const m = w();
  const name = nameOf(args.name);
  if (typeof name !== "string") return name;
  const reach = reachOf(callerId);
  if (isRefusal(reach)) return reach;
  try {
    const { projectId, version } = await notesAgentVersion(callerId, name);
    if (version === null) return refused(m.notFound(name));
    const removed = await notesAgentDelete(callerId, name, version);
    if (removed.status === "conflict") return refused(removed.disk === null ? m.notFound(name) : m.changedMeanwhile(name, "deleted"));
    const { text } = removed;
    agentChanged({
      agentId: callerId,
      workspaceId: reach.workspaceId,
      text: messages(editMessages).change.projectNoteDeleted(actorOf(callerId), name),
      undo: () => undoDeleted(projectId, name, text),
    });
    return said(m.deleted(name));
  } catch (error) {
    return refused(errorText(error));
  }
}

/** One call of the note-writing tools, by name; null when `name` is none of them. */
export function noteWriteTool(callerId: string, name: string, args: Record<string, unknown>): Promise<ToolResult> | null {
  switch (name) {
    case "write_project_note":
      return writeNote(callerId, args);
    case "delete_project_note":
      return deleteNote(callerId, args);
    default:
      return null;
  }
}
