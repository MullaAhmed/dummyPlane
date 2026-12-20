import { messages } from "@/i18n";
import { agentMessages } from "@/mcp/messages";
import { codexUp } from "@/mission/ready";
import { freshText } from "@/nodes/terminal/registry";
import { agentActivityStore } from "@/store/agentActivity";
import { nodesStore, sessionOf } from "@/store/nodes";
import { isRunning } from "@/store/terminalStatus";
import { dialogOf, type DialogKind, type ScreenDialog } from "./dialogScreen";

export type { DialogKind, ScreenDialog } from "./dialogScreen";

/** A dialog an agent waits on: as its screen showed it, since when, and when Claude Code refuses it by itself. */
export interface PendingDialog extends ScreenDialog {
  /** Wall-clock ms: when it began to wait. */
  since: number;
  /** Wall-clock ms: when Claude Code refuses the request by itself (an unattended session's permission request). */
  blocksAt?: number;
}

function dated(dialog: ScreenDialog, since: number, readAt = Date.now()): PendingDialog {
  return { ...dialog, since, ...(dialog.blocksInMs !== undefined ? { blocksAt: readAt + dialog.blocksInMs } : {}) };
}

/**
 * The `held` of a readiness probe (`@/mission/ready`) for node `nodeId`: while a dialog holds its session from
 * opening, its agent waits for the user (its pill, the counts, its parent's line: `@/mission/events`); `then` hears it too.
 */
export function holdFor(
  nodeId: string,
  then?: (dialog: ScreenDialog | null) => void,
  /** What the person reads of the dialog, when it is not its own words (`./firstQuestion`: what a first question is for). */
  say?: (dialog: ScreenDialog) => string | undefined,
): (dialog: ScreenDialog | null) => void {
  return (dialog) => {
    const now = Date.now();
    const waiting = dialog && { activity: "waiting" as const, since: now, message: say?.(dialog) ?? dialog.question ?? dialog.title, dialog: dated(dialog, now, now) };
    agentActivityStore.getState().hold(nodeId, waiting);
    then?.(dialog);
  };
}

/** Whether a dialog read on its screen holds node `nodeId`'s session from opening (`holdFor`); a wait kept after a pick (`keepWaiting`) does not. */
export function heldByDialog(nodeId: string): boolean {
  const { under, activities } = agentActivityStore.getState();
  return nodeId in under && activities[nodeId]?.kept !== true;
}

/** How often the waits kept after a pick look at their dialog again. */
export const KEPT_LOOK_MS = 1000;

/** The waits kept after a pick (`keepWaiting`), by agent: when they were kept. */
const kept = new Map<string, number>();
let keptTimer: ReturnType<typeof setInterval> | undefined;

/**
 * Keeps node `nodeId` waiting on the dialog still drawn on its screen after a parent's or a Decider's pick: a question
 * of several parts (Claude's tabs, then its Submit) takes one pick per part, but the first key already reads as the
 * answer to its CLI's hooks, after which the agent would pass for at work, then at rest, with the rest of its dialog
 * still to answer. Its wait goes on as it began (`since`), its CLI's own activity held under it, until the dialog leaves
 * its screen, its process ends, or its CLI starts a new wait (`lookAtKept`).
 */
export function keepWaiting(nodeId: string, since: number, message?: string) {
  agentActivityStore.getState().hold(nodeId, { activity: "waiting", since, ...(message ? { message } : {}), kept: true });
  kept.set(nodeId, Date.now());
  keptTimer ??= setInterval(lookAtKept, KEPT_LOOK_MS);
}

/** Lets go of each wait kept after a pick whose dialog is gone, whose process ended, or whose CLI started a new wait. */
export function lookAtKept() {
  const { activities, under, hold } = agentActivityStore.getState();
  for (const [nodeId, at] of kept) {
    const rust = under[nodeId];
    const stillKept = activities[nodeId]?.kept === true && nodeId in under;
    const newWait = rust?.activity === "waiting" && rust.since > at;
    const drawn = isRunning(nodeId) && dialogOf(freshText(nodeId, 50), sessionOf(nodesStore.getState().nodes[nodeId])?.agent) !== null;
    if (stillKept && drawn && !newWait) continue;
    kept.delete(nodeId);
    if (stillKept) hold(nodeId, null);
  }
  if (kept.size === 0 && keptTimer !== undefined) {
    clearInterval(keptTimer);
    keptTimer = undefined;
  }
}

/**
 * Whether a question or a permission request stands on node `nodeId`'s screen now, whatever its activity says: text
 * typed there would be the answer, and its Enter would send it. The activity alone does not tell: the first key of an
 * answer ends the wait (Rust's `input`), with the other parts of the question still to answer, and Claude's hook says
 * a question waits seconds after it is drawn.
 */
export function dialogOnScreen(nodeId: string): boolean {
  if (!isRunning(nodeId)) return false;
  const agent = sessionOf(nodesStore.getState().nodes[nodeId])?.agent;
  const screen = freshText(nodeId, 50);
  // Codex's prompt stands close under its conversation, whose last line may name a dialog's keys.
  return dialogOf(screen, agent) !== null && !(agent === "codex" && codexUp(screen));
}

/**
 * The dialog node `nodeId`'s agent waits on, or null when it waits on none: the one that holds its session from
 * opening (`holdFor`), or the one its screen shows while its CLI says it waits for the user (Claude's permission
 * request or question, from its hooks), read now. Its text is the agent's terminal's: untrusted.
 */
export function pendingDialog(nodeId: string): PendingDialog | null {
  const now = agentActivityStore.getState().activities[nodeId];
  if (now?.activity !== "waiting" || !isRunning(nodeId)) return null;
  if (now.dialog) return now.dialog;
  const read = dialogOf(freshText(nodeId, 50), sessionOf(nodesStore.getState().nodes[nodeId])?.agent);
  if (read) return dated(read, now.since);
  // Its screen unread (not drawn here yet): its CLI's own words.
  const kind: DialogKind = /permission/i.test(now.message ?? "") ? "permission" : "question";
  return { kind, title: now.message ?? "", options: [], since: now.since };
}

/** "1:50" */
const clock = (ms: number) => {
  const seconds = Math.ceil(ms / 1000);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
};

/** What an agent waits on, for the line its parent reads; undefined when nothing tells. */
export function dialogText(dialog: PendingDialog | null, now = Date.now()): string | undefined {
  if (!dialog) return undefined;
  const t = messages(agentMessages).dialogs;
  const what =
    dialog.kind === "permission"
      ? t.permission([dialog.title, dialog.detail && `(${dialog.detail})`].filter(Boolean).join(" "), dialog.question)
      : dialog.kind === "mcp" || dialog.kind === "login"
        ? t[dialog.kind](dialog.title)
        : t[dialog.kind](dialog.question ?? dialog.title);
  const left = dialog.blocksAt === undefined ? 0 : dialog.blocksAt - now;
  return left > 0 ? `${what}${t.blocks(clock(left))}` : what;
}
