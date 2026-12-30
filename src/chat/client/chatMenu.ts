/**
 * A chat's menu is one in the card's ⋯ and in the Chat view. The view's page orders it (`t3/chatMenu.ts`); what only
 * the app can do is told to it here, each row under the card's own name and greyed with the card's reason, and run here
 * when the page asks. A paired browser has no app to ask: it gets none of those rows, but why its own are greyed.
 */
import { toast } from "sonner";
import { labelOf, runCommand, type CommandContext } from "@/commands/command";
import { COMMANDS } from "@/commands/registry";
import { whenSceneReady } from "@/canvas/sceneReady";
import { duplicateTerminal } from "@/agents/terminals";
import { readCardsOf } from "@/engine/cardsAnywhere";
import { menuFor } from "@/engine/manage/menu";
import { chatChanges } from "@/engine/manage/live";
import { messages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { goToPlane } from "@/notifications/go";
import { nodesStore, nodeNameOf } from "@/store/nodes";
import { projectIdOf } from "@/store/places";
import { isOnScreen } from "@/store/screen";
import { closeChatView } from "../chatViewStore";
import { chatListMessages } from "../list/messages";

/** The commands of the registry the view's menu carries (the page's own rows are not among them). */
export const APP_ROWS = [
  "terminal.review",
  "terminal.note",
  "terminal.duplicate",
  "terminal.copyDummyPlaneLink",
  "terminal.link",
  "terminal.leaveGroup",
  "chat.restart",
  "chat.compact",
  "terminal.terminalView",
  "terminal.terminalViewRemote",
  "chat.stop",
] as const;
type AppRow = (typeof APP_ROWS)[number];

/** Those whose result is seen on the canvas alone: the view goes to the card first. */
const ON_CANVAS: readonly AppRow[] = ["terminal.duplicate", "terminal.link", "terminal.terminalView", "terminal.terminalViewRemote"];

const contextOf = (nodeId: string): CommandContext => ({ project: true, workspaceId: nodesStore.getState().nodes[nodeId]?.workspaceId ?? null, terminalCount: 1, terminalId: nodeId });

/** The words and reasons of the rows of a chat's card, as the view's menu says them. */
export function chatMenuOf(nodeId: string, threadId: string) {
  const ctx = contextOf(nodeId);
  const rows = APP_ROWS.flatMap((id) => {
    const command = COMMANDS.find((one) => one.id === id);
    if (!command || !command.available(ctx)) return [];
    const why = command.disabled?.(ctx) ?? null;
    return [{ id, label: labelOf(command, ctx), ...(why === null ? {} : { off: why }), ...(command.tone === "danger" ? { danger: true as const } : {}) }];
  });
  // Why a row of the page's own is greyed, as the app's list says it.
  const chat = chatChanges.view()[threadId];
  const { greyed } = messages(chatListMessages);
  const off: Record<string, string> = {};
  for (const item of chat ? menuFor([chat], { now: new Date().toISOString(), groupsOn: false }) : []) {
    if (item.disabled === null) continue;
    if (item.id === "settle" || item.id === "snooze" || item.id === "archive") off[item.id] = greyed[item.disabled];
    if (item.id === "markUnread") off["mark-unread"] = greyed[item.disabled];
  }
  return { rows, off };
}

/** The names of the page's own rows, as the card says them. */
export function chatMenuWords() {
  const { menu } = messages(chatListMessages);
  const named = (id: string) => {
    const command = COMMANDS.find((one) => one.id === id);
    return command ? labelOf(command, { project: true, workspaceId: null, terminalCount: 0, terminalId: null }) : id;
  };
  return {
    find: named("chat.find"),
    rename: named("terminal.rename"),
    pin: menu.pin,
    unpin: menu.unpin,
    settle: menu.settle,
    unsettle: menu.unsettle,
    snooze: menu.snooze,
    unsnooze: menu.unsnooze,
    "mark-unread": menu.markUnread,
    archive: menu.archive,
    "copy-thread": named("terminal.copyLink"),
  } as Record<string, string>;
}

/** The workspace on screen, its canvas drawn, so that what is made beside a card has a place. */
async function onItsCanvas(nodeId: string) {
  const record = nodesStore.getState().nodes[nodeId];
  if (!record) return;
  closeChatView();
  await goToPlane({ projectId: projectIdOf(record.workspaceId), workspaceId: record.workspaceId, nodeId }, nodeNameOf(record));
  await new Promise<void>((ready) => whenSceneReady(record.workspaceId, ready));
}

/**
 * The page asks for a row of the app's (`{ threadId, id }`). `showNotes` opens the view's Notes panel: a quick note of
 * a chat on the canvas on screen stays in the view.
 */
export async function runChatRow(said: unknown, nodeOf: (threadId: string) => string | undefined, showNotes: () => void) {
  const { threadId, id } = (said ?? {}) as { threadId?: unknown; id?: unknown };
  const row = APP_ROWS.find((one) => one === id);
  if (typeof threadId !== "string" || !row) return;
  await readCardsOf([threadId]).catch((error: unknown) => console.warn("a project could not be read", error));
  const nodeId = nodeOf(threadId);
  const command = COMMANDS.find((one) => one.id === row);
  if (!nodeId || !command) return;
  const note = row === "terminal.note";
  const here = isOnScreen(nodesStore.getState().nodes[nodeId]?.workspaceId ?? "");
  if (ON_CANVAS.includes(row) || (note && !here)) await onItsCanvas(nodeId);
  const ctx = contextOf(nodeId);
  if (!command.available(ctx)) return;
  const why = command.disabled?.(ctx) ?? null;
  if (why !== null) return void toast.warning(labelOf(command, ctx), { description: why });
  // Duplicate reads the canvas itself; the others say their own failure.
  if (row === "terminal.duplicate") {
    const workspaceId = ctx.workspaceId;
    if (workspaceId) await duplicateTerminal(workspaceId, nodeId).catch((error: unknown) => toastError(labelOf(command, ctx), { error }));
    return;
  }
  runCommand(command, ctx);
  if (note && here) showNotes();
  // The page holds the keyboard: the drawer takes it, so that Escape closes it, and gives it back to the page.
  if (row === "terminal.review") requestAnimationFrame(() => document.querySelector<HTMLElement>("[data-review]")?.focus());
}
