import type { Activity } from "@/ipc/activity";
import type { AgentActivity } from "@/store/agentActivity";
import type { TerminalStatus } from "@/store/terminalStatus";
import { messages } from "@/i18n";
import { nodesMessages } from "@/nodes/messages";
import { engineMessages } from "@/engine/messages";
import type { TerminalReportStatus } from "@/nodes/types";

export type PillTone = "live" | "ready" | "working" | "workingIndigo" | "waiting" | "starting" | "stopped" | "asleep" | "done" | "failed";

/**
 * The ink of a state's word where it stands beside its mark: only what asks for the person takes a colour (a wait, a
 * failure). Work, rest and sleep are the quiet ink, whatever surface says them.
 */
export const wordInk = (tone: PillTone): string => (tone === "waiting" ? "text-dp-wait" : tone === "failed" ? "text-dp-danger" : "");

/** A report reads like a status: done rests (ok), blocked waits for the user, failed is an error. */
const REPORT_TONES: Record<TerminalReportStatus, PillTone> = { done: "done", blocked: "waiting", failed: "failed" };

export interface Pill {
  label: string;
  tone: PillTone;
  /** Set when the pill tells what the agent's last report said (it is not at work). */
  report?: TerminalReportStatus;
}

/**
 * An agent's activity as its pill reads it; "left": Claude exited, its terminal is back at the shell;
 * "console": a plain console that runs and is not quiet; "deciding": an autonomous agent's wait the Decider answers
 * for the user (`@/store/deciderWaits`); "failed": a chat at rest whose last turn failed;
 * "interrupted": one whose last turn was cut off; "stoppedTurn": one whose last turn the person stopped.
 */
export type PillActivity = Activity | "left" | "console" | "deciding" | "failed" | "interrupted" | "stoppedTurn";

/**
 * What the pill reads of a terminal's activity: nothing unless its process runs. A plain shell (`shell`)
 * runs no agent and never waits: busy with a command it reads Working (the filled dot, as every busy
 * process), quiet it reads Ready, and never Waiting. The counts still never count it (src/agents/agentState.ts):
 * "Running" is no word of the state table.
 */
export function pillActivity(status: TerminalStatus, activity?: AgentActivity, shell = false): PillActivity | undefined {
  if (status.state !== "running") return undefined;
  if (activity?.left) return "left";
  if (shell) return activity?.activity === "idle" ? "idle" : "console";
  if (activity?.activity === "idle" && activity.failed !== undefined) return "failed";
  if (activity?.activity === "idle" && activity.interrupted) return activity.stop === "person" ? "stoppedTurn" : "interrupted";
  return activity?.deciding ? "deciding" : activity?.activity;
}

/**
 * The status pill of a terminal header: the process
 * state, and for a running process its activity. A running agent that is not at
 * work and whose last `report` stands has finished: done, blocked or failed
 * rather than Ready. As soon as it works again it is Working. One whose CLI still boots (`booting`) is Starting. A shell whose
 * Claude exited says so, whatever the shell does: the node has no agent.
 * `asleep`: an agent whose process dummyPlane stopped to free its memory, once finished
 * (`@/agents/finishedStop`) or idle (`@/agents/idleStop`): stopped, it still reads its report, else Asleep.
 */
export function pillOf(status: TerminalStatus, activity?: PillActivity, indigo = false, report?: TerminalReportStatus, asleep = false): Pill {
  const t = messages(nodesMessages).pill;
  // Before its report and its sleep: its card says so too, whatever it was at (`@/chat/chatWord`).
  if (status.state === "stopped" && status.unreached) return { label: t.failed, tone: "failed" };
  if (asleep && (status.state === "stopped" || status.state === "exited")) return report ? { label: t[report], tone: REPORT_TONES[report], report } : { label: t.asleepWord, tone: "asleep" };
  switch (status.state) {
    case "starting":
      return { label: t.starting, tone: "starting" };
    case "running":
      if (activity === "left") return { label: t.left, tone: "stopped" };
      // Its CLI's prompt is not up yet (./boot.ts): its output says Working, then Ready, long before it takes a line.
      // Read as a process whose activity is not known yet, as the counts read it (`agentStateOf`: active).
      if (status.booting) return { label: t.starting, tone: "live" };
      if (activity === "console") return { label: t.working, tone: "working" };
      if (activity === "working") return { label: t.working, tone: indigo ? "workingIndigo" : "working" };
      // It waits, but on the Decider, not on the user: no wait colour.
      if (activity === "deciding") return { label: t.deciding, tone: indigo ? "workingIndigo" : "working" };
      if (activity === "waiting") return { label: t.waiting, tone: "waiting" };
      // Before its report: the turn that failed came after it.
      if (activity === "failed") return { label: t.failed, tone: "failed" };
      if (activity === "stoppedTurn") return { label: messages(engineMessages).states.stopped, tone: "ready" };
      if (activity === "interrupted") return { label: messages(engineMessages).states.interrupted, tone: "ready" };
      if (report) return { label: t[report], tone: REPORT_TONES[report], report };
      if (activity === "idle") return { label: t.ready, tone: "ready" };
      // Its process runs and its agent has not reported yet: "Active" read like "Working", so it says Starting.
      return { label: t.starting, tone: "live" };
    case "stopped":
      return { label: t.stopped, tone: "stopped" };
    case "exited":
      return {
        label: status.code === null ? t.exited : t.exitedWith(status.code),
        // A process that ended by itself rests in the neutral ring, as a stopped one: "done" says an agent reported.
        tone: status.code === null || status.code === 0 ? "stopped" : "failed",
      };
    case "error":
      return { label: status.kind === "toolsUnavailable" ? t.toolsUnavailable : status.kind === "pickRefused" ? t.pickRefused : t.error, tone: "failed" };
  }
}

/**
 * What the card over a stopped terminal offers; `resumable`: it has a conversation to take up (`canResume`).
 * `left`: its Claude exited and the shell runs on; the card offers the agent back.
 */
export function resumeOfferOf(status: TerminalStatus, resumable: boolean, left = false): "resume" | "relaunch" | null {
  if (status.state === "starting" || (status.state === "running" && !left)) return null;
  // A refused fleet's node says why and offers its own retry.
  if (status.state === "error" && status.kind === "toolsUnavailable") return null;
  return resumable ? "resume" : "relaunch";
}

/**
 * Typing in a terminal where nothing runs starts it again. Only real keystrokes
 * count: a restored screen makes xterm answer old terminal queries by itself.
 * A stray key must not run an installer again: a one-shot command never starts this way.
 */
export function startsOnKeystroke(status: TerminalStatus, oneShot = false): boolean {
  return !oneShot && status.state !== "running" && status.state !== "starting";
}

/**
 * "Typing" in "click or type to resume": a character or Enter. Escape, arrows,
 * function keys and shortcuts (Ctrl+C, Ctrl+Z…) are reflexes, not typing, and
 * must not start the terminal again. AltGr characters (Ctrl+Alt on Windows)
 * count as typing.
 */
export function isTypingKey(e: Pick<KeyboardEvent, "key" | "ctrlKey" | "altKey" | "metaKey">): boolean {
  const altGr = e.ctrlKey && e.altKey;
  const shortcut = e.metaKey || (!altGr && (e.ctrlKey || e.altKey));
  return !shortcut && ([...e.key].length === 1 || e.key === "Enter");
}
