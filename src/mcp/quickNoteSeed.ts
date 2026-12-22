import { onPersonSaid } from "@/engine/personSaid";
import { onAgentPrompt } from "@/ipc/activity";
import { messages } from "@/i18n";
import { seedAgentNote, seedNoteText } from "@/nodes/note/agentNote";
import { noteMessages } from "@/nodes/note/messages";
import { offersQuickNote } from "./agentTools";

/**
 * A top agent's quick note stands beside it as soon as the user's first
 * prompt reaches it (its hooks say so: `agent-prompt`), seeded with the
 * prompt's first words, and the agent's own quick_note replaces it: an agent
 * that first reads, searches or loads its tools no longer leaves the user
 * without a note for a minute, nor one that answers a short question without
 * writing any. Once per process of the terminal: a note the user deletes is
 * not seeded again, a terminal started again is. An agent whose canvas is not
 * loaded (another project's) is seeded by a later prompt, once it is.
 */
const prompted = new Set<string>();

/** dummyPlane's own messages (a report, a link, a sub-agent's task), pasted or typed: not the user's task. */
const FROM_DUMMYPLANE = /^\s*(?:<pasted_content[^>]*>\s*)?\[dummyPlane\b/;

export async function seedFromPrompt(nodeId: string, prompt: string): Promise<boolean> {
  if (prompted.has(nodeId) || FROM_DUMMYPLANE.test(prompt)) return false;
  prompted.add(nodeId);
  if (!offersQuickNote(nodeId)) return false;
  const seeded = await seedAgentNote(nodeId, seedNoteText(prompt) ?? messages(noteMessages).seedFallback);
  if (seeded === "noCanvas") prompted.delete(nodeId);
  return seeded === "written";
}

/** The terminal's process ended: the next one's first prompt seeds its note again, if it has none. */
export const forgetPrompted = (nodeId: string) => prompted.delete(nodeId);

/** A terminal's prompt, from its hooks, and a chat's message, from its field (a chat has no hooks to tell it). */
export async function installQuickNoteSeed(): Promise<() => void> {
  const fromChats = onPersonSaid((nodeId, text) => void seedFromPrompt(nodeId, text));
  const fromTerminals = await onAgentPrompt(({ nodeId, prompt }) => void seedFromPrompt(nodeId, prompt));
  return () => {
    fromChats();
    fromTerminals();
  };
}
