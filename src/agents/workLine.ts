import { onPersonSaid } from "@/engine/personSaid";
import { defaultTitle, isDefaultTitle } from "@/nodes/terminal/launch";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore, terminalOf } from "@/store/nodes";
import { clip, spawnedTask, taskSummary } from "./taskSummary";

/**
 * What an agent works on, in a line, beside its name wherever agents are listed: a sub-agent's task, else its own title.
 * "" when nothing says it yet: "Claude · my-app", the title the app gives, and its own name again say nothing.
 */
export function workLine(payload: TerminalPayload): string {
  const given = payload.title.trim();
  const title = given.toLowerCase() === payload.name.trim().toLowerCase() || isDefaultTitle(given, payload.agent, payload.cwd) ? "" : given;
  return spawnedTask({ ...payload, title })?.line ?? title;
}

/** Fewer words than this in a message name no task: "yes", "go on". */
const TASK_WORDS = 3;
/** A chat's name at its longest, what a card's header holds. */
const TITLE_CHARS = 48;
/** What stands in a message for a picture, a file or a paste: none of its words. */
const MARKERS = /\[(?:image|file|pasted text)\b[^\]\n]*\]/gi;
/** A greeting or a filler before the task, beyond what `taskSummary` takes off. */
const OPENERS = /^\s*(?:(?:hey|hi|hello|ok|okay|so|also|and)\b[,!.:]?\s+)+/i;

/** A short name for the task `text` says, "" when fewer than `words` words of it are left. */
function shortTitle(text: string, words: number): string {
  const said = text.replace(MARKERS, " ").trim().replace(OPENERS, "");
  // A list marker with nothing but a picture after it is no word.
  if (said.split(/\s+/).filter((word) => /\p{L}/u.test(word)).length < words) return "";
  const line = taskSummary(said);
  const title = clip(line, TITLE_CHARS);
  return title.charAt(0).toLocaleUpperCase() + title.slice(1);
}

/**
 * The title of a chat that turns to another conversation (`@/engine/switchConversation`), when the one it bears is the
 * app's, made of the old one's words: `first`, the new one's first message, names it, else its next message will. One
 * the person, a parent or a note gave stays.
 */
export function retitled(payload: TerminalPayload, first: string | undefined): Partial<TerminalPayload> {
  if (!payload.autoTitle || payload.title !== payload.autoTitle) return {};
  const title = first && !first.startsWith("/") ? shortTitle(first, 1) : "";
  return title ? { title, autoTitle: title } : { title: defaultTitle(payload.agent, payload.cwd), autoTitle: undefined };
}

/**
 * A title as it is said. One that still holds a picture's mark is a raw first message, saved before chats got short
 * names: it is said as the name it would get now, "" with no word left. Any other title is what someone wrote.
 */
export const saidTitle = (title: string): string => (title.search(MARKERS) < 0 ? title : shortTitle(title, 1));

/**
 * A chat the person began has no CLI to title it: it takes a short name from the first message of theirs that names a
 * task, while it still bears the one the app gave it. A command (`/compact`) is no task.
 */
function titleFromMessage(nodeId: string, text: string): void {
  const payload = terminalOf(nodesStore.getState().nodes[nodeId]);
  if (!payload || !isDefaultTitle(payload.title, payload.agent, payload.cwd) || text.trim().startsWith("/")) return;
  const title = shortTitle(text, TASK_WORDS);
  // "" stays "": its note has had its say (`titleFromNote`).
  if (title) nodesStore.getState().update(nodeId, { title, autoTitle: payload.autoTitle === "" ? "" : title });
}

/**
 * The first line of an agent's first quick note is its task's name, better said than the message's start: it takes the
 * place of a title the app made, never of one the person or a parent agent gave, and only once, so that a later note
 * on another subject renames nothing. The note the app seeds from the prompt (`@/mcp/quickNoteSeed`) does not come here.
 */
export function titleFromNote(nodeId: string, note: string): void {
  const payload = terminalOf(nodesStore.getState().nodes[nodeId]);
  if (!payload || payload.autoTitle === "") return;
  if (payload.title !== payload.autoTitle && !isDefaultTitle(payload.title, payload.agent, payload.cwd)) return;
  const title = shortTitle(note.trim().split("\n")[0], 1);
  nodesStore.getState().update(nodeId, title ? { title, autoTitle: "" } : { autoTitle: "" });
}

/** For the app's life: returns what stops it. */
export const installChatTitles = (): (() => void) => onPersonSaid(titleFromMessage);
