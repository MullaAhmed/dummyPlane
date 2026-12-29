import { saidTitle } from "@/agents/workLine";
import type { TerminalPayload } from "@/nodes/types";

/**
 * What an agent is on, in its card's words: its step under way, else its task (its card's title, where that is more
 * than its name). What a row of the Chat view's list says under the agent's name, in the app's own list and in the page's
 * (`../client/bridge.ts`): a name and a dot alone say nothing of the work.
 */
export function doingOf(payload: Pick<TerminalPayload, "steps" | "title" | "name">): string | undefined {
  const step = payload.steps?.find(({ state }) => state === "en_cours")?.title;
  if (step !== undefined) return step;
  const title = saidTitle(payload.title ?? "");
  return title && title.toLocaleLowerCase() !== payload.name?.toLocaleLowerCase() ? title : undefined;
}
