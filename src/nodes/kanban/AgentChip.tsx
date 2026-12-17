import type { ComponentProps } from "react";
import { Bot } from "lucide-react";
import { useMessages } from "@/i18n";
import { carrierWords, QUIET_MS, type CarrierMark, type CarrierView, type HolderView } from "@/kanban/carrierState";
import { kanbanMessages } from "@/kanban/messages";
import { formatDuration } from "@/lib/format";
import { useNow } from "@/lib/useNow";
import { cn } from "@/lib/utils";
import { StatusDot, type DotState } from "@/nodes/terminal/StatusDot";
import type { KanbanCard } from "@/nodes/types";
import { Hint } from "@/shell/buttons";
import { kanbanBoardMessages } from "./boardMessages";
import { kanbanNodeMessages } from "./messages";

/** A card's meta (priority, due date, issue, agent): small quiet tags, 6px corners inside the card's 8. */
export const CHIP = "inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-xs";

/** A chip with a hint when it has one to give: the system's own title would stack with the app's hints. */
export function Tag({ hint, ...props }: ComponentProps<"span"> & { hint?: string }) {
  const chip = <span {...props} />;
  return hint ? <Hint label={hint}>{chip}</Hint> : chip;
}

/** The dot the agent's own terminal shows for the state. */
const DOT: Record<CarrierMark, DotState> = {
  working: "working",
  waiting: "waiting",
  tasks: "idle",
  idle: "idle",
  limit: "idle",
  asleep: "stopped",
  starting: "starting",
  stopped: "stopped",
  left: "stopped",
  closed: "stopped",
};

/**
 * The agent on a card. Where an agent carries it, the chip says where that agent stands (`@/kanban/carrierState`): its
 * dot, and its state in a word unless it works, which the filled dot and the tint say. The tint is work under way and
 * nothing else: an agent at rest, asleep, stopped or out of usage is on a quiet ground, as is a name nobody is known by.
 * A report that stands (blocked, failed) keeps its alert; a card no agent carries names who holds it, and for how long
 * nothing was heard of it once that is long.
 */
export function AgentChip({ card, carrier, holder }: { card: KanbanCard; carrier?: CarrierView; holder?: HolderView }) {
  const t = useMessages(kanbanNodeMessages);
  const b = useMessages(kanbanBoardMessages);
  const c = useMessages(kanbanMessages).carrier;
  // Closed with no report reads the same while its node is known and after, when the card alone remembers it.
  const on = carrier ?? (card.agent && card.agentStatus === "gone" ? { name: card.agent, mark: "closed" as const, resets: undefined } : undefined);
  if (on) {
    const { name, mark, resets } = on;
    const words = mark === "limit" ? c.limitShort(resets) : c.words[mark];
    return (
      <Tag
        hint={mark === "closed" ? t.agentAlert.gone(name) : t.agentOn(name, carrierWords(on))}
        data-agent-state={mark}
        className={cn(CHIP, "max-w-full", mark === "working" ? "bg-dp-accent-soft text-dp-text" : mark === "waiting" ? "bg-dp-wait/15 text-dp-text" : "bg-dp-surface text-dp-text-2")}
      >
        <span className="flex size-3 shrink-0 items-center justify-center">
          <StatusDot state={DOT[mark]} />
        </span>
        <span className="truncate text-dp-text">{name}</span>
        {mark === "working" ? <span className="sr-only">· {words}</span> : <span className="shrink-0">· {words}</span>}
      </Tag>
    );
  }
  if (card.agent && card.agentStatus && card.agentStatus !== "gone") {
    const { agentStatus: status } = card;
    return (
      <Tag
        hint={t.agentAlert[status](card.agent)}
        data-agent-status={status}
        // Blocked waits for the user and takes the wait tone everywhere (its dot, its report word); only a failure is red.
        className={cn(CHIP, "max-w-full text-dp-text", status === "blocked" ? "bg-dp-wait/15" : "bg-dp-danger/15")}
      >
        <Bot className={cn("size-3 shrink-0", status === "blocked" ? "text-dp-wait" : "text-dp-danger")} />
        <span className="truncate">{card.agent}</span>
        {/* Blocked or failed is said in a word: the tint and the icon's colour alone would not reach everyone. */}
        <span className="shrink-0">· {b.agentState[status]}</span>
      </Tag>
    );
  }
  if (holder) return <HeldChip name={card.agent ?? holder.holder} holder={holder} />;
  if (!card.agent) return null;
  return (
    <Tag hint={t.agentChip(card.agent)} className={cn(CHIP, "max-w-full bg-dp-surface text-dp-text-2")}>
      <Bot className="size-3 shrink-0" />
      <span className="truncate">{card.agent}</span>
    </Tag>
  );
}

/** Who put the card in progress, with no agent on it: its own component for the clock it reads. */
function HeldChip({ name, holder }: { name: string; holder: HolderView }) {
  const b = useMessages(kanbanBoardMessages);
  const quiet = Math.max(0, useNow(60_000) - holder.at);
  const ago = formatDuration(quiet);
  return (
    <Tag hint={b.heldHint(holder.holder, ago)} data-held className={cn(CHIP, "max-w-full border border-dp-line text-dp-text-2")}>
      <Bot className="size-3 shrink-0" />
      {name && <span className="truncate">{name}</span>}
      {(quiet >= QUIET_MS || !name) && (
        <span className="shrink-0">
          {name && "· "}
          {b.noNews(ago)}
        </span>
      )}
    </Tag>
  );
}
