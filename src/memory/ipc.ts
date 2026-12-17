import { getSetting, setSetting } from "@/ipc/db";
import { call } from "@/ipc/invoke";
import type { OpenedFile, WriteOutcome } from "@/ipc/studio";
import type { RemoveOutcome } from "@/notes/ipc";

/**
 * The project's memory (docs/design/memory-panel.md): the user's standing instructions and what agents learned,
 * plain Markdown under `.dummyplane/memory/` in the project's folder. The instructions for every project are the
 * user's own, not a repo's: a setting of dummyPlane's.
 */

/** What an agent saved: one file under `.dummyplane/memory/learned/`. */
export interface Fact {
  /** The file's name, without `.md`. */
  name: string;
  /** Who saved it; empty for a file written by hand. */
  by: string;
  /** When, as an ISO timestamp; empty for a file written by hand. */
  at: string;
  /** A word or two that groups it. */
  about: string;
  text: string;
  version: string;
}

/** The facts, the newest first. `skipped`: the files left out, unreadable or past the limits. */
export interface FactList {
  facts: Fact[];
  skipped: number;
}

/** The memory of the project a node belongs to, for the agent tools. */
export interface AgentMemory {
  /** Kept for an Undo that may come once the caller's node is gone. */
  projectId: string;
  /** This project's instructions; empty when there are none. */
  instructions: string;
  facts: Fact[];
  skipped: number;
}

/** What `write_fact` takes besides the text: who saves it, when, and what it is about. */
export interface FactFields {
  by: string;
  at: string;
  about: string;
  text: string;
}

/** The limits the backend holds (`src-tauri/src/memory.rs`), said here for the tools' answers and the panel's lines. */
export const MAX_FACTS = 300;
export const MAX_FACT_CHARS = 500;
export const MAX_ABOUT_CHARS = 40;
/** How much of the instructions, both scopes together, a new session reads at launch. */
export const LAUNCH_INSTRUCTIONS_CHARS = 4_000;
/** How many learned facts a new session reads at launch, one line each: the newest, until 20 lines or 6,000 characters (`memory::launch_block`). */
export const LAUNCH_FACT_LINES = 20;
export const LAUNCH_FACTS_CHARS = 6_000;

/** Null when the project has no instructions yet. */
export const memoryInstructions = (projectId: string) => call<OpenedFile | null>("memory_instructions", { projectId });
export const memoryInstructionsVersion = (projectId: string) => call<string | null>("memory_instructions_version", { projectId });
/** Writes them if the disk still holds `expected` (null: no file yet). */
export const memoryWriteInstructions = (projectId: string, text: string, expected: string | null) =>
  call<WriteOutcome>("memory_write_instructions", { projectId, text, expected });

export const memoryLearned = (projectId: string) => call<FactList>("memory_learned", { projectId });
/** Writes the fact if the disk still holds `expected` (null: no fact of that name yet). */
export const memoryWriteFact = (projectId: string, name: string, fact: FactFields, expected: string | null) =>
  // Each argument by its name: the IPC contract's test reads them from this object (scripts/ipc-contract.test.mjs).
  call<WriteOutcome>("memory_write_fact", { projectId, name, by: fact.by, at: fact.at, about: fact.about, text: fact.text, expected });
/** Deletes the fact if the disk still holds `expected`; `text` is the file as it was. */
export const memoryRemoveFact = (projectId: string, name: string, expected: string | null) =>
  call<RemoveOutcome>("memory_remove_fact", { projectId, name, expected });

/** The project is the caller's own node's. */
export const memoryAgent = (nodeId: string) => call<AgentMemory>("memory_agent", { nodeId });

/** The same key the backend reads at a session's launch (`memory::GLOBAL_INSTRUCTIONS_KEY`). */
const GLOBAL_KEY = "memory.instructions";

/** The user's instructions for every project; empty when there are none. */
export async function globalInstructions(): Promise<string> {
  const saved = await getSetting<unknown>(GLOBAL_KEY);
  return typeof saved === "string" ? saved : "";
}
export const saveGlobalInstructions = (text: string) => setSetting(GLOBAL_KEY, text);
