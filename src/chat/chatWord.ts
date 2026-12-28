import { stateWords } from "@/agents/messages";
import { engineMessages } from "@/engine/messages";
import type { PillTone } from "@/nodes/terminal/pill";
import { chatMessages } from "./messages";
import type { ChatShown } from "./shown";

/** Where a chat stands, as its header says it, in the agents' one vocabulary (Working, Waiting, Ready, Failed) and the pill's tones. */
export function chatWord({ link, archived, phase, refusal, approvals, questions, secrets, blocked, asks, plan }: Pick<ChatShown, "link" | "archived" | "phase" | "refusal" | "approvals" | "questions" | "secrets" | "blocked" | "asks" | "plan">): { label: string; tone: PillTone } {
  const t = engineMessages.states;
  if (link.state === "connecting" || link.state === "getting") return { label: t.starting, tone: "starting" };
  if (link.state === "reconnecting") return { label: t.reconnecting, tone: "starting" };
  // Nothing failed: the person deleted it. The mark of what ended, as a stopped agent's.
  if (link.state === "gone") return { label: chatMessages.link.goneWord, tone: "stopped" };
  if (link.state !== "ready") return { label: stateWords.failed, tone: "failed" };
  // Whatever it was at: it takes no message, and nothing is asked of the person, until it is out.
  if (archived) return { label: chatMessages.archived.word, tone: "stopped" };
  if (refusal || approvals.length + questions.length + secrets.length > 0) return { label: stateWords.waiting, tone: "waiting" };
  if (phase === "stopping") return { label: t.stopping, tone: "working" };
  if (phase === "running" || phase === "queued") return { label: stateWords.working, tone: "working" };
  if (phase === "failed") return { label: stateWords.failed, tone: "failed" };
  // Cut off, by the person or not: a fact, in the resting tone.
  if (phase === "stopped") return { label: t.stopped, tone: "ready" };
  if (phase === "interrupted") return { label: t.interrupted, tone: "ready" };
  // Its last report stands: the word its card has from afar (`pillOf`).
  if (blocked) return { label: stateWords.blocked, tone: "waiting" };
  // Its last reply asks the person something, or its plan is ready: at rest, but not with nothing to do for them.
  if (asks || plan) return { label: stateWords.waiting, tone: "waiting" };
  return { label: stateWords.ready, tone: "ready" };
}
