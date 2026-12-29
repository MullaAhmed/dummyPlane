/**
 * Opens an upstream thread link in dummyPlane (the user, 2026-12-22), wherever it came from: pasted or dropped on the canvas,
 * the palette's "Open a link", a click in a chat, a terminal or the browser pane, an agent's open_conversation, or
 * `dummyplane://open?url=…` from outside. A link only opens or shows a thread: it never sends, starts, approves or
 * passes anything, and its ids are all that is read of it (`./t3Link.ts`).
 * - Our engine's thread: that chat, on the canvas and in the Chat view, through `openConversation`, which keeps the
 *   gate on imports nobody set up. One from outside that would bring such a conversation in asks the person first.
 * - The person's own upstream app's: shown read-only, with "Continue in dummyPlane" (`./homeThread.ts`).
 * - Anything else: said plainly.
 */
import { toast } from "sonner";
import { viewportCenter } from "@/agents/placement";
import { canvasStore } from "@/canvas/canvasStore";
import { openConversation, type Opened } from "@/engine/conversations";
import { heldImport } from "@/engine/imports";
import { shellStore } from "@/engine/roster";
import { connected } from "@/engine/sessions";
import { messages } from "@/i18n";
import { toastError } from "@/lib/errorToast";
import { currentWorkArea } from "@/shell/lane";
import { screenTabId, screenWorkspaces } from "@/store/screen";
import { isCanvas } from "@/store/workspaces";
import { showHomeThread } from "./homeThread";
import { linkMessages } from "./messages";
import { ownerOf } from "./resolve";
import { showChatThread } from "./showChat";
import { parseLink, type T3ThreadRef } from "./t3Link";

/** Who gives the link: the person in dummyPlane, or a program outside it (the browser, Windows): never trusted. */
export type LinkSource = "person" | "outside";

/** How long a link waits for the engine before it says it cannot tell. */
const ENGINE_MS = 20_000;

const t = () => messages(linkMessages);

/** The canvas a link opens on: the one on screen, else the project's first. */
function canvasNow(): string | null {
  const activeId = screenTabId();
  const workspaces = screenWorkspaces();
  const active = workspaces.find((workspace) => workspace.id === activeId);
  if (active && isCanvas(active)) return active.id;
  return workspaces.find(isCanvas)?.id ?? null;
}

/** Whether opening `threadId` would bring a conversation in through the gate, as a held import does. */
export function bringsIn(threadId: string): boolean {
  const { records, archived } = shellStore.getState().shell;
  return heldImport(threadId, records[threadId] ?? archived[threadId]);
}

/** The person's yes, on a toast that stays until they answer; no when they close it. */
function askBringIn(): Promise<boolean> {
  const m = t().bringIn;
  return new Promise((resolve) => {
    let answered = false;
    const answer = (yes: boolean) => {
      if (answered) return;
      answered = true;
      resolve(yes);
    };
    toast.info(m.title, {
      description: m.next,
      duration: Infinity,
      action: { label: m.yes, onClick: () => answer(true) },
      cancel: { label: m.no, onClick: () => answer(false) },
      onDismiss: () => answer(false),
      onAutoClose: () => answer(false),
    });
  });
}

/** Opens our engine's thread `threadId` on canvas `workspaceId`, and shows it. */
async function openOwn(threadId: string, workspaceId: string, source: LinkSource): Promise<Opened> {
  if (source === "outside" && bringsIn(threadId) && !(await askBringIn())) return { ok: false, why: "" };
  const opened = await openConversation({ thread: threadId }, { workspaceId, center: viewportCenter(canvasStore.getState().view, currentWorkArea()) });
  // Its card is on the canvas now (a held import passed the gate first): the Chat view shows it.
  if (opened.ok) await showChatThread(threadId);
  return opened;
}

/** Opens the thread `ref` names (see above). Says what went wrong itself; resolves when it is done. */
export async function openThreadLink(ref: T3ThreadRef, source: LinkSource): Promise<void> {
  const m = t();
  const workspaceId = canvasNow();
  if (!workspaceId) return void toastError(m.openFailed, { next: m.noCanvas });
  const connection = await connected(ENGINE_MS).catch(() => null);
  const owner = await ownerOf(ref, connection);
  if (owner === "engine") {
    const opened = await openOwn(ref.threadId, workspaceId, source);
    if (!opened.ok && opened.why) toastError(m.openFailed, { next: opened.why });
    return;
  }
  if (owner === "t3-home") return showHomeThread(ref, workspaceId);
  toastError(m.unknown, { next: connection ? m.unknownNext(ref.environmentId) : m.noEngine });
}

/** Opens `text` if it is a thread link (either form); false when it is not one, and nothing was done. */
export function openLinkText(text: string, source: LinkSource): boolean {
  const ref = parseLink(text);
  if (!ref) return false;
  void openThreadLink(ref, source);
  return true;
}
