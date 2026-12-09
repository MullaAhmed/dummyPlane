import { call } from "@/ipc/invoke";
import type { OpenedFile, WriteOutcome } from "@/ipc/studio";

export interface Note {
  name: string;
  text: string;
  version: string;
}

/** `skipped`: the notes left out, binary, too big, or past the limits. */
export interface NoteList {
  notes: Note[];
  skipped: number;
}

export interface AgentNote {
  name: string;
  /** Attached to the caller's group, or to the groups of a fleet's agents. */
  attached: boolean;
}

export const notesAll = (projectId: string) => call<NoteList>("notes_all", { projectId });
export const notesRead = (projectId: string, name: string) => call<OpenedFile>("notes_read", { projectId, name });
/** Null when the note no longer exists. */
export const notesVersion = (projectId: string, name: string) => call<string | null>("notes_version", { projectId, name });
export const notesWrite = (projectId: string, name: string, text: string, expected: string | null) =>
  call<WriteOutcome>("notes_write", { projectId, name, text, expected });
/** The project is that of the first node. */
export const notesAgentList = (nodeIds: readonly string[]) => call<AgentNote[]>("notes_agent_list", { nodeIds });
export const notesAgentRead = (nodeId: string, name: string) => call<string>("notes_agent_read", { nodeId, name });

/** `projectId`: the id of the caller's own project, kept for an Undo that may come once the caller's node is gone. */
export interface AgentNoteVersion {
  projectId: string;
  /** Null when there is no such note. */
  version: string | null;
}

/** `text`: what a removed note held, to write it back. `disk`: the version found instead; null when the note is gone. */
export type RemoveOutcome = { status: "removed"; text: string } | { status: "conflict"; disk: string | null };

/** The project is the caller's own node's. */
export const notesAgentVersion = (nodeId: string, name: string) => call<AgentNoteVersion>("notes_agent_version", { nodeId, name });
/** Writes the note if the disk still holds `expected` (null: no note yet); never over what changed meanwhile. */
export const notesAgentWrite = (nodeId: string, name: string, text: string, expected: string | null) =>
  call<WriteOutcome>("notes_agent_write", { nodeId, name, text, expected });
/** Deletes the note from the disk if it still holds `expected`; a link or a note that cannot be read is refused. */
export const notesAgentDelete = (nodeId: string, name: string, expected: string | null) =>
  call<RemoveOutcome>("notes_agent_delete", { nodeId, name, expected });
/** The same by project: the Undo of an agent's new note. */
export const notesRemove = (projectId: string, name: string, expected: string | null) =>
  call<RemoveOutcome>("notes_remove", { projectId, name, expected });
