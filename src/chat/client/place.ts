/**
 * Where the page was when the Chat view was left for the canvas: its address, so that the view opened again with nothing
 * asked for stands there, on a new chat not sent yet too. The page itself is not kept alive under the canvas (it draws,
 * and holds its memory and its socket, for nobody to see): it is loaded anew, and finds its open panel and its scroll in
 * its own storage (t3/place.ts).
 */
import { chatChanges } from "@/engine/manage/live";
import { screenProjectId } from "@/store/screen";
import { nodeOfThread, threadOfPath } from "./bridge";

let left: { path: string; projectId: string | null } | null = null;

export function notePlace(path: string) {
  left = { path, projectId: screenProjectId() };
}

const ENGINE_ID = /^[0-9a-f]{8}-[0-9a-f-]{27}$/i;

/**
 * The address to open the page on in place of thread `shown`'s, or undefined for that one: the place was of another
 * project's view, of an engine that is no more, or on a chat that is gone or whose card was closed since (opened, it
 * would be an empty new chat, or its card back).
 */
export function placeFor(environmentId: string, shown: string | undefined): string | undefined {
  if (!left || left.projectId !== screenProjectId() || left.path === "/" || !left.path.startsWith("/")) return undefined;
  const thread = threadOfPath(left.path, environmentId);
  if (thread === undefined) return ENGINE_ID.test(left.path.split("/")[1]) ? undefined : left.path;
  if (thread === shown || nodeOfThread(thread)) return left.path;
  const chat = chatChanges.view()[thread];
  return chat && (chat.inside || chat.archivedAt) ? left.path : undefined;
}
