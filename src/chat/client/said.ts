/**
 * The word and mark of a chat's state as the app says them (the Agents panel, the card: `pillOf`), for the Chat view's
 * list (t3/needsYou.ts `standOf`): one chat, one word, in both views.
 */
import { DOT_OF_TONE } from "@/nodes/terminal/StatusDot";
import { pillActivity, pillOf } from "@/nodes/terminal/pill";
import { isAsleep, type TerminalPayload } from "@/nodes/types";
import type { AgentActivity } from "@/store/agentActivity";
import type { TerminalStatus } from "@/store/terminalStatus";

/**
 * Undefined for a chat the app knows nothing of now (a canvas not read this run, with no report): the page's own status
 * holds there. One with a report but no status is at rest with it: Done, Blocked or Failed.
 */
export function saidOf(status: TerminalStatus | undefined, activity: AgentActivity | undefined, payload: TerminalPayload) {
  const report = payload.lastReport?.status;
  const asleep = isAsleep(payload);
  if (!status && !report && !asleep) return undefined;
  const now: TerminalStatus = status ?? (asleep ? { state: "stopped" } : { state: "running" });
  const pill = pillOf(now, status ? pillActivity(now, activity) : "idle", false, report, asleep);
  return { word: pill.label, dot: DOT_OF_TONE[pill.tone] };
}
