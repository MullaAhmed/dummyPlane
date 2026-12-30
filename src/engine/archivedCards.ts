import { takeOff } from "@/agents/closeAnywhere";
import type { NodeRemoval } from "@/agents/nodeRemoval";
import { loadScene } from "@/canvas/sceneCache";
import { nodesStore, terminalOf } from "@/store/nodes";
import { screenWorkspaces } from "@/store/screen";
import { isCanvas } from "@/store/workspaces";
import { canvasFor, readCardsOf } from "./cardsAnywhere";
import { nodeOfThread } from "./nodes";
import { closedCardOf, openThread, type ChatCard } from "./openThread";
import type { Raw } from "./reducer";
import { shellStore } from "./roster";
import { connected } from "./sessions";
import { threadCommand } from "./threadCommand";

/*
 * The card of a chat that goes to the archive, and of one that leaves it: off its canvas, then back where it stood. The
 * app's own list and the Chat view's page (its commands pass by `./clientGate.ts`) both do it here, so that archiving is
 * one act wherever it is pressed.
 */

/** What was taken off for the archive, by thread: its Undo and "Restore from the archive" bring back the same card, of this run. */
const away = new Map<string, NodeRemoval>();

/**
 * The cards of these chats, by thread, on every canvas of every project, those not opened yet included. A canvas that
 * cannot be read is left out: its card stays, and says itself where its chat is.
 */
export async function standingCards(threadIds: readonly string[]): Promise<(ChatCard & { threadId: string })[]> {
  const canvases = screenWorkspaces().filter(isCanvas);
  await readCardsOf(threadIds).catch((error: unknown) => console.warn("a project could not be read: its chats' cards stay", error));
  await Promise.all(canvases.map(({ id }) => loadScene(id).catch((error: unknown) => console.warn("a canvas could not be read: its chats' cards stay", error))));
  const { nodes, isClosed } = nodesStore.getState();
  return Object.entries(nodes).flatMap(([nodeId, node]) => {
    const threadId = terminalOf(node)?.engine?.threadId;
    return threadId && threadIds.includes(threadId) && !isClosed(nodeId) ? [{ nodeId, workspaceId: node.workspaceId, threadId }] : [];
  });
}

/** Takes the cards of these archived chats off their canvases. */
export async function putCardsAway(threadIds: readonly string[]): Promise<void> {
  for (const { workspaceId, nodeId, threadId } of await standingCards(threadIds)) {
    await loadScene(workspaceId).catch(() => undefined);
    const removal = takeOff(workspaceId, [nodeId]);
    if (removal) away.set(threadId, removal);
  }
}

/** How long the engine's list has to tell of a chat that just left the archive. */
const LISTED_MS = 8_000;

function listed(threadId: string): Promise<void> {
  const there = () => shellStore.getState().shell.records[threadId] !== undefined;
  if (there()) return Promise.resolve();
  return new Promise((resolve) => {
    const end = () => {
      clearTimeout(late);
      off();
      resolve();
    };
    const off = shellStore.subscribe(() => there() && end());
    const late = setTimeout(end, LISTED_MS);
  });
}

/** The folder thread `threadId` works in, as the engine's list says it. */
function folderOfThread(threadId: string): string | undefined {
  const { records, archived, projects } = shellStore.getState().shell;
  const record = records[threadId] ?? archived[threadId];
  const text = (value: unknown) => (typeof value === "string" && value ? value : undefined);
  return text(record?.worktreePath) ?? text(projects[text(record?.projectId) ?? ""]?.workspaceRoot);
}

/** A card for the chat `threadId`, on a canvas of its own project, on screen or not; else where `otherwise` says. Null where there is none. */
export async function placeCard(threadId: string, otherwise: () => Awaited<ReturnType<typeof canvasFor>> = () => null): Promise<ChatCard | null> {
  const folder = folderOfThread(threadId);
  const at = (folder ? await canvasFor(folder) : null) ?? otherwise();
  return at ? openThread(at.workspaceId, threadId, at.center) : null;
}

/** Brings back the cards of these chats, out of the archive again: the one taken off, where it stood, else a new one. A chat that has one keeps it. */
export async function bringCardsBack(threadIds: readonly string[]): Promise<void> {
  await readCardsOf(threadIds);
  for (const threadId of threadIds) {
    const removal = away.get(threadId);
    away.delete(threadId);
    // One on a canvas the person closed is there still: nothing opens that canvas but them.
    if (nodeOfThread(threadId) || closedCardOf(threadId)) continue;
    if (removal?.restore() === "back") continue;
    await listed(threadId);
    await placeCard(threadId);
  }
}

/** The one press of a chat that says it is archived: out of the archive, and its card back. Rejects with the engine's words. */
export async function takeOutOfArchive(threadId: string): Promise<void> {
  await threadCommand(threadId, { type: "thread.unarchive" });
  await bringCardsBack([threadId]);
}

/** When the engine is asked whether it did what the page sent, each after the one before (ms): some 20 s in all. */
const ASKED_AFTER = [150, 250, 400, 800, 1_500, 3_000, 5_000, 8_000];

/**
 * After the gate let the page's archive of `threadId` through, or its undoing: waits until the engine did it, then does the
 * same with the card as the app's list. The engine may still refuse (a chat at work): then nothing moves.
 */
export async function followArchive(threadId: string, archived: boolean): Promise<void> {
  for (const wait of ASKED_AFTER) {
    await new Promise((resolve) => setTimeout(resolve, wait));
    const now = await isArchived(threadId).catch(() => undefined);
    if (now === archived) return archived ? putCardsAway([threadId]) : bringCardsBack([threadId]);
  }
}

async function isArchived(threadId: string): Promise<boolean | undefined> {
  const answered = (await (await connected()).call("orchestration.getThreadProjection", { threadId, fields: ["runs"] })) as Raw;
  const thread = (((answered.projection as Raw | undefined) ?? answered).thread ?? undefined) as Raw | undefined;
  return thread ? typeof thread.archivedAt === "string" : undefined;
}
