import { createContext } from "react";
import type { ChatTool } from "@/engine/reducer";
import { chatMessages } from "./messages";

/** What kind of thing a step is: its icon, and what the folded line counts it as. */
export type StepKind = "run" | "edit" | "read" | "search" | "web" | "tool";

export interface StepWords {
  kind: StepKind;
  /** "Ran", "Editing"; null when the step's own words say it all. */
  verb: string | null;
  /** What it was done to. `code`: a command, a path, a pattern, in the mono face. */
  target: string;
  code: boolean;
}

/** Claude's own tools that come as plain tools, by what they do. The others are named by their title. */
const KINDS: Record<string, StepKind> = { Read: "read", NotebookRead: "read", Grep: "search", Glob: "search", LS: "search", WebFetch: "web", WebSearch: "web" };

/** Under way: the engine's words for it are "running" and "waiting" (on an answer). */
export const stepRuns = (step: Pick<ChatTool, "status">) => step.status === "running" || step.status === "waiting" || step.status === "pending";
export const stepStopped = (step: Pick<ChatTool, "status">) => step.status === "interrupted" || step.status === "cancelled";

/** The folder a chat works in, for the paths its steps show. */
export const ChatFolder = createContext("");

/** A path as a step shows it, with forward slashes: from the chat's folder when it is in it or told from it, else its last folders. */
export function shortPath(path: string, folder = ""): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  const home = folder.split(/[\\/]/).filter(Boolean);
  // Windows paths name one file in any case.
  if (home.length > 0 && parts.length > home.length && home.every((part, i) => part.toLowerCase() === parts[i].toLowerCase())) return parts.slice(home.length).join("/");
  if (!/^(?:[a-z]:)?[\\/]/i.test(path)) return parts.join("/") || path;
  return parts.slice(-3).join("/") || path;
}

/** "move_board_card" and "moveBoardCard" in words; a tool server's prefix left out. */
export function toolName(name: string): string {
  const words = name
    .replace(/^mcp__.+?__/, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function kindOf(step: Pick<ChatTool, "type" | "toolName">): StepKind {
  if (step.type === "command_execution") return "run";
  if (step.type === "file_change") return "edit";
  if (step.type === "file_search") return "search";
  if (step.type === "web_search") return "web";
  return KINDS[step.toolName ?? ""] ?? "tool";
}

const firstLine = (text: string) => text.split(/\r?\n/, 1)[0].trim();

export function stepWords(step: ChatTool, folder = ""): StepWords {
  const t = chatMessages.step;
  const kind = kindOf(step);
  const runs = stepRuns(step);
  const title = step.title ?? (step.toolName ? toolName(step.toolName) : "");
  const verbs: Partial<Record<StepKind, [string, string]>> = {
    run: [t.running, t.ran],
    edit: [t.editing, t.edited],
    read: [t.reading, t.read],
    search: [t.searching, t.searched],
    web: [t.fetching, t.fetched],
  };
  const verb = verbs[kind]?.[runs ? 0 : 1];
  const what = kind === "run" ? step.input : step.fileName ? shortPath(step.fileName, folder) : kind === "read" && step.input ? shortPath(step.input, folder) : step.input;
  // The engine's own steps ("Preparing workspace") say the same in their title and their input: no verb before them.
  if (!verb || !what || what === step.title) return { kind, verb: null, target: title || firstLine(step.input ?? "") || step.type, code: false };
  return { kind, verb, target: firstLine(what), code: true };
}

/** "Edited 2 files, ran 3 commands": the folded steps in one line, what changed the project first. */
export function workSummary(steps: readonly ChatTool[], files: number): string {
  const t = chatMessages.work;
  const count: Record<StepKind, number> = { run: 0, edit: 0, read: 0, search: 0, web: 0, tool: 0 };
  for (const step of steps) count[kindOf(step)] += 1;
  const parts = [
    files > 0 || count.edit > 0 ? t.edited(files || count.edit) : "",
    count.run > 0 ? t.ran(count.run) : "",
    count.read > 0 ? t.read(count.read) : "",
    count.search > 0 ? t.searched(count.search) : "",
    count.web > 0 ? t.opened(count.web) : "",
    count.tool > 0 ? t.other(count.tool) : "",
  ].filter(Boolean);
  const line = parts.join(", ");
  return line ? line.charAt(0).toUpperCase() + line.slice(1) : t.label;
}
