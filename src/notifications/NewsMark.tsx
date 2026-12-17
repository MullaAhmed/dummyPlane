import { CircleCheck, CircleQuestionMark, Info, MessageSquareText, Network, OctagonX, Scale, TriangleAlert, type LucideIcon } from "lucide-react";
import { AgentMark } from "@/agents/marks/AgentMark";
import { TOAST_TONES } from "@/components/ui/sonner";
import { cn } from "@/lib/utils";
import { StatusDot } from "@/nodes/terminal/StatusDot";
import { nodesStore, terminalOf } from "@/store/nodes";
import type { NotificationType, ToastKind } from "./capture";

/** Each kind's own icon shape in its status colour (`TOAST_TONES`): never the colour alone. */
const KIND_ICONS: Record<ToastKind, { Icon: LucideIcon; tone: string }> = {
  success: { Icon: CircleCheck, tone: TOAST_TONES.success },
  error: { Icon: OctagonX, tone: TOAST_TONES.error },
  warning: { Icon: TriangleAlert, tone: TOAST_TONES.warning },
  info: { Icon: Info, tone: TOAST_TONES.info },
  plain: { Icon: MessageSquareText, tone: "text-dp-text-2" },
};

/** What an agent did wears the agent's own mark, the one its terminal and the Agents panel show: its CLI's, a Fleet's, the Decider's. */
export function AgentNewsMark({ agentId, className }: { agentId: string; className?: string }) {
  const record = nodesStore.getState().nodes[agentId];
  const quiet = cn("size-4 shrink-0 text-dp-text-2", className);
  if (record?.kind === "fleet") return <Network aria-hidden data-mark="agent" className={quiet} />;
  const payload = terminalOf(record);
  if (payload?.decider) return <Scale aria-hidden data-mark="agent" className={quiet} />;
  if (!payload) return <MessageSquareText aria-hidden data-mark="agent" className={quiet} />;
  return <AgentMark agent={payload.agent} data-mark="agent" className={cn("size-4 shrink-0", className)} />;
}

/**
 * What marks a piece of news, the same in its toast and in the bell's panel, in a 16 px box so every text starts on one
 * column: a question the question mark in the waiting colour, an agent that is Ready its resting ring (a check says Done,
 * which only a report does), a change the mark of the agent that made it, the others their tone's icon.
 */
export function NewsMark({ type, kind, by, className }: { type: NotificationType; kind: ToastKind; by?: string; className?: string }) {
  if (type === "question") return <CircleQuestionMark aria-hidden data-mark="question" className={cn("size-4 shrink-0", TOAST_TONES.question, className)} />;
  if (type === "change" && by !== undefined) return <AgentNewsMark agentId={by} className={className} />;
  if (type === "finished" && kind === "plain") {
    return (
      <span data-mark="ready" className={cn("flex size-4 shrink-0 items-center justify-center", className)}>
        <StatusDot state="idle" />
      </span>
    );
  }
  const { Icon, tone } = KIND_ICONS[kind];
  return <Icon aria-hidden data-mark={kind} className={cn("size-4 shrink-0", tone, className)} />;
}
