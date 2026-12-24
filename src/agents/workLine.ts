import { onPersonSaid } from "@/engine/personSaid";
import { isDefaultTitle } from "@/nodes/terminal/launch";
import type { TerminalPayload } from "@/nodes/types";
import { nodesStore, terminalOf } from "@/store/nodes";
import { spawnedTask, taskSummary } from "./taskSummary";

/**
 * What an agent works on, in a line, beside its name wherever agents are listed: a sub-agent's task, else its own title.
 * "" when nothing says it yet: "Claude · my-app", the title the app gives, and its own name again say nothing.
 */
export function workLine(payload: TerminalPayload): string {
  const given = payload.title.trim();
  const title = given.toLowerCase() === payload.name.trim().toLowerCase() || isDefaultTitle(given, payload.agent, payload.cwd) ? "" : given;
  return spawnedTask({ ...payload, title })?.line ?? title;
}

/** Fewer words than this name no task: "yes", "go on". */
const TASK_WORDS = 3;

/**
 * A chat the person began has no CLI to title it: it takes its title from the first message of theirs that names a task,
 * while it still bears the one the app gave it. A command (`/compact`) is no task.
 */
function titleFromMessage(nodeId: string, text: string): void {
  const payload = terminalOf(nodesStore.getState().nodes[nodeId]);
  if (!payload || !isDefaultTitle(payload.title, payload.agent, payload.cwd)) return;
  const said = text.trim();
  if (said.startsWith("/") || said.split(/\s+/).length < TASK_WORDS) return;
  const title = taskSummary(said);
  if (title) nodesStore.getState().update(nodeId, { title });
}

/** For the app's life: returns what stops it. */
export const installChatTitles = (): (() => void) => onPersonSaid(titleFromMessage);
